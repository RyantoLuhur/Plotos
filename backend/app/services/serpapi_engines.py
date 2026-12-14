"""Pure mappers, normalisers, quality gates and deduplication for 4 SerpApi job engines."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from difflib import SequenceMatcher
from typing import Any
from urllib.parse import urlparse, urlunparse

from app.services.skills import skills_in_text

_CORP_SUFFIX_TOKENS = {
    "inc",
    "incorporated",
    "llc",
    "ltd",
    "limited",
    "sdn",
    "bhd",
    "pt",
    "tbk",
    "corp",
    "corporation",
    "co",
    "company",
    "plc",
    "gmbh",
    "careers",
    "the",
}

_US_STATE_ABBREVS = {
    "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA",
    "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
    "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ",
    "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC",
    "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
    "DC",
}

_US_STATE_NAMES = {
    "alabama", "alaska", "arizona", "arkansas", "california", "colorado",
    "connecticut", "delaware", "florida", "georgia", "hawaii", "idaho",
    "illinois", "indiana", "iowa", "kansas", "kentucky", "louisiana",
    "maine", "maryland", "massachusetts", "michigan", "minnesota",
    "mississippi", "missouri", "montana", "nebraska", "nevada",
    "new hampshire", "new jersey", "new mexico", "new york",
    "north carolina", "north dakota", "ohio", "oklahoma", "oregon",
    "pennsylvania", "rhode island", "south carolina", "south dakota",
    "tennessee", "texas", "utah", "vermont", "virginia", "washington",
    "west virginia", "wisconsin", "wyoming", "district of columbia",
}

_QUERY_STOPWORDS = {
    "and", "or", "the", "for", "with", "in", "at", "of", "to", "a", "an",
    "job", "jobs", "role", "position", "career", "careers", "opening",
    "remote", "hybrid", "onsite", "on-site", "full", "time", "part",
    "junior", "senior", "entry", "level", "mid", "lead", "intern",
    "internship", "graduate", "grad", "associate", "staff", "principal",
}

_SOURCE_PRIORITY = {
    "google_jobs": 4,
    "glassdoor_jobs": 3,
    "indeed_jobs": 2,
    "upwork_jobs": 1,
}

_EVIDENCE_RANK = {
    "full": 3,
    "partial": 2,
    "minimal": 1,
}


@dataclass
class SalaryInfo:
    raw: str = ""
    min: float | None = None
    max: float | None = None
    median: float | None = None
    period: str = ""  # hourly | monthly | yearly | fixed | ""
    currency: str = ""
    uncertain: bool = False
    is_project_budget: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "raw": self.raw,
            "min": self.min,
            "max": self.max,
            "median": self.median,
            "period": self.period,
            "currency": self.currency,
            "uncertain": self.uncertain,
            "isProjectBudget": self.is_project_budget,
        }


@dataclass
class FetchedPosting:
    title: str
    company: str
    company_norm: str
    location: str
    city: str
    description: str
    highlights: list[dict[str, Any]] = field(default_factory=list)
    apply_url: str = ""
    salary: SalaryInfo | None = None
    posted_at: str | None = None
    posted_ago: str | None = None
    source_engine: str = "google_jobs"
    source_url: str = ""
    retrieved_at: str = ""
    company_rating: float | None = None
    platform_tags: list[str] = field(default_factory=list)
    evidence_level: str = "partial"
    employment_type: str | None = None
    work_mode: str | None = None
    thumbnail: str | None = None
    apply_options: list[dict[str, str]] = field(default_factory=list)
    via: str | None = None
    is_older: bool = False
    is_unparseable_date: bool = False


def normalize_company(name: str) -> str:
    """Lowercase, strip punctuation, and drop common legal suffixes."""
    cleaned = re.sub(r"[^\w\s]", " ", (name or "").lower())
    tokens = [tok for tok in cleaned.split() if tok and tok not in _CORP_SUFFIX_TOKENS]
    if not tokens:
        tokens = [tok for tok in cleaned.split() if tok]
    return " ".join(tokens)


def normalize_title(title: str) -> str:
    cleaned = re.sub(r"[^\w\s]", " ", (title or "").lower())
    return " ".join(cleaned.split())


def extract_city(location: str) -> str:
    """Extract normalized city token, stripping ZIP codes and normalizing remote markers."""
    raw = (location or "").strip()
    if not raw:
        return ""
    lowered = raw.lower()
    if lowered in {"anywhere", "remote", "worldwide", "work from home", "global"}:
        return "remote"
    first = raw.split(",")[0].strip().lower()
    # Strip trailing US/postal numeric codes (e.g. "New York 10012" or "Bohemia 11716").
    first = re.sub(r"\b\d{4,6}(?:-\d{4})?\b", "", first)
    first = re.sub(r"[^\w\s-]", " ", first)
    return " ".join(first.split())


def canonical_url(url: str) -> str:
    raw = (url or "").strip()
    if not raw:
        return ""
    try:
        parsed = urlparse(raw)
    except ValueError:
        return raw.split("?", 1)[0].rstrip("/")
    if not parsed.scheme or not parsed.netloc:
        return raw.split("?", 1)[0].rstrip("/")
    return urlunparse(
        (parsed.scheme.lower(), parsed.netloc.lower(), parsed.path.rstrip("/"), "", "", "")
    )


def is_us_location(location: str | None) -> bool:
    """Return True when the requested location targets the United States."""
    loc = (location or "").strip()
    if not loc:
        return False
    lowered = loc.lower()
    if re.search(r"\b(united states|u\.s\.a\.|u\.s\.|usa|america)\b", lowered):
        return True
    parts = [part.strip() for part in loc.split(",") if part.strip()]
    for part in parts:
        token = re.sub(r"\b\d{5}(?:-\d{4})?\b", "", part).strip()
        if token.upper() in _US_STATE_ABBREVS:
            return True
        if token.lower() in _US_STATE_NAMES:
            return True
    return False


def _clean_text(raw: str | None, max_len: int = 4000) -> str:
    text = str(raw or "").replace("\r\n", "\n").strip()
    if not text:
        return ""
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()[:max_len]


def _normalize_period(raw_period: str | None) -> str:
    p = str(raw_period or "").strip().lower()
    if not p:
        return ""
    if "hour" in p or p in {"hr", "hourly", "per_hour", "per hour"}:
        return "hourly"
    if "month" in p or p in {"mo", "monthly", "per_month"}:
        return "monthly"
    if "year" in p or "annu" in p or p in {"yr", "yearly", "annual", "annually", "per_year"}:
        return "yearly"
    if "fixed" in p:
        return "fixed"
    return p


def _text_period_hint(raw_text: str) -> str:
    lowered = raw_text.lower()
    if any(marker in lowered for marker in ("per mile", "/mile", "a mile", "per km", "/km", "commission")):
        return "distance_or_other"
    if any(marker in lowered for marker in ("an hour", "per hour", "/hr", "/hour", "hourly")):
        return "hourly"
    if any(marker in lowered for marker in ("a month", "per month", "/mo", "/month", "monthly")):
        return "monthly"
    if any(marker in lowered for marker in ("a year", "per year", "/yr", "/year", "annually", "annual")):
        return "yearly"
    return ""


def _parse_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _format_salary_display(info: SalaryInfo) -> str:
    if info.uncertain:
        return ""
    if info.raw and not info.is_project_budget:
        return info.raw[:80]
    curr = f"{info.currency} " if info.currency else "$"
    if info.is_project_budget:
        if info.period == "fixed" and info.min is not None:
            val = int(info.min) if info.min.is_integer() else round(info.min, 2)
            return f"Project budget: {curr}{val}"
        if info.min is not None and info.max is not None:
            return f"Hourly budget: {curr}{info.min:g}–{info.max:g}/hr"
        return info.raw[:80]
    if info.min is not None and info.max is not None:
        suffix = f" {info.period}" if info.period else ""
        return f"{curr}{info.min:g}–{info.max:g}{suffix}"[:80]
    if info.min is not None:
        suffix = f" {info.period}" if info.period else ""
        return f"From {curr}{info.min:g}{suffix}"[:80]
    return info.raw[:80]


def parse_posted_at(
    raw_date: str | None,
    days_since: int | None,
    today: date,
) -> tuple[str | None, bool]:
    """Return (YYYY-MM-DD | None, is_unparseable_or_stale_marker)."""
    if days_since is not None:
        try:
            days_val = int(days_since)
            if days_val >= 0:
                return (today - timedelta(days=days_val)).isoformat(), False
        except (TypeError, ValueError):
            pass

    raw = str(raw_date or "").strip()
    if not raw:
        return None, False

    # ISO date or timestamp (e.g. "2026-10-19T14:16:56.680Z" or "2025-04-23").
    iso_match = re.match(r"^(\d{4}-\d{2}-\d{2})", raw)
    if iso_match:
        try:
            parsed = date.fromisoformat(iso_match.group(1))
            return parsed.isoformat(), False
        except ValueError:
            return None, True

    lowered = raw.lower()
    if "+" in lowered and ("30+" in lowered or "day" in lowered or "month" in lowered):
        # e.g. "30+ days ago" — cannot verify exact freshness, mark stale/unparseable.
        return None, True
    if "just posted" in lowered or "today" in lowered:
        return today.isoformat(), False
    if "yesterday" in lowered:
        return (today - timedelta(days=1)).isoformat(), False

    match = re.search(r"(\d+)\s*(hour|hours|hr|hrs|day|days|week|weeks|month|months)", lowered)
    if match:
        amount = int(match.group(1))
        unit = match.group(2)
        if unit.startswith(("hour", "hr")):
            return today.isoformat(), False
        if unit.startswith("day"):
            return (today - timedelta(days=amount)).isoformat(), False
        if unit.startswith("week"):
            return (today - timedelta(weeks=amount)).isoformat(), False
        if unit.startswith("month"):
            return (today - timedelta(days=amount * 30)).isoformat(), False

    return None, True


def classify_evidence(
    description: str,
    highlights: list[dict[str, Any]],
    platform_tags: list[str],
    *,
    min_desc_chars: int = 300,
) -> str:
    if len(description.strip()) >= min_desc_chars or bool(highlights):
        return "full"
    if len(description.strip()) >= 30 or bool(platform_tags):
        return "partial"
    return "minimal"


# --------------------------------------------------------------------------- #
# Pure engine mappers
# --------------------------------------------------------------------------- #
def map_google_job(
    item: dict[str, Any],
    today: date,
    retrieved_at: str,
    requested_location: str = "",
    *,
    min_desc_chars: int = 300,
) -> FetchedPosting | None:
    title = str(item.get("title") or item.get("job_title") or "").strip()[:200]
    company = str(item.get("company_name") or "").strip()[:200]
    if not title or not company:
        return None

    apply_options: list[dict[str, str]] = []
    seen_links: set[str] = set()
    for opt in item.get("apply_options") or []:
        if not isinstance(opt, dict):
            continue
        link = str(opt.get("link") or "").strip()[:700]
        if not link.lower().startswith(("http://", "https://")) or link in seen_links:
            continue
        seen_links.add(link)
        apply_options.append({"title": str(opt.get("title") or "Apply").strip()[:80], "link": link})
        if len(apply_options) >= 6:
            break

    apply_url = ""
    if apply_options:
        apply_url = apply_options[0]["link"]
    else:
        for candidate in (item.get("source_link"), item.get("share_link")):
            link = str(candidate or "").strip()[:700]
            if link.lower().startswith(("http://", "https://")):
                apply_url = link
                break

    if not apply_url:
        return None

    highlights: list[dict[str, Any]] = []
    for block in item.get("job_highlights") or []:
        if not isinstance(block, dict):
            continue
        heading = str(block.get("title") or "").strip()[:80]
        items_list = [str(x).strip() for x in (block.get("items") or []) if str(x).strip()]
        if heading and items_list:
            highlights.append({"title": heading, "items": items_list[:15]})

    detected = item.get("detected_extensions") if isinstance(item.get("detected_extensions"), dict) else {}
    posted_ago = str(detected.get("posted_at") or "").strip()[:60] or None
    posted_at, unparseable = parse_posted_at(posted_ago, None, today)

    raw_salary = str(detected.get("salary") or "").strip()[:80]
    salary_info: SalaryInfo | None = None
    if raw_salary:
        salary_info = SalaryInfo(
            raw=raw_salary,
            period=_text_period_hint(raw_salary),
        )

    loc = str(item.get("location") or "").strip()[:160] or requested_location
    description = _clean_text(item.get("description"))
    evidence = classify_evidence(description, highlights, [], min_desc_chars=min_desc_chars)
    via = re.sub(r"^via\s+", "", str(item.get("via") or "").strip(), flags=re.IGNORECASE) or None

    employment_type = str(detected.get("schedule_type") or "").strip()[:60] or None
    if not employment_type:
        desc_lower = f"{title} {description}".lower()
        if re.search(r"\bfull[- ]time\b", desc_lower):
            employment_type = "Full-time"
        elif re.search(r"\bpart[- ]time\b", desc_lower):
            employment_type = "Part-time"
        elif re.search(r"\bintern(ship)?\b", desc_lower):
            employment_type = "Internship"
        elif re.search(r"\bcontract(or)?\b", desc_lower):
            employment_type = "Contract"

    work_mode: str | None = "Remote" if detected.get("work_from_home") else None
    if not work_mode:
        loc_desc = f"{title} {loc} {description}".lower()
        if re.search(r"\b(remote|remote-first|work from home|wfh)\b", loc_desc):
            work_mode = "Remote"
        elif re.search(r"\bhybrid\b", loc_desc):
            work_mode = "Hybrid"

    return FetchedPosting(
        title=title,
        company=company,
        company_norm=normalize_company(company),
        location=loc,
        city=extract_city(loc),
        description=description,
        highlights=highlights,
        apply_url=apply_url,
        salary=salary_info,
        posted_at=posted_at,
        posted_ago=posted_ago,
        source_engine="google_jobs",
        source_url=str(item.get("share_link") or apply_url).strip()[:700],
        retrieved_at=retrieved_at,
        company_rating=None,
        platform_tags=[],
        evidence_level=evidence,
        employment_type=employment_type,
        work_mode=work_mode,
        thumbnail=str(item.get("thumbnail") or "").strip()[:700] or None,
        apply_options=apply_options,
        via=via,
        is_unparseable_date=unparseable,
    )


def map_glassdoor_job(
    item: dict[str, Any],
    today: date,
    retrieved_at: str,
    requested_location: str = "",
    *,
    min_desc_chars: int = 300,
) -> FetchedPosting | None:
    title = str(item.get("title") or "").strip()[:200]
    company = str(item.get("company_name") or "").strip()[:200]
    link = str(item.get("link") or "").strip()[:700]
    if not title or not company or not link.lower().startswith(("http://", "https://")):
        return None

    # Preserve original salary period (e.g. "hourly" for Intuit — NEVER convert hourly to annual!).
    salary_info: SalaryInfo | None = None
    sr = item.get("salary_range") if isinstance(item.get("salary_range"), dict) else {}
    raw_sal = str(item.get("salary") or "").strip()[:80]
    if sr or raw_sal:
        period = _normalize_period(sr.get("period")) or _text_period_hint(raw_sal)
        salary_info = SalaryInfo(
            raw=raw_sal,
            min=_parse_float(sr.get("min")),
            max=_parse_float(sr.get("max")),
            median=_parse_float(sr.get("median")),
            period=period,
            currency=str(sr.get("currency") or "").strip()[:8],
        )

    days_since = item.get("days_since_posted")
    posted_at, unparseable = parse_posted_at(None, days_since, today)
    posted_ago = f"{int(days_since)} days ago" if isinstance(days_since, int) and days_since >= 0 else None

    description = _clean_text(item.get("description") or item.get("snippet"))
    tags = [str(s).strip() for s in (item.get("skills") or []) if str(s).strip()][:20]
    rating = _parse_float(item.get("company_rating"))
    loc = str(item.get("location") or "").strip()[:160] or requested_location
    evidence = classify_evidence(description, [], tags, min_desc_chars=min_desc_chars)

    return FetchedPosting(
        title=title,
        company=company,
        company_norm=normalize_company(company),
        location=loc,
        city=extract_city(loc),
        description=description,
        highlights=[],
        apply_url=link,
        salary=salary_info,
        posted_at=posted_at,
        posted_ago=posted_ago,
        source_engine="glassdoor_jobs",
        source_url=link,
        retrieved_at=retrieved_at,
        company_rating=rating,
        platform_tags=tags,
        evidence_level=evidence,
        thumbnail=str(item.get("thumbnail") or "").strip()[:700] or None,
        apply_options=[{"title": "Glassdoor", "link": link}],
        via="Glassdoor",
        is_unparseable_date=unparseable,
    )


def map_indeed_job(
    item: dict[str, Any],
    today: date,
    retrieved_at: str,
    requested_location: str = "",
    *,
    min_desc_chars: int = 300,
) -> FetchedPosting | None:
    # Rule: always discard sponsored listings on Indeed (often off-topic).
    if item.get("sponsored") is True:
        return None

    title = str(item.get("title") or "").strip()[:200]
    company = str(item.get("company_name") or "").strip()[:200]
    apply_url = str(item.get("apply_link") or item.get("link") or "").strip()[:700]
    source_url = str(item.get("link") or apply_url).strip()[:700]
    if not title or not company or not apply_url.lower().startswith(("http://", "https://")):
        return None

    # Salary mismatch rule (e.g. "$0.62 per mile" vs salary_range hourly 16.25-18.5).
    raw_sal = str(item.get("salary") or "").strip()[:80]
    sr = item.get("salary_range") if isinstance(item.get("salary_range"), dict) else {}
    salary_info: SalaryInfo | None = None
    if raw_sal or sr:
        sr_period = _normalize_period(sr.get("period"))
        hint_period = _text_period_hint(raw_sal)
        mismatch = False
        if hint_period == "distance_or_other" and sr_period:
            mismatch = True
        elif hint_period and sr_period and hint_period != sr_period:
            mismatch = True
        if mismatch:
            salary_info = SalaryInfo(uncertain=True)
        else:
            salary_info = SalaryInfo(
                raw=raw_sal,
                min=_parse_float(sr.get("min")),
                max=_parse_float(sr.get("max")),
                period=sr_period or hint_period,
                currency=str(sr.get("currency") or "").strip()[:8],
            )

    raw_posted_date = str(item.get("posted_date") or "").strip() or None
    posted_ago = str(item.get("posted_at") or "").strip()[:60] or None
    posted_at, unparseable = parse_posted_at(raw_posted_date or posted_ago, None, today)

    description = _clean_text(item.get("description") or item.get("snippet"))
    job_types = [str(t).strip() for t in (item.get("job_types") or []) if str(t).strip()]
    employment_type = ", ".join(job_types)[:60] or None
    work_mode = "Remote" if item.get("remote_work") else None
    loc = str(item.get("location") or "").strip()[:160] or requested_location
    rating = _parse_float(item.get("rating"))
    evidence = classify_evidence(description, [], [], min_desc_chars=min_desc_chars)

    return FetchedPosting(
        title=title,
        company=company,
        company_norm=normalize_company(company),
        location=loc,
        city=extract_city(loc),
        description=description,
        highlights=[],
        apply_url=apply_url,
        salary=salary_info,
        posted_at=posted_at,
        posted_ago=posted_ago,
        source_engine="indeed_jobs",
        source_url=source_url,
        retrieved_at=retrieved_at,
        company_rating=rating,
        platform_tags=[],
        evidence_level=evidence,
        employment_type=employment_type,
        work_mode=work_mode,
        thumbnail=str(item.get("thumbnail") or "").strip()[:700] or None,
        apply_options=[{"title": "Indeed", "link": apply_url}],
        via="Indeed",
        is_unparseable_date=unparseable,
    )


def map_upwork_job(
    item: dict[str, Any],
    today: date,
    retrieved_at: str,
    *,
    min_desc_chars: int = 300,
) -> FetchedPosting | None:
    title = str(item.get("title") or "").strip()[:200]
    link = str(item.get("link") or "").strip()[:700]
    if not title or not link.lower().startswith(("http://", "https://")):
        return None

    company = "Upwork Client"
    description = _clean_text(item.get("description"))
    tags = [str(s).strip() for s in (item.get("skills") or []) if str(s).strip()][:20]

    # Separate project budget / hourly Upwork rates from full-time salary stats.
    salary_info: SalaryInfo | None = None
    fixed_budget = _parse_float(item.get("budget"))
    hourly = item.get("hourly_budget") if isinstance(item.get("hourly_budget"), dict) else {}
    if fixed_budget is not None:
        salary_info = SalaryInfo(
            raw=f"${fixed_budget:g} fixed",
            min=fixed_budget,
            max=fixed_budget,
            period="fixed",
            currency="USD",
            is_project_budget=True,
        )
    elif hourly:
        h_min = _parse_float(hourly.get("min"))
        h_max = _parse_float(hourly.get("max"))
        salary_info = SalaryInfo(
            raw=f"${h_min:g}–{h_max:g}/hr" if h_min is not None and h_max is not None else "",
            min=h_min,
            max=h_max,
            period="hourly",
            currency="USD",
            is_project_budget=True,
        )

    posted_raw = str(item.get("posted_at") or "").strip() or None
    posted_at, unparseable = parse_posted_at(posted_raw, None, today)
    job_type = str(item.get("job_type") or "").strip()[:40]
    exp_lvl = str(item.get("experience_level") or "").strip()[:40]
    duration = str(item.get("project_length") or "").strip()[:40]
    emp_parts = [p for p in (job_type, exp_lvl, duration) if p]

    evidence = classify_evidence(description, [], tags, min_desc_chars=min_desc_chars)

    return FetchedPosting(
        title=title,
        company=company,
        company_norm="upwork client",
        location="Remote (Freelance)",
        city="remote",
        description=description,
        highlights=[],
        apply_url=link,
        salary=salary_info,
        posted_at=posted_at,
        posted_ago=posted_at,
        source_engine="upwork_jobs",
        source_url=link,
        retrieved_at=retrieved_at,
        company_rating=None,
        platform_tags=tags,
        evidence_level=evidence,
        employment_type=" · ".join(emp_parts)[:60] or "Freelance",
        work_mode="Remote",
        apply_options=[{"title": "Upwork", "link": link}],
        via="Upwork",
        is_unparseable_date=unparseable,
    )


# --------------------------------------------------------------------------- #
# Filtering & Deduplication
# --------------------------------------------------------------------------- #
def _meaningful_query_tokens(query: str) -> list[str]:
    cleaned = re.sub(r"[^\w\s]", " ", (query or "").lower())
    return [
        tok
        for tok in cleaned.split()
        if len(tok) > 2 and tok not in _QUERY_STOPWORDS
    ]


def filter_postings(
    postings: list[FetchedPosting],
    query: str,
    today: date,
    *,
    fresh_days: int = 30,
) -> tuple[list[FetchedPosting], list[FetchedPosting]]:
    """Filter by query-token relevance and split fresh vs older (> fresh_days) postings."""
    tokens = _meaningful_query_tokens(query)
    fresh: list[FetchedPosting] = []
    older: list[FetchedPosting] = []

    for posting in postings:
        if posting.evidence_level == "minimal":
            continue

        if tokens:
            title_norm = normalize_title(posting.title)
            title_words = set(title_norm.split())
            matched = any(
                tok in title_words or any(tok in w or w in tok for w in title_words if len(w) > 3)
                for tok in tokens
            )
            if not matched:
                # Allow match if multiple query tokens appear clearly in description/highlights.
                desc_lower = posting.description.lower()
                if sum(1 for tok in tokens if tok in desc_lower) < min(2, len(tokens)):
                    continue

        is_stale = posting.is_unparseable_date
        if posting.posted_at:
            try:
                p_date = date.fromisoformat(posting.posted_at)
                if (today - p_date).days > fresh_days:
                    is_stale = True
            except ValueError:
                is_stale = True

        if is_stale:
            posting.is_older = True
            older.append(posting)
        else:
            posting.is_older = False
            fresh.append(posting)

    return fresh, older


def _salaries_compatible(a: SalaryInfo | None, b: SalaryInfo | None) -> bool:
    if a is None or b is None or a.uncertain or b.uncertain:
        return True
    if a.min is None or b.min is None:
        return True
    if a.period and b.period and a.period != b.period:
        return False
    a_max = a.max if a.max is not None else a.min
    b_max = b.max if b.max is not None else b.min
    return not (a_max < b.min * 0.85 or b_max < a.min * 0.85)


def _are_duplicates(a: FetchedPosting, b: FetchedPosting) -> bool:
    url_a = canonical_url(a.apply_url or a.source_url)
    url_b = canonical_url(b.apply_url or b.source_url)
    if url_a and url_b and url_a == url_b:
        return True

    if a.city != b.city:
        return False

    title_a = normalize_title(a.title)
    title_b = normalize_title(b.title)

    # Exact primary key: (company_norm, title_norm, city)
    if a.company_norm == b.company_norm:
        if title_a == title_b:
            return True
        if SequenceMatcher(None, title_a, title_b).ratio() >= 0.9:
            return True

    # Company token subset match (e.g. "Ramp" vs "Ramp Financial") when title, city & salary match.
    tokens_a = set(a.company_norm.split())
    tokens_b = set(b.company_norm.split())
    if tokens_a and tokens_b and (tokens_a <= tokens_b or tokens_b <= tokens_a):
        if title_a == title_b and _salaries_compatible(a.salary, b.salary):
            return True

    return False


def _winner_key(posting: FetchedPosting) -> tuple[int, int, int, int]:
    return (
        _EVIDENCE_RANK.get(posting.evidence_level, 0),
        len(posting.description or ""),
        1 if posting.apply_url else 0,
        _SOURCE_PRIORITY.get(posting.source_engine, 0),
    )


def _backfill_from_loser(winner: FetchedPosting, loser: FetchedPosting) -> FetchedPosting:
    if winner.company_rating is None and loser.company_rating is not None:
        winner.company_rating = loser.company_rating
    if (winner.salary is None or winner.salary.uncertain) and loser.salary is not None and not loser.salary.uncertain:
        winner.salary = loser.salary
    elif winner.salary is not None and loser.salary is not None and not loser.salary.uncertain:
        if winner.salary.min is None and loser.salary.min is not None:
            winner.salary.min = loser.salary.min
            winner.salary.max = loser.salary.max
            winner.salary.median = loser.salary.median
            if not winner.salary.period:
                winner.salary.period = loser.salary.period
            if not winner.salary.currency:
                winner.salary.currency = loser.salary.currency
    if loser.platform_tags:
        seen = {t.lower() for t in winner.platform_tags}
        for tag in loser.platform_tags:
            if tag.lower() not in seen:
                seen.add(tag.lower())
                winner.platform_tags.append(tag)
    if not winner.thumbnail and loser.thumbnail:
        winner.thumbnail = loser.thumbnail
    if not winner.highlights and loser.highlights:
        winner.highlights = loser.highlights
    if not winner.employment_type and loser.employment_type:
        winner.employment_type = loser.employment_type
    if not winner.work_mode and loser.work_mode:
        winner.work_mode = loser.work_mode
    if not winner.posted_at and loser.posted_at:
        winner.posted_at = loser.posted_at
        winner.posted_ago = loser.posted_ago
    if loser.apply_options:
        seen_links = {opt["link"] for opt in winner.apply_options}
        for opt in loser.apply_options:
            if opt["link"] not in seen_links and len(winner.apply_options) < 6:
                seen_links.add(opt["link"])
                winner.apply_options.append(opt)
    return winner


def dedupe_fetched_postings(
    postings: list[FetchedPosting],
) -> tuple[list[FetchedPosting], int]:
    """Deduplicate FetchedPosting items, backfilling empty winner fields from losers."""
    unique: list[FetchedPosting] = []
    duplicates_removed = 0

    for candidate in postings:
        matched_idx: int | None = None
        for idx, existing in enumerate(unique):
            if _are_duplicates(existing, candidate):
                matched_idx = idx
                break
        if matched_idx is None:
            unique.append(candidate)
            continue

        duplicates_removed += 1
        existing = unique[matched_idx]
        if _winner_key(candidate) > _winner_key(existing):
            unique[matched_idx] = _backfill_from_loser(candidate, existing)
        else:
            unique[matched_idx] = _backfill_from_loser(existing, candidate)

    return unique, duplicates_removed


def fetched_to_posting_dict(
    posting: FetchedPosting,
    today: date,
) -> dict[str, Any]:
    """Convert FetchedPosting to the unified posting dictionary used across search & assessment."""
    engine_label_map = {
        "google_jobs": "Google Jobs",
        "glassdoor_jobs": "Glassdoor",
        "indeed_jobs": "Indeed",
        "upwork_jobs": "Upwork",
    }
    engine_label = engine_label_map.get(posting.source_engine, posting.source_engine)
    source = f"{posting.via} ({engine_label})" if posting.via and posting.via != engine_label else engine_label

    salary_range_str = _format_salary_display(posting.salary) if posting.salary else None
    exp_parts = [
        p
        for p in (
            posting.employment_type,
            posting.work_mode,
            salary_range_str or None,
        )
        if p
    ]

    # All live SerpApi postings (full or partial snippet) are treated as verified active
    # and contribute requirements from description/highlights and platform skill tags.
    fallback_reqs: list[dict[str, str]] = []
    seen_skills: set[str] = set()
    req_parts = [posting.description]
    for block in posting.highlights:
        if str(block.get("title") or "").lower() in {"qualifications", "responsibilities", "requirements", "skills"}:
            req_parts.append("; ".join(block.get("items") or []))
    req_text = " ".join(p for p in req_parts if p).strip()[:4000]
    for skill_name in skills_in_text(req_text):
        key = skill_name.lower()
        if key not in seen_skills:
            seen_skills.add(key)
            fallback_reqs.append({"skill": skill_name, "type": "required"})
        if len(fallback_reqs) >= 15:
            break
    for tag in posting.platform_tags:
        clean_tag = str(tag or "").strip()
        key = clean_tag.lower()
        if clean_tag and key not in seen_skills:
            seen_skills.add(key)
            fallback_reqs.append({"skill": clean_tag, "type": "required"})
        if len(fallback_reqs) >= 15:
            break

    validation_status = "Verified active"

    return {
        "company": posting.company,
        "title": posting.title,
        "companyLogoUrl": posting.thumbnail,
        "employmentType": posting.employment_type,
        "workMode": posting.work_mode,
        "salaryRange": salary_range_str or None,
        "salaryInfo": posting.salary.to_dict() if posting.salary else None,
        "postedAgo": posting.posted_ago,
        "jobHighlights": posting.highlights,
        "applyOptions": posting.apply_options,
        "location": posting.location or "Worldwide / Remote",
        "experienceLevel": " · ".join(exp_parts)[:120],
        "source": source,
        "sourceEngine": posting.source_engine,
        "evidenceLevel": posting.evidence_level,
        "companyRating": posting.company_rating,
        "platformTags": posting.platform_tags,
        "retrievedAt": posting.retrieved_at,
        "isOlder": posting.is_older,
        "dateFound": today.isoformat(),
        "postingDate": posting.posted_at,
        "originalUrl": posting.apply_url or posting.source_url,
        "validationStatus": validation_status,
        "description": posting.description or f"{posting.title} at {posting.company}.",
        "requirements": fallback_reqs,
    }
