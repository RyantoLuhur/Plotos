"""Job discovery: permitted live sources, per-query cache, saved-run fallback.

PRD §7.3:
- live search only on sources that allow access, with robots.txt respected;
- open the original posting (a snippet is not a job description);
- store source, date found, original URL and a validation status;
- flag expired, inaccessible and unverifiable postings;
- cache search results per query;
- keep the saved results of the last successful run, labelled with its date.
"""

from __future__ import annotations

import asyncio
import hashlib
import ipaddress
import json
import logging
import os
import re
import socket
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from html import unescape
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx

from app.core.config import Settings, get_settings
from app.core.redact import redact_text
from app.services import cost, telemetry
from app.services.skills import canonical_skill, skills_in_text
from app.timing import timed

DATA_FILE = Path(__file__).resolve().parents[1] / "data" / "demo_postings.json"
LAST_RUN_FILE = get_settings().runtime_data_dir / "last_search_run.json"
CACHE_DIR = get_settings().runtime_data_dir / "search"
logger = logging.getLogger(__name__)

_DEFAULT_LOCATION = "Worldwide / Remote"

# Neutral entry-level queries. The location preference is appended by query_for,
# so the same role works for any country, city, region, worldwide or remote.
_ROLE_QUERIES = {
    "ai-ml": "individual AI engineer machine learning engineer internship job posting employer requirements",
    "data-analyst": "individual data analyst business intelligence analyst internship job posting employer requirements",
}

# Display labels only; the allowlist itself is configuration.
_SOURCE_LABELS = {
    "linkedin.com": "LinkedIn",
    "glassdoor.com": "Glassdoor",
    "jobstreet.com": "JobStreet",
    "jobstreet.com.my": "JobStreet MY",
    "my.jobstreet.com": "JobStreet MY",
    "adzuna.com": "Adzuna",
    "adzuna.com.my": "Adzuna MY",
    "jooble.org": "Jooble",
    "my.jooble.org": "Jooble MY",
}

_CLOSED_MARKERS = (
    "no longer accepting applications",
    "no longer available",
    "position has been filled",
    "job has expired",
    "vacancy is closed",
    "this job is closed",
)

_ROBOTS_CACHE: dict[str, RobotFileParser] = {}
_MAX_FETCH_BYTES = 2 * 1024 * 1024  # OPT-001: cap streamed posting bodies at 2 MB
_MAX_REDIRECTS = 5


class BlockedUrlError(Exception):
    """Raised when a URL resolves to a private/loopback/link-local address."""


def _ip_is_disallowed(raw_ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(raw_ip.split("%")[0])
    except ValueError:
        return True
    return (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_reserved
        or addr.is_multicast
        or addr.is_unspecified
    )


async def _host_is_public(host: str) -> bool:
    """True when ``host`` is a literal or resolves only to public addresses.

    A DNS failure allows the request to proceed: no connection can be made, so
    there is no SSRF surface. A host that resolves to any blocked address is
    rejected outright.
    """
    host = (host or "").strip().strip("[]").lower()
    if not host:
        return False
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        literal = None
    if literal is not None:
        return not _ip_is_disallowed(str(literal))
    try:
        loop = asyncio.get_running_loop()
        infos = await loop.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError, OSError):
        return True
    addresses = {info[4][0] for info in infos if info[4]}
    if not addresses:
        return True
    return not any(_ip_is_disallowed(ip) for ip in addresses)


async def _assert_public_url(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise BlockedUrlError("URL must be http(s) with a host")
    if not await _host_is_public(parsed.hostname):
        raise BlockedUrlError("URL resolves to a blocked (private/loopback/link-local) address")


async def _fetch_limited(
    client: httpx.AsyncClient,
    url: str,
    *,
    headers: dict[str, str],
    timeout: float | httpx.Timeout,
) -> tuple[httpx.Response, bytes]:
    """Fetch ``url`` with per-hop SSRF checks and a 2 MB streamed body cap."""
    current = url
    for _ in range(_MAX_REDIRECTS + 1):
        await _assert_public_url(current)
        request = client.build_request("GET", current, headers=headers, timeout=timeout)
        response = await client.send(request, follow_redirects=False, stream=True)
        location = response.headers.get("location")
        if response.status_code in {301, 302, 303, 307, 308} and location:
            await response.aclose()
            current = urljoin(current, location)
            continue
        try:
            chunks: list[bytes] = []
            total = 0
            async for chunk in response.aiter_bytes():
                remaining = _MAX_FETCH_BYTES - total
                if remaining <= 0:
                    break
                if len(chunk) > remaining:
                    chunks.append(chunk[:remaining])
                    total += remaining
                    break
                chunks.append(chunk)
                total += len(chunk)
            return response, b"".join(chunks)
        finally:
            await response.aclose()
    raise BlockedUrlError("too many redirects")


def _decode_body(body: bytes, response: httpx.Response) -> str:
    encoding = response.encoding or "utf-8"
    try:
        return body.decode(encoding, errors="replace")
    except (LookupError, UnicodeError):
        return body.decode("utf-8", errors="replace")
_TAG_RE = re.compile(r"<[^>]+>")
_SCRIPT_RE = re.compile(r"<(script|style)\b[^>]*>.*?</\1>", re.IGNORECASE | re.DOTALL)
_JSONLD_RE = re.compile(
    r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
    re.IGNORECASE | re.DOTALL,
)
_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
_META_DESC_RE = re.compile(
    r'<meta[^>]+name=["\']description["\'][^>]+content=["\'](.*?)["\']',
    re.IGNORECASE | re.DOTALL,
)


@dataclass
class DiscoveryResult:
    postings: list[dict[str, Any]]
    provider: str
    by_fixture: bool
    searched_at: str
    warnings: list[str] = field(default_factory=list)
    query: str = ""
    cached: bool = False
    location: str = ""
    is_static_fixture: bool = False
    telemetry: dict[str, Any] = field(default_factory=dict)
    # True when a soft deadline stopped work before every posting was enriched.
    partial: bool = False
    partial_reason: str = ""
    # Public search identity shared across users (canonical role/location/mode).
    search_key: str = ""
    canonical: dict[str, Any] = field(default_factory=dict)


# --------------------------------------------------------------------------- #
# Configuration helpers
# --------------------------------------------------------------------------- #
def allowed_domains(settings: Settings | None = None) -> list[str]:
    settings = settings or get_settings()
    return [
        domain.strip().lower().lstrip(".")
        for domain in settings.search_allowed_domains.split(",")
        if domain.strip()
    ]


def is_search_result_page(url: str) -> bool:
    """Block scraping Google search or YouTube search result pages."""
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    host = (parsed.hostname or "").lower().removeprefix("www.")
    path = parsed.path.lower()
    if host == "google.com" or host.endswith(".google.com"):
        return path.startswith("/search")
    if host in {"youtube.com", "m.youtube.com"}:
        return path.startswith("/results")
    return False


_NON_JOB_PATH_MARKERS = (
    "/blog/", "/blog", "/news/", "/articles/", "/article/",
    "/guide/", "/guides/", "/resources/", "/resource/",
    "/about", "/privacy", "/terms", "/pricing", "/product/",
    "/platform/", "/wiki/", "/help/", "/faq", "/category/",
    "/tag/", "/insights/", "/glossary/", "/templates/",
)

_CAREERS_LANDING_PATHS = {
    "/careers", "/career", "/jobs", "/job", "/join-us", "/join",
    "/work-with-us", "/open-positions", "/open-roles", "/vacancies",
    "/lowongan", "/loker", "/karir", "/karir-kami",
}


def _is_individual_job_url(url: str) -> bool:
    """Cheap pre-filter: drop blogs, homepages, and generic careers/search pages."""
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    path = (parsed.path or "").lower()
    trimmed = path.rstrip("/")
    if is_search_result_page(url):
        return False
    if not trimmed:
        return False
    if trimmed in _CAREERS_LANDING_PATHS:
        return False
    if any(
        trimmed == marker or trimmed.startswith(marker + "/") or marker in f"{trimmed}/"
        for marker in ("/blog", "/news", "/articles", "/article", "/guide", "/guides", "/resources", "/wiki", "/insights", "/glossary", "/templates")
    ):
        return False
    if any(marker in trimmed for marker in ("/about", "/privacy", "/terms", "/pricing", "/faq", "/category/", "/tag/")):
        return False
    aggregate_markers = (
        "/search", "job-search", "/jobs/search", "/jobs/", "jobs-in-",
        "-jobs", "/job-list", "/job-board", "/careers/", "/browse",
        "/lowongan-kerja-", "/loker-",
    )
    looks_aggregate = any(marker in f"{trimmed}/" for marker in aggregate_markers)
    has_identifier = bool(re.search(r"\d{3,}|[0-9a-f]{8,}", trimmed))
    if looks_aggregate and not has_identifier:
        return False
    return True


def _is_actual_posting(posting: dict[str, Any]) -> bool:
    """Require an opened, specific posting with a concrete employer and requirements."""
    title = str(posting.get("title") or "").strip()
    title_lower = title.lower()
    company = str(posting.get("company") or "").strip().casefold()
    status = str(posting.get("validationStatus") or "")
    requirements = posting.get("requirements") or []
    description = str(posting.get("description") or "").strip()
    url = str(posting.get("originalUrl") or "").strip()
    if url and not _is_individual_job_url(url):
        return False
    aggregate_title = bool(re.search(
        r"\b\d+\s+(?:data\s+)?(?:scientist|analyst|science|engineering)?\s*jobs?\b|\bjobs?\s+in\s+[A-Z][\w, ]+",
        title,
        re.IGNORECASE,
    ))
    non_job_title = any(
        phrase in title_lower
        for phrase in (
            "join our team",
            "everything you need to know",
            "how to write",
            "job posting requirements",
            "careers:",
            "careers |",
            "careers at ",
            "work with us",
            "open positions",
        )
    ) or title_lower.endswith(" careers") or title_lower == "careers"
    placeholder_company = company in {"", "see original posting", "unknown", "linkedin", "jobstreet", "glassdoor"}
    return (
        not aggregate_title
        and not non_job_title
        and len(title) >= 8
        and not placeholder_company
        and status in {"Verified active", "Expired"}
        and bool(requirements)
        and len(description) >= 20
    )


def is_allowed_url(url: str, domains: list[str] | None = None) -> bool:
    """Only http(s) URLs on the configured allowed domains are fetched."""
    if is_search_result_page(url):
        return False
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return False
    host = parsed.hostname.lower().strip(".")
    if domains is None and get_settings().search_allow_all_domains:
        return True
    domains = domains if domains is not None else allowed_domains()
    return any(host == domain or host.endswith(f".{domain}") for domain in domains)


def default_location(
    settings: Settings | None = None, location: str | None = None
) -> str:
    """Human-readable location shown when an opened page does not state one."""
    settings = settings or get_settings()
    value = (location or settings.search_location or "").strip()
    if not value or value.lower() in {"worldwide", "global", "any"}:
        return _DEFAULT_LOCATION
    return value[:160]


_ROLE_FAMILY_ALIASES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("ai-ml", ("ai", "artificial intelligence", "machine learning", "ml", "deep learning", "data scien", "nlp", "computer vision", "llm")),
    ("data-analyst", ("data analyst", "business intelligence", "bi analyst", "analytics", "data analytic")),
    ("software-engineer", ("software engineer", "software developer", "web developer", "frontend", "backend", "full stack", "fullstack", "programmer")),
    ("marketing", ("marketing", "growth", "seo", "content", "social media", "brand", "digital market")),
    ("ux-design", ("ux", "ui", "user experience", "user interface", "product design", "interaction design", "designer")),
    ("healthcare", ("healthcare", "nurse", "clinical", "medical", "pharmac")),
    ("education", ("education", "teacher", "teaching", "educator", "tutor")),
)


def _known_role_family(value: str | None) -> str | None:
    text = str(value or "").strip().lower()
    text = re.sub(r"[^a-z0-9+]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return None
    padded = f" {text} "
    for family, keywords in _ROLE_FAMILY_ALIASES:
        for keyword in keywords:
            matched = f" {keyword} " in padded if len(keyword) <= 3 else keyword in text
            if matched:
                return family
    return None


def canonical_role_family(
    role_family: str | None = None, target_role: str | None = None
) -> str:
    """Map a free-text role or family onto a known seeded family.

    The explicit role family wins so a chosen family is never overridden by a
    broader target role. Users can type any role: known keywords reuse demo
    fixtures/saved runs, otherwise the value stays a slug for live search.
    """
    for value in (role_family, target_role):
        family = _known_role_family(value)
        if family:
            return family
    text = str(role_family or target_role or "").strip().lower()
    slug = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return (slug or "ai-ml")[:64]


def query_for(role_family: str, location: str | None = None) -> str:
    """Build an international query; no market is hard-coded."""
    role = (role_family or "").strip()
    base = _ROLE_QUERIES.get(role) or f"{role} job vacancy hiring entry level"
    location = (location or get_settings().search_location or "").strip()
    lowered = location.lower()
    if not location or lowered in {"worldwide", "global", "any"}:
        return base
    if lowered == "remote":
        return f"{base} remote"
    return f"{base} {location}"


def _query_key(
    settings: Settings, role_family: str, location: str | None = None
) -> str:
    location = (location or settings.search_location or "").strip()
    active_provider = (
        "serpapi_google_jobs"
        if settings.serpapi_api_key
        else settings.search_provider.lower()
    )
    payload = "|".join(
        [
            "opened-individual-job-postings-v3",
            active_provider,
            role_family,
            location.lower(),
            query_for(role_family, location),
            ",".join(allowed_domains(settings)),
        ]
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]


# --------------------------------------------------------------------------- #
# Per-query cache
# --------------------------------------------------------------------------- #
def _cache_path(key: str) -> Path:
    return CACHE_DIR / f"{key}.json"


def read_cache(key: str, ttl_minutes: int) -> dict[str, Any] | None:
    if ttl_minutes <= 0:
        return None
    path = _cache_path(key)
    if not path.exists():
        return None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        fetched = datetime.fromisoformat(str(payload["fetchedAt"]))
    except (OSError, ValueError, KeyError, TypeError):
        return None
    if fetched.tzinfo is None:
        fetched = fetched.replace(tzinfo=timezone.utc)
    age_minutes = (datetime.now(timezone.utc) - fetched).total_seconds() / 60
    if age_minutes > ttl_minutes:
        return None
    return payload


def write_cache(
    key: str,
    *,
    provider: str,
    searched_at: str,
    postings: list[dict[str, Any]],
    location: str = "",
) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    payload = {
        "key": key,
        "provider": provider,
        "searchedAt": searched_at,
        "location": location,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "postings": postings,
    }
    _atomic_write(_cache_path(key), payload)


def _atomic_write(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


# --------------------------------------------------------------------------- #
# Saved run (demo fallback)
# --------------------------------------------------------------------------- #
def load_demo_postings(role_family: str) -> list[dict[str, Any]]:
    with DATA_FILE.open(encoding="utf-8") as handle:
        postings = json.load(handle)
    return [posting for posting in postings if posting["roleFamily"] == role_family]


def load_last_run(role_family: str) -> dict[str, Any] | None:
    # Keep the explicitly scoped file cache first (also makes local tests and
    # development overrides deterministic), then fall back to durable DB rows.
    if LAST_RUN_FILE.exists():
        try:
            payload = json.loads(LAST_RUN_FILE.read_text(encoding="utf-8"))
            runs = payload.get("runs") if isinstance(payload, dict) else None
            run = runs.get(role_family) if isinstance(runs, dict) else None
            if isinstance(run, dict) and run.get("postings"):
                return run
        except (OSError, ValueError, TypeError):
            pass

    # Database-backed job rows survive container replacement when the service
    # uses PostgreSQL, so they are the durable fallback for the local JSON file.
    try:
        from sqlalchemy import select

        from app.db.base import SessionLocal
        from app.db.models import AnalysisRun, JobListing

        with SessionLocal() as db:
            candidates = db.scalars(
                select(AnalysisRun)
                .where(AnalysisRun.status == "completed")
                .order_by(AnalysisRun.updated_at.desc())
                .limit(50)
            ).all()
            for candidate in candidates:
                summary = candidate.result or {}
                if str(summary.get("roleFamily") or "") != role_family:
                    continue
                jobs = db.scalars(
                    select(JobListing)
                    .where(JobListing.run_id == candidate.id)
                    .order_by(JobListing.id)
                ).all()
                if not jobs:
                    continue
                return {
                    "searchedAt": str(summary.get("searchedAt") or candidate.updated_at.date().isoformat()),
                    "provider": str(summary.get("provider") or "Saved run (database)"),
                    "location": str(summary.get("searchLocation") or ""),
                    "byFixture": bool(summary.get("byFixture")),
                    "postings": [
                        {
                            "id": job.id,
                            "company": job.company,
                            "title": job.title,
                            "roleFamily": job.role_family,
                            "location": job.location or "",
                            "searchLocation": job.search_location or "",
                            "experienceLevel": job.experience_level or "",
                            "source": job.source,
                            "dateFound": job.date_found or "",
                            "postingDate": job.posting_date or "",
                            "originalUrl": job.original_url,
                            "validationStatus": job.retrieval_status,
                            "description": job.description or "",
                            "requirements": [
                                {"skill": requirement.skill_name, "type": requirement.requirement_type}
                                for requirement in job.requirements
                            ],
                        }
                        for job in jobs
                    ],
                }
    except Exception:  # noqa: BLE001 - no saved DB result is a cache miss
        return None
    return None


def _compact_last_run_postings(postings: list[dict[str, Any]], limit: int = 30) -> list[dict[str, Any]]:
    """Keep the saved-run fallback small enough to write inside a request."""
    compact: list[dict[str, Any]] = []
    for posting in postings[:limit]:
        item = dict(posting)
        description = str(item.get("description") or "")
        if len(description) > 1200:
            item["description"] = description[:1200]
        compact.append(item)
    return compact


def save_last_run(
    role_family: str,
    *,
    provider: str,
    searched_at: str,
    postings: list[dict[str, Any]],
    location: str = "",
) -> None:
    """Overwrite the one saved run for this role; it is a cache, not a dataset."""
    with timed("search.save_last_run", postings=len(postings)) as timer:
        payload: dict[str, Any] = {"runs": {}}
        if LAST_RUN_FILE.exists():
            try:
                existing = json.loads(LAST_RUN_FILE.read_text(encoding="utf-8"))
                if isinstance(existing, dict) and isinstance(existing.get("runs"), dict):
                    payload = {"runs": existing["runs"]}
            except (OSError, ValueError):
                pass
        saved_run = {
            "searchedAt": searched_at,
            "provider": provider,
            "location": location,
            "postings": _compact_last_run_postings(postings),
        }
        payload["runs"][role_family] = saved_run
        payload["savedAt"] = datetime.now(timezone.utc).isoformat()
        _atomic_write(LAST_RUN_FILE, payload)
        try:
            timer.meta["bytes"] = LAST_RUN_FILE.stat().st_size
        except OSError:
            timer.meta["bytes"] = 0


def _seeded_date(postings: list[dict[str, Any]], fallback: str) -> str:
    dates = [str(posting.get("dateFound") or "") for posting in postings]
    dates = [value for value in dates if len(value) >= 10]
    return max(dates) if dates else fallback


# --------------------------------------------------------------------------- #
# HTML / JSON-LD extraction
# --------------------------------------------------------------------------- #
def _html_to_text(value: str) -> str:
    text = _SCRIPT_RE.sub(" ", value or "")
    text = _TAG_RE.sub(" ", text)
    return re.sub(r"\s+", " ", unescape(text)).strip()


def _find_jobposting(html: str) -> dict[str, Any] | None:
    for raw in _JSONLD_RE.findall(html or ""):
        try:
            data = json.loads(unescape(raw).strip())
        except ValueError:
            continue
        stack: list[Any] = [data]
        while stack:
            current = stack.pop()
            if isinstance(current, list):
                stack.extend(current)
            elif isinstance(current, dict):
                kind = current.get("@type")
                kinds = kind if isinstance(kind, list) else [kind]
                if "JobPosting" in kinds:
                    return current
                stack.extend(current.values())
    return None


def _page_title(html: str, fallback: str) -> str:
    match = _TITLE_RE.search(html or "")
    if not match:
        return fallback
    title = _html_to_text(match.group(1)).split("|")[0].split(" - ")[0].strip()
    return title[:200] or fallback


def _meta_description(html: str) -> str:
    match = _META_DESC_RE.search(html or "")
    return _html_to_text(match.group(1))[:1200] if match else ""


def _guess_company(title: str) -> str:
    parts = re.split(r"\s+(?:at|@|-|–|\|)\s+", title, maxsplit=1)
    return parts[1].strip()[:120] if len(parts) == 2 else "See original posting"


def _job_location(job: dict[str, Any]) -> str:
    location = job.get("jobLocation")
    if isinstance(location, list):
        location = location[0] if location else None
    if not isinstance(location, dict):
        return ""
    address = location.get("address")
    if not isinstance(address, dict):
        return str(location.get("name") or "")[:160]
    parts = [
        address.get("addressLocality"),
        address.get("addressRegion"),
        address.get("addressCountry"),
    ]
    text = ", ".join(str(part) for part in parts if part)
    return text[:160]


_AGGREGATOR_HOSTS = (
    "linkedin.com", "glassdoor.com", "indeed.com", "jobstreet.com", "jobstreet.co.id",
    "jobstreet.com.my", "jobstreet.com.sg", "jobstreet.com.ph", "adzuna.com",
    "jooble.org", "jobsdb.com", "seek.com", "foundit.com.my", "foundit.in",
    "naukri.com", "monster.com", "careerbuilder.com", "dice.com", "ziprecruiter.com",
    "jora.com", "trovit.com", "jobrapido.com", "kalibrr.id", "loker.id", "glints.com",
    "karir.com", "dealls.com", "kitalulus.com",
)


def _company_from_url(url: str) -> str:
    """Recover an employer from ATS or employer career-site URLs when JSON-LD omits it."""
    try:
        parsed = urlparse(url)
    except ValueError:
        return ""
    host = (parsed.hostname or "").lower().removeprefix("www.")
    parts = [part for part in parsed.path.split("/") if part]
    if host.endswith("smartrecruiters.com") and parts:
        return parts[0].replace("-", " ").title()[:200]
    if host.endswith("greenhouse.io") and parts and parts[0] != "jobs":
        return parts[0].replace("-", " ").title()[:200]
    if host.endswith("lever.co") and parts:
        return parts[0].replace("-", " ").title()[:200]
    if host.endswith("ashbyhq.com") and parts:
        return parts[0].replace("-", " ").title()[:200]
    if host.endswith("myworkdayjobs.com"):
        return host.split(".")[0].replace("-", " ").title()[:200]
    if not host or any(host == agg or host.endswith(f".{agg}") for agg in _AGGREGATOR_HOSTS):
        return ""
    labels = [
        label for label in host.split(".")
        if label not in {"www", "careers", "career", "jobs", "job", "apply", "hire", "hiring", "work", "com", "co", "id", "my", "sg", "org", "net", "io", "ai", "app", "uk", "au", "us"}
    ]
    if labels:
        return labels[0].replace("-", " ").title()[:200]
    return ""


def _company_name(job: dict[str, Any], title: str, url: str = "") -> str:
    organisation = job.get("hiringOrganization")
    name = ""
    if isinstance(organisation, dict):
        name = str(organisation.get("name") or "").strip()
    elif isinstance(organisation, str):
        name = organisation.strip()
    if name and name.casefold() not in {"see original posting", "unknown", "careers"}:
        return name[:200]
    return _company_from_url(url) or _guess_company(title)


def _parse_date(value: Any) -> date | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        return None


def _source_label(url: str) -> str:
    host = (urlparse(url).hostname or "").lower()
    for domain, label in _SOURCE_LABELS.items():
        if host == domain or host.endswith(f".{domain}"):
            return f"{label} (live search)"
    return f"{host or 'Live Web Search'} (live search)"


def _clean_posting_description(text: str) -> str:
    """Keep the job body, not the surrounding company/about boilerplate."""
    value = (text or "").strip()
    # LinkedIn/JSON-LD often prefix the real advert with a company blurb.
    match = re.search(r"\bjob description\b", value, re.IGNORECASE)
    if match:
        value = value[match.end():]
    for marker in (
        "about the company",
        "legal notice:",
        "youtube:",
        "facebook:",
        "instagram:",
    ):
        index = value.lower().find(marker)
        if index >= 0:
            value = value[:index]
    return re.sub(r"\s+", " ", value).strip()


def posting_from_html(
    url: str,
    html: str,
    today: date,
    *,
    title_hint: str = "",
) -> dict[str, Any]:
    """Build a stored posting from the opened page, never from the snippet alone."""
    job = _find_jobposting(html) or {}
    # Never promote a Tavily result title/snippet into the stored job record.
    # The title must come from the opened page itself or its JobPosting JSON-LD.
    title = str(job.get("title") or _page_title(html, "Untitled posting"))[:200]
    company = _company_name(job, title, url)
    description_fields = [
        str(job.get(key) or "")
        for key in ("description", "qualifications", "responsibilities", "skills", "experienceRequirements")
    ]
    description = _html_to_text(" ".join(description_fields))
    description = _clean_posting_description(description)[:4000] or _meta_description(html)
    page_text = _html_to_text(html)
    cleaned_page = _clean_posting_description(page_text)[:4000]
    if len(description) < 250 and len(cleaned_page) > len(description):
        description = cleaned_page
    skills = skills_in_text(description) or skills_in_text(cleaned_page)
    valid_through = _parse_date(job.get("validThrough"))
    closed = any(marker in page_text.lower() for marker in _CLOSED_MARKERS)

    if valid_through and valid_through < today:
        status = "Expired"
        note = f"Posting closed on {valid_through.isoformat()}."
    elif closed:
        status = "Expired"
        note = "The opened page says the posting is closed or no longer available."
    elif not skills:
        status = "Unverifiable / Page opened, no requirements extracted"
        note = "The original page opened but no requirements could be extracted."
    else:
        status = "Verified active"
        note = "Original posting opened and requirements extracted from the page."

    emp_raw = job.get("employmentType")
    emp_text = ", ".join(str(v) for v in emp_raw) if isinstance(emp_raw, list) else str(emp_raw or "")
    exp_req = _html_to_text(str(job.get("experienceRequirements") or ""))
    edu_req = _html_to_text(str(job.get("educationRequirements") or ""))
    exp_parts = [part for part in (emp_text.strip(), exp_req, edu_req) if part]
    experience_level = " · ".join(exp_parts)[:120]

    return {
        "company": company,
        "title": title,
        "location": _job_location(job),
        "experienceLevel": experience_level,
        "source": _source_label(url),
        "dateFound": today.isoformat(),
        "postingDate": str(job.get("datePosted") or "")[:32] or None,
        "originalUrl": url,
        "validationStatus": status,
        "description": description or note,
        "requirements": [{"skill": skill, "type": "required"} for skill in skills[:12]],
    }


# --------------------------------------------------------------------------- #
# Permitted live fetch
# --------------------------------------------------------------------------- #
async def robots_allows(client: httpx.AsyncClient, url: str, user_agent: str) -> tuple[bool, str]:
    settings = get_settings()
    if not settings.search_respect_robots:
        return True, ""
    parsed = urlparse(url)
    base = f"{parsed.scheme}://{parsed.netloc}"
    if not await _host_is_public(parsed.hostname or ""):
        return False, "Source resolves to a blocked network address."
    parser = _ROBOTS_CACHE.get(base)
    if parser is None:
        parser = RobotFileParser()
        try:
            response = await client.get(
                f"{base}/robots.txt",
                headers={"User-Agent": user_agent},
                timeout=min(settings.search_fetch_timeout_seconds, 8),
            )
        except httpx.HTTPError:
            return False, "robots.txt could not be read; source skipped to stay compliant."
        if response.status_code in {401, 403} or response.status_code >= 500:
            return False, f"robots.txt returned HTTP {response.status_code}; source skipped."
        lines = [] if response.status_code >= 400 else response.text.splitlines()
        parser.parse(lines)
        _ROBOTS_CACHE[base] = parser
    if parser.can_fetch(user_agent, url):
        return True, ""
    return False, "robots.txt disallows opening this URL."


async def _open_posting(
    client: httpx.AsyncClient,
    result: dict[str, Any],
    today: date,
    *,
    location: str | None = None,
) -> dict[str, Any]:
    settings = get_settings()
    url = str(result.get("url") or "").strip()
    title_hint = str(result.get("title") or "").split("|")[0].strip()[:200]
    base = {
        "company": _guess_company(title_hint),
        "title": title_hint or "Untitled posting",
        "location": default_location(settings, location),
        "experienceLevel": "",
        "source": _source_label(url),
        "dateFound": today.isoformat(),
        "postingDate": None,
        "originalUrl": url,
        "validationStatus": "Inaccessible",
        "description": "",
        "requirements": [],
    }

    if not is_allowed_url(url):
        base["validationStatus"] = "Inaccessible / Source not permitted"
        base["description"] = "Search result is outside the permitted source list."
        return base

    allowed, reason = await robots_allows(client, url, settings.search_user_agent)
    if not allowed:
        base["validationStatus"] = "Inaccessible / robots.txt"
        base["description"] = reason
        return base

    try:
        response, body = await _fetch_limited(
            client,
            url,
            headers={
                "User-Agent": settings.search_user_agent,
                "Accept": "text/html,application/xhtml+xml",
            },
            timeout=settings.search_fetch_timeout_seconds,
        )
    except BlockedUrlError:
        base["validationStatus"] = "Inaccessible / Blocked network address"
        base["description"] = "The original URL resolves to a private or internal address."
        return base
    except httpx.HTTPError as exc:
        base["validationStatus"] = "Inaccessible / Fetch failed"
        base["description"] = f"Could not open the original posting ({type(exc).__name__})."
        return base

    if response.status_code in {404, 410}:
        base["validationStatus"] = "Expired / Not found"
        base["description"] = f"The original posting returned HTTP {response.status_code}."
        return base
    if response.status_code >= 400:
        base["validationStatus"] = f"Inaccessible / HTTP {response.status_code}"
        base["description"] = f"The original posting returned HTTP {response.status_code}."
        return base
    if not is_allowed_url(str(response.url)):
        base["validationStatus"] = "Inaccessible / Unpermitted redirect"
        base["description"] = "The original URL redirected outside the permitted sources."
        return base
    if not _is_individual_job_url(str(response.url)):
        base["validationStatus"] = "Expired / Redirected to careers page"
        base["description"] = "The original posting redirected to a homepage or generic careers listing."
        return base

    posting = posting_from_html(
        str(response.url),
        _decode_body(body, response),
        today,
        title_hint=title_hint,
    )
    return posting


_ATS_DOMAINS = [
    "greenhouse.io",
    "lever.co",
    "workdayjobs.com",
    "myworkdayjobs.com",
    "smartrecruiters.com",
    "ashbyhq.com",
    "bamboohr.com",
    "workable.com",
]
_MAJOR_BOARD_DOMAINS = [
    "linkedin.com",
    "indeed.com",
    "glassdoor.com",
    "jobstreet.com",
    "jobstreet.co.id",
    "jobstreet.com.my",
    "jobstreet.com.sg",
    "glints.com",
    "kalibrr.id",
    "loker.id",
    "adzuna.com",
    "jobsdb.com",
    "seek.com",
    "ziprecruiter.com",
]


def _source_groups(settings: Settings) -> list[list[str]]:
    """Build a compact set of source groups instead of multiplying every 4 domains."""
    if settings.search_allow_all_domains:
        return [[], _ATS_DOMAINS, _MAJOR_BOARD_DOMAINS]
    domains = [d.strip() for d in settings.search_allowed_domains.split(",") if d.strip()]
    return [domains[index:index + 8] for index in range(0, len(domains), 8)][:4] or [[]]


async def _tavily_search(
    settings: Settings,
    role_family: str,
    location: str | None = None,
    query_label: str | None = None,
    queries: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Discovery only. Results are snippets; each URL is opened afterwards.

    Uses a bounded set of broad + ATS/board queries over a single shared HTTP
    client so discovery stays fast and within budget.
    """
    if cost.budget_exceeded():
        raise RuntimeError("budget cap reached; using cached or saved run")
    fallback_query = query_for(query_label or role_family, location)
    planned = [fallback_query] + [q for q in (queries or []) if q.strip() and q.strip() != fallback_query]
    per_query = min(settings.search_max_results, 15)
    queries_to_run = planned[:3]
    groups = _source_groups(settings)

    # Build a focused task list (~6 requests instead of 78):
    # - All planned queries run unrestricted when open discovery is enabled
    # - Top 2 queries target ATS direct-employer pages
    # - Primary query targets major job boards
    search_pairs: list[tuple[list[str], str]] = []
    if settings.search_allow_all_domains:
        for q in queries_to_run:
            search_pairs.append(([], q))
        for q in queries_to_run[:2]:
            search_pairs.append((_ATS_DOMAINS, q))
        search_pairs.append((_MAJOR_BOARD_DOMAINS, queries_to_run[0]))
    else:
        for domains in groups:
            for q in queries_to_run[:2]:
                search_pairs.append((domains, q))

    request_semaphore = asyncio.Semaphore(6)

    async with httpx.AsyncClient(timeout=18) as client:
        async def fetch(domains: list[str], search_query: str) -> list[dict[str, Any]]:
            async with request_semaphore:
                if cost.budget_exceeded():
                    return []
                cost.record_search()
                payload: dict[str, Any] = {
                    "api_key": settings.search_api_key,
                    "query": search_query,
                    "max_results": per_query,
                    "search_depth": "basic",
                }
                if domains:
                    payload["include_domains"] = domains
                response = await client.post("https://api.tavily.com/search", json=payload)
                response.raise_for_status()
                return list(response.json().get("results", []))

        raw_batches = await asyncio.gather(
            *(fetch(domains, search_query) for domains, search_query in search_pairs),
            return_exceptions=True,
        )

    batches: list[list[dict[str, Any]]] = []
    for batch in raw_batches:
        if isinstance(batch, Exception):
            logger.warning("Tavily search batch failed: %s", batch)
            continue
        batches.append(batch)

    seen: set[str] = set()
    combined: list[dict[str, Any]] = []
    max_total = min(max(settings.search_max_results, 10), 30)
    for results in batches:
        for item in results:
            url = str(item.get("url") or "")
            key = url.lower().replace("http://", "https://").split("?")[0].rstrip("/")
            if not url or key in seen:
                continue
            if not is_allowed_url(url) or not _is_individual_job_url(url):
                continue
            seen.add(key)
            combined.append(item)
            if len(combined) >= max_total:
                return combined
    return combined


async def _live_discovery(
    settings: Settings,
    role_family: str,
    today: date,
    location: str | None = None,
    query_label: str | None = None,
    queries: list[str] | None = None,
) -> list[dict[str, Any]]:
    results = await _tavily_search(settings, role_family, location, query_label, queries)
    if not results:
        raise RuntimeError("live search returned no permitted results")

    semaphore = asyncio.Semaphore(16)

    async with httpx.AsyncClient(
        timeout=settings.search_fetch_timeout_seconds,
        follow_redirects=True,
    ) as client:

        async def open_one(result: dict[str, Any]) -> dict[str, Any]:
            async with semaphore:
                return await _open_posting(client, result, today, location=location)

        # Keep the gather inside the client's context: opening the discovered
        # job pages must happen while the HTTP client is still open.
        opened = await asyncio.gather(*(open_one(result) for result in results))

    candidates = [
        posting for posting in opened
        if posting.get("originalUrl")
        and not any(
            marker in str(posting.get("validationStatus") or "").lower()
            for marker in ("inaccessible", "not found", "robots")
        )
    ]

    # Run the lightweight relevance check FIRST (title + 500-char excerpt) so
    # irrelevant postings are dropped before heavy requirement extraction runs.
    if candidates:
        try:
            from app.services.llm_relevance import filter_by_relevance

            with timed(
                "search.relevance_total",
                candidates=len(candidates),
                status="error",
            ) as relevance_timer:
                candidates = await asyncio.to_thread(
                    filter_by_relevance,
                    candidates,
                    str(query_label or role_family),
                    str(location or ""),
                )
                relevance_timer.meta["status"] = "ok"
                relevance_timer.meta["kept"] = len(candidates)
        except Exception:
            logger.exception("LLM relevance check failed; keeping all candidates")

    candidates = candidates[:20]

    # Let the model decide the requirements only for relevant opened pages.
    if candidates:
        try:
            from app.services.llm_requirements import extract_requirements

            with timed(
                "search.extraction_total",
                postings=len(candidates),
                status="error",
            ) as extraction_timer:
                mapped = await asyncio.to_thread(extract_requirements, candidates)
                extraction_timer.meta["status"] = "ok"
            for posting in candidates:
                requirements = mapped.get(str(posting.get("originalUrl")), [])
                if requirements:
                    posting["requirements"] = requirements
                    if str(posting.get("validationStatus") or "").startswith("Unverifiable"):
                        posting["validationStatus"] = "Verified active"
        except Exception:
            logger.exception("LLM requirement extraction failed; using deterministic requirements")

    actual = [posting for posting in candidates if _is_actual_posting(posting)]
    if not actual:
        raise RuntimeError(
            "Search found no accessible individual job pages with extracted requirements; "
            "job-board result pages and inaccessible sources were excluded."
        )
    return dedupe_postings(actual)


# --------------------------------------------------------------------------- #
# SerpApi Google Jobs provider
# --------------------------------------------------------------------------- #
_COUNTRY_GL_MAP: tuple[tuple[tuple[str, ...], str], ...] = (
    (("indonesia", "jakarta", "bali", "surabaya", "bandung", "yogyakarta", "medan"), "id"),
    (("malaysia", "kuala lumpur", "sepang", "selangor", "penang", "johor", "cyberjaya", "petaling jaya"), "my"),
    (("singapore",), "sg"),
    (("united states", "usa", "u.s.", "america", "new york", "california", "texas", "san francisco", "austin"), "us"),
    (("united kingdom", "uk", "london", "manchester"), "uk"),
    (("australia", "sydney", "melbourne", "brisbane"), "au"),
    (("canada", "toronto", "vancouver", "montreal"), "ca"),
    (("germany", "berlin", "munich", "frankfurt"), "de"),
    (("japan", "tokyo", "osaka"), "jp"),
    (("india", "bangalore", "bengaluru", "mumbai", "delhi", "hyderabad"), "in"),
    (("philippines", "manila", "cebu"), "ph"),
    (("thailand", "bangkok"), "th"),
    (("vietnam", "ho chi minh", "hanoi"), "vn"),
)


def _infer_gl(location: str) -> str | None:
    lowered = location.strip().lower()
    if not lowered or lowered in {"worldwide", "global", "any", "remote"}:
        return None
    for markers, code in _COUNTRY_GL_MAP:
        if any(marker in lowered for marker in markers):
            return code
    return None


def _parse_relative_posted_at(raw: str | None, today: date) -> str | None:
    text = str(raw or "").strip().lower()
    if not text:
        return None
    if "today" in text or "just posted" in text or "hour" in text or "minute" in text:
        return today.isoformat()
    if "yesterday" in text:
        return (today - timedelta(days=1)).isoformat()
    match = re.search(r"(\d+)\+?\s*(day|week|month)", text)
    if not match:
        return None
    amount = int(match.group(1))
    unit = match.group(2)
    if unit == "day":
        return (today - timedelta(days=amount)).isoformat()
    if unit == "week":
        return (today - timedelta(days=amount * 7)).isoformat()
    if unit == "month":
        return (today - timedelta(days=amount * 30)).isoformat()
    return None


def _serpapi_apply_url(item: dict[str, Any]) -> str:
    for option in item.get("apply_options") or []:
        if isinstance(option, dict):
            link = str(option.get("link") or "").strip()
            if link.lower().startswith(("http://", "https://")):
                return link
    for key in ("source_link", "share_link"):
        link = str(item.get(key) or "").strip()
        if link.lower().startswith(("http://", "https://")):
            return link
    return ""


def _serpapi_fallback_requirements(item: dict[str, Any], description: str) -> list[dict[str, str]]:
    """Deterministic requirements when the LLM is unavailable.

    Combines alias-detected skills with the posting's qualification bullets.
    The previous version returned alias matches exclusively, which reduced
    many postings to a single generic pill such as "Communication".
    """
    reqs: list[dict[str, str]] = []
    seen: set[str] = set()

    def _add(label: str) -> bool:
        clean = canonical_skill(re.sub(r"\s+", " ", label or "").strip(" •-–.,;:"))
        key = clean.lower()
        if len(clean) < 3 or key in seen:
            return False
        seen.add(key)
        reqs.append({"skill": clean, "type": "required"})
        return len(reqs) >= 12

    for skill in skills_in_text(description):
        if _add(skill):
            return reqs

    for block in item.get("job_highlights") or []:
        if not isinstance(block, dict):
            continue
        if "qualif" not in str(block.get("title") or "").lower():
            continue
        for entry in block.get("items") or []:
            text = re.sub(r"\s+", " ", str(entry or "")).strip(" •-–.")
            text = re.sub(r"^(qualifications?|requirements?)\s+", "", text, flags=re.IGNORECASE)
            label = text.split(";", 1)[0].strip(" ,:")
            if len(label) < 4:
                continue
            if _add(label[:90].rstrip(" ,;:")):
                return reqs
    return reqs


def _posting_from_serpapi_job(
    item: dict[str, Any],
    today: date,
    settings: Settings,
    requested_location: str,
) -> dict[str, Any] | None:
    title = str(item.get("title") or "").strip()[:200]
    company = str(item.get("company_name") or "").strip()[:200]
    url = _serpapi_apply_url(item)
    if not title or not company or not url:
        return None

    via = re.sub(r"^via\s+", "", str(item.get("via") or "").strip(), flags=re.IGNORECASE)
    source = f"{via} (Google Jobs)" if via else "Google Jobs (SerpApi)"
    thumbnail = str(item.get("thumbnail") or "").strip()[:700] or None

    detected = item.get("detected_extensions") if isinstance(item.get("detected_extensions"), dict) else {}
    posting_date = _parse_relative_posted_at(detected.get("posted_at"), today)
    employment_type = str(detected.get("schedule_type") or "").strip()[:60] or None
    work_mode = "Remote" if detected.get("work_from_home") else None
    salary_range = str(detected.get("salary") or "").strip()[:80] or None
    posted_ago = str(detected.get("posted_at") or "").strip()[:60] or None

    exp_parts: list[str] = []
    if employment_type:
        exp_parts.append(employment_type)
    if work_mode:
        exp_parts.append(work_mode)
    if detected.get("qualifications"):
        exp_parts.append(str(detected["qualifications"]))
    if salary_range:
        exp_parts.append(salary_range)
    experience_level = " · ".join(exp_parts)[:120]

    job_highlights: list[dict[str, Any]] = []
    for block in item.get("job_highlights") or []:
        if not isinstance(block, dict):
            continue
        heading = str(block.get("title") or "").strip()[:80]
        items_list = [str(x).strip() for x in (block.get("items") or []) if str(x).strip()]
        if heading and items_list:
            job_highlights.append({"title": heading, "items": items_list[:15]})

    apply_options: list[dict[str, str]] = []
    seen_apply_links: set[str] = set()
    for option in item.get("apply_options") or []:
        if not isinstance(option, dict):
            continue
        opt_link = str(option.get("link") or "").strip()[:700]
        if not opt_link.lower().startswith(("http://", "https://")) or opt_link in seen_apply_links:
            continue
        seen_apply_links.add(opt_link)
        opt_title = str(option.get("title") or "").strip()[:80] or "Apply"
        apply_options.append({"title": opt_title, "link": opt_link})
        if len(apply_options) >= 6:
            break

    raw_desc = str(item.get("description") or "").replace("\r\n", "\n").strip()
    cleaned_lines = [re.sub(r"[ \t]+", " ", line).strip() for line in raw_desc.split("\n")]
    description = re.sub(r"\n{3,}", "\n\n", "\n".join(cleaned_lines)).strip()[:4000]

    req_parts = [description]
    for block in job_highlights:
        if block["title"].lower() in {"qualifications", "responsibilities"}:
            req_parts.append(f"{block['title']}: " + "; ".join(block["items"][:8]))
    req_text = " ".join(p for p in req_parts if p).strip()[:4000]
    requirements = _serpapi_fallback_requirements(item, req_text)

    return {
        "company": company,
        "title": title,
        "companyLogoUrl": thumbnail,
        "employmentType": employment_type,
        "workMode": work_mode,
        "salaryRange": salary_range,
        "postedAgo": posted_ago,
        "jobHighlights": job_highlights,
        "applyOptions": apply_options,
        "location": str(item.get("location") or "").strip()[:160] or default_location(settings, requested_location),
        "experienceLevel": experience_level,
        "source": source,
        "dateFound": today.isoformat(),
        "postingDate": posting_date,
        "originalUrl": url,
        "validationStatus": "Verified active",
        "description": description or f"{title} at {company}.",
        "requirements": requirements,
    }


async def _serpapi_google_jobs(
    settings: Settings,
    role_family: str,
    today: date,
    location: str | None = None,
    query_label: str | None = None,
) -> list[dict[str, Any]]:
    """Fetch structured active job postings from SerpApi Google Jobs API."""
    if cost.budget_exceeded():
        raise RuntimeError("budget cap reached; using cached or saved run")

    role_query = (query_label or role_family or "").strip()
    raw_loc = (location or settings.search_location or "").strip()
    lowered_loc = raw_loc.lower()

    normalized_loc = raw_loc
    if lowered_loc in {"america", "usa", "u.s.", "us"}:
        normalized_loc = "United States"
    elif lowered_loc in {"uk", "britain", "great britain"}:
        normalized_loc = "United Kingdom"

    base_params: dict[str, Any] = {
        "engine": "google_jobs",
        "q": role_query,
        "hl": "en",
        "api_key": settings.serpapi_api_key,
    }
    if lowered_loc == "remote":
        base_params["q"] = f"{role_query} remote"
        base_params["ltype"] = "1"
    elif normalized_loc and lowered_loc not in {"worldwide", "global", "any"}:
        base_params["location"] = normalized_loc
        gl = _infer_gl(normalized_loc)
        if gl:
            base_params["gl"] = gl

    max_pages = max(1, min(int(settings.serpapi_max_pages), 3))
    raw_jobs: list[dict[str, Any]] = []

    async with httpx.AsyncClient(timeout=20) as client:
        next_page_token: str | None = None
        for page_index in range(max_pages):
            if cost.budget_exceeded():
                break
            params = dict(base_params)
            if next_page_token:
                params["next_page_token"] = next_page_token
            cost.record_search()
            response = await client.get("https://serpapi.com/search.json", params=params)
            data = response.json() if response.content else {}

            def _is_empty_or_loc_error(resp: httpx.Response, payload: dict[str, Any]) -> bool:
                err = str(payload.get("error") or "").lower()
                if resp.status_code == 400 or "location" in err:
                    return True
                if "hasn't returned any results" in err or "no results" in err:
                    return True
                if resp.is_success and not err:
                    jobs = payload.get("jobs_results")
                    return not isinstance(jobs, list) or len(jobs) == 0
                return False

            # Universal country/location fallback on page 0:
            # 1) Drop strict `location` + `hl="en"` and fold location into `q`
            #    (allows local-language Google Jobs results in any country).
            # 2) If still empty, drop `gl` as well to let global Google Jobs match.
            if (
                page_index == 0
                and normalized_loc
                and lowered_loc not in {"worldwide", "global", "any", "remote"}
                and _is_empty_or_loc_error(response, data)
            ):
                if ("location" in base_params or "hl" in base_params) and not cost.budget_exceeded():
                    fallback_params = {
                        k: v for k, v in base_params.items() if k not in {"location", "hl"}
                    }
                    fallback_params["q"] = f"{role_query} {normalized_loc}".strip()
                    cost.record_search()
                    response = await client.get("https://serpapi.com/search.json", params=fallback_params)
                    data = response.json() if response.content else {}
                    base_params = fallback_params

                if _is_empty_or_loc_error(response, data) and "gl" in base_params and not cost.budget_exceeded():
                    global_params = {k: v for k, v in base_params.items() if k != "gl"}
                    cost.record_search()
                    response = await client.get("https://serpapi.com/search.json", params=global_params)
                    data = response.json() if response.content else {}
                    base_params = global_params

            response.raise_for_status()
            if data.get("error"):
                raise RuntimeError(f"SerpApi Google Jobs error: {data['error']}")

            page_jobs = data.get("jobs_results") or []
            if not isinstance(page_jobs, list) or not page_jobs:
                break
            raw_jobs.extend(job for job in page_jobs if isinstance(job, dict))

            pagination = data.get("serpapi_pagination") or {}
            next_page_token = pagination.get("next_page_token") if isinstance(pagination, dict) else None
            if not next_page_token:
                break

    postings: list[dict[str, Any]] = []
    for item in raw_jobs:
        parsed = _posting_from_serpapi_job(item, today, settings, raw_loc or "worldwide")
        if parsed is not None:
            postings.append(parsed)

    if not postings:
        raise RuntimeError("SerpApi Google Jobs returned no matching postings for this query.")

    # Extract rich, field-agnostic requirements with Gemini when available.
    try:
        from app.services.llm_requirements import extract_requirements

        mapped = await asyncio.to_thread(extract_requirements, postings)
        for posting in postings:
            extracted = mapped.get(str(posting.get("originalUrl")), [])
            if extracted:
                posting["requirements"] = extracted
    except Exception:
        logger.warning("LLM requirement extraction unavailable for SerpApi postings; using parsed qualifications/skills")

    # Keep postings that have at least one requirement (extracted or from qualifications).
    usable = [p for p in postings if p.get("requirements")]
    return dedupe_postings(usable or postings)


# --------------------------------------------------------------------------- #
# Public entry point
# --------------------------------------------------------------------------- #
def dedupe_postings(postings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    from app.tools import deduplicate_job_listings

    return list(deduplicate_job_listings(postings))


def _fallback(
    role_family: str,
    reason: str,
    today: str,
    location: str | None = None,
    query_label: str | None = None,
    *,
    canonical: dict[str, Any] | None = None,
    search_key: str = "",
) -> DiscoveryResult:
    settings = get_settings()
    location = (location or settings.search_location or "").strip() or "worldwide"
    saved = load_last_run(role_family)
    saved_location = ""
    requested_scope = " ".join(location.casefold().split())
    saved_scope = ""
    if saved is not None:
        saved_location = str(saved.get("location") or "").strip()
        saved_scope = " ".join(saved_location.casefold().split())
    saved_provider = str((saved or {}).get("provider") or "").casefold()
    saved_postings = [
        posting
        for posting in ((saved or {}).get("postings") or [])
        if isinstance(posting, dict) and _is_actual_posting(posting)
    ]
    saved_is_fixture = bool((saved or {}).get("byFixture")) or any(
        marker in saved_provider for marker in ("seeded demo", "fixture", "fallback")
    )
    # A saved run is only a useful fallback when it came from live search and
    # used the same explicit scope. Never let a Malaysia demo fixture stand in
    # for a user's worldwide/remote/country-specific search in live mode.
    is_static_fixture = False
    if saved is not None and not saved_is_fixture and saved_scope == requested_scope and saved_postings:
        postings = saved_postings
        searched_at = str(saved.get("searchedAt") or today)
        provider = "Saved run (last successful search)"
        label = f"Showing the saved results of the last successful search, retrieved {searched_at}"
        label += f" for {saved_location}." if saved_location else "."
    elif settings.allow_demo_fixture:
        demo_rows = load_demo_postings(role_family)
        if demo_rows:
            postings = demo_rows
            searched_at = _seeded_date(demo_rows, today)
            provider = "Static sample fixture (offline demo)"
            is_static_fixture = True
            label = (
                f"Showing static sample fixture for '{role_family}' (dated {searched_at}); "
                "this is static sample data, not a live or verified listing."
            )
        else:
            postings = []
            searched_at = today
            provider = "Live search unavailable"
            label = f"No live search result or static sample is available for role family '{role_family}'."
    else:
        postings = []
        searched_at = today
        provider = "Live search unavailable"
        if saved_is_fixture:
            label = "The only saved results are demo fixtures, so they were excluded from this live assessment."
        elif saved is not None and not saved_postings:
            label = "Saved results were excluded because they did not contain an opened individual job page with extracted requirements."
        elif saved is not None and saved_scope != requested_scope:
            label = f"A saved search exists for {saved_location or 'an unknown scope'}, not the requested scope {location}."
        else:
            label = f"No live search result is available for role family '{role_family}'."

    return DiscoveryResult(
        postings=dedupe_postings(postings),
        provider=provider,
        by_fixture=bool(postings),
        is_static_fixture=is_static_fixture,
        searched_at=searched_at,
        query=query_for(query_label or role_family, location),
        location=location,
        canonical=canonical or {},
        search_key=search_key,
        warnings=[
            f"{reason} {label} This is a cache of one run, not a collected dataset."
        ],
    )


async def discover_postings(
    role_family: str,
    location: str | None = None,
    query_label: str | None = None,
    *,
    search_mode: str = "standard",
    user_id: str | None = None,
    is_demo: bool = False,
) -> DiscoveryResult:
    """Time the whole market-intelligence/search node without changing it."""
    with timed(
        "search.node.market_intelligence",
        search_mode=search_mode,
        is_demo=is_demo,
        has_label=bool(query_label),
    ):
        return await _discover_postings_inner(
            role_family,
            location,
            query_label,
            search_mode=search_mode,
            user_id=user_id,
            is_demo=is_demo,
        )


async def _discover_postings_inner(
    role_family: str,
    location: str | None = None,
    query_label: str | None = None,
    *,
    search_mode: str = "standard",
    user_id: str | None = None,
    is_demo: bool = False,
) -> DiscoveryResult:
    """Discover postings for ``role_family`` using SerpApi Deep Search -> Tavily -> stale cache.

    ``query_label`` (for example a free-text target role) only changes the
    search phrase; fixtures, saved runs and labels stay keyed by role family.
    """
    settings = get_settings()
    role_family = canonical_role_family(role_family, query_label)
    today = date.today()
    soft_deadline = float(settings.search_soft_deadline_seconds or 0)
    deadline = time.monotonic() + soft_deadline if soft_deadline > 0 else None
    location = (location or settings.search_location or "").strip() or "worldwide"
    label = (query_label or role_family).strip() or role_family
    from app.services.query_normalize import canonicalize_search, search_fingerprint

    canonical = canonicalize_search(label, location, search_mode=search_mode)
    search_role = canonical.role or label
    search_location = canonical.location or location
    search_key = search_fingerprint(canonical, search_mode)
    canonical_payload = canonical.model_dump(by_alias=True)
    query = query_for(search_role, search_location)

    use_serpapi = bool(settings.serpapi_api_key)
    use_deep = use_serpapi and (
        settings.serpapi_strategy.strip().lower() == "deep" or search_mode == "freelance"
    )
    if not use_serpapi and not settings.search_api_key:
        return _fallback(
            role_family,
            "No search API key configured, so live search cannot run.",
            today.isoformat(),
            location,
            query_label=label,
            canonical=canonical_payload,
            search_key=search_key,
        )

    # 1) Deep Search orchestrator (handles its own global DB cache, credit guard & 4 engines)
    deep_telemetry: dict[str, Any] = {}
    serpapi_error: Exception | None = None
    postings: list[dict[str, Any]] = []
    provider = "Deep Search (SerpApi)" if use_deep else (
        "Google Jobs (SerpApi)" if use_serpapi else f"{settings.search_provider.title()} live search"
    )

    if use_deep:
        from app.services.deep_search import read_stale_serpapi_cache, run_deep_search

        try:
            with telemetry.span("search", "deep_search"), timed(
                "search.serpapi_total",
                search_mode=search_mode,
                status="error",
            ) as serpapi_timer:
                deep = await asyncio.to_thread(
                    run_deep_search,
                    search_role,
                    search_location,
                    search_mode=search_mode,
                    user_id=user_id,
                    is_demo=is_demo,
                    settings=settings,
                    today=today,
                    deadline=deadline,
                )
                serpapi_timer.meta["status"] = "ok"
                serpapi_timer.meta["postings"] = len(deep.postings or [])
            postings = list(deep.postings)
            provider = deep.provider
            deep_telemetry = dict(deep.telemetry or {})

            # Run LLM requirement extraction on eligible API postings (top 15, 7-day cached).
            if postings:
                try:
                    from app.services.llm_requirements import extract_requirements

                    with telemetry.span("search", "extract_requirements", postings=len(postings)), timed(
                        "search.extraction_total",
                        postings=len(postings),
                        status="error",
                    ) as extraction_timer:
                        mapped = await asyncio.to_thread(
                            extract_requirements, postings, deadline=deadline
                        )
                        extraction_timer.meta["status"] = "ok"
                    for posting in postings:
                        extracted = mapped.get(str(posting.get("originalUrl") or ""))
                        if extracted:
                            posting["requirements"] = extracted
                except Exception:
                    logger.warning("LLM requirement extraction unavailable for Deep Search postings; keeping deterministic skills")

            from app.tools import validate_job_posting

            valid = [posting for posting in postings if validate_job_posting(posting)["valid"]]
            with telemetry.span("search", "save_last_run", postings=len(postings)):
                save_last_run(
                    role_family,
                    provider=provider,
                    searched_at=deep.searched_at or today.isoformat(),
                    postings=postings,
                    location=location,
                )
            partial = bool(getattr(deep, "partial", False))
            partial_reason = str(getattr(deep, "partial_reason", "") or "")
            if partial:
                telemetry.mark_partial(partial_reason or "search soft deadline reached")
            return DiscoveryResult(
                postings=postings,
                provider=provider,
                by_fixture=False,
                searched_at=deep.searched_at or today.isoformat(),
                query=query,
                cached=deep.cached,
                location=deep.location or location,
                telemetry=deep_telemetry,
                partial=partial,
                partial_reason=partial_reason,
                canonical=canonical_payload,
                search_key=search_key,
                warnings=[redact_text(w) for w in (list(deep.warnings) or [])]
                or [
                    f"Deep Search run on {deep.searched_at or today.isoformat()} for {location}; "
                    f"{len(valid)} of {len(postings)} unique posting(s) verified active."
                ],
            )
        except Exception as exc:  # noqa: BLE001
            serpapi_error = exc
            logger.info("SerpApi Deep Search fallback triggered (%s)", redact_text(exc))

    key = _query_key(settings, search_role, search_location)
    if not use_deep:
        cached = read_cache(key, settings.search_cache_ttl_minutes)
        if cached and cached.get("postings"):
            cached_provider = str(cached.get("provider") or provider)
            if "cached" not in cached_provider.lower():
                cached_provider = f"{cached_provider} (cached)"
            return DiscoveryResult(
                postings=dedupe_postings(list(cached["postings"])),
                provider=cached_provider,
                by_fixture=False,
                searched_at=str(cached.get("searchedAt") or today.isoformat()),
                query=query,
                cached=True,
                location=str(cached.get("location") or location),
                canonical=canonical_payload,
                search_key=search_key,
                warnings=[
                    f"Search results reused from the per-query cache; original search run on "
                    f"{cached.get('searchedAt') or 'an earlier date'}."
                ],
            )

    try:
        if use_serpapi and not use_deep:
            try:
                postings = await _serpapi_google_jobs(settings, role_family, today, search_location, search_role)
            except Exception as exc:  # noqa: BLE001
                serpapi_error = exc
                if not settings.search_api_key:
                    raise
                logger.info(
                    "SerpApi Google Jobs unavailable or empty (%s); falling back to %s live search",
                    redact_text(exc),
                    settings.search_provider,
                )

        if not postings and settings.search_api_key:
            queries: list[str] = []
            try:
                from app.services.llm_query_planner import plan_queries

                plan = await asyncio.to_thread(plan_queries, search_role, search_location)
                queries = plan.queries
                if plan.role_family:
                    role_family = canonical_role_family(plan.role_family)
            except Exception:
                logger.info("Query planner unavailable; using deterministic query", exc_info=True)
            postings = await _live_discovery(settings, role_family, today, search_location, search_role, queries)
            for item in postings:
                item.setdefault("sourceEngine", settings.search_provider)
                item.setdefault("evidenceLevel", "partial")
                item.setdefault("retrievedAt", today.isoformat())
                status_str = str(item.get("validationStatus") or "")
                if not status_str.startswith(("Expired", "Inaccessible")):
                    item["validationStatus"] = "Verified active"
            if use_serpapi and serpapi_error is not None:
                provider = f"{settings.search_provider.title()} live search (SerpApi fallback)"
        if not postings:
            if serpapi_error is not None:
                raise serpapi_error
            raise RuntimeError("no permitted posting could be opened")

        from app.tools import validate_job_posting

        valid = [posting for posting in postings if validate_job_posting(posting)["valid"]]

        write_cache(
            key,
            provider=provider,
            searched_at=today.isoformat(),
            postings=postings,
            location=location,
        )
        save_last_run(
            role_family,
            provider=provider,
            searched_at=today.isoformat(),
            postings=postings,
            location=location,
        )
        return DiscoveryResult(
            postings=postings,
            provider=provider,
            by_fixture=False,
            searched_at=today.isoformat(),
            query=query,
            location=location,
            telemetry={"enginesCalled": [settings.search_provider], "fallbackUsed": True},
            canonical=canonical_payload,
            search_key=search_key,
            warnings=[
                f"Live search run on {today.isoformat()} for {location}; {len(valid)} of "
                f"{len(postings)} opened posting(s) are verified active. "
                "Fallback results carry lower structured evidence."
            ],
        )
    except Exception as exc:  # noqa: BLE001 - check 7-day stale cache before saved-run fallback
        if use_deep:
            from app.services.deep_search import read_stale_serpapi_cache

            stale = read_stale_serpapi_cache(search_role, search_location, search_mode=search_mode, max_age_days=7)
            if stale and stale.get("postings"):
                retrieved_date = str(stale.get("retrievedAt") or today.isoformat())
                return DiscoveryResult(
                    postings=list(stale["postings"]),
                    provider=f"{stale.get('provider') or 'SerpApi'} (stale cache · {retrieved_date})",
                    by_fixture=True,
                    searched_at=retrieved_date,
                    query=query,
                    cached=True,
                    location=location,
                    telemetry={**dict(stale.get("telemetry") or {}), "stale": True, "cacheHit": True},
                    canonical=canonical_payload,
                    search_key=search_key,
                    warnings=[
                        f"Live search failed ({redact_text(exc)}). Showing cached results retrieved {retrieved_date} (within 7-day window)."
                    ],
                )
        return _fallback(
            role_family,
            f"Live search failed ({redact_text(exc)}).",
            today.isoformat(),
            location,
            query_label=label,
            canonical=canonical_payload,
            search_key=search_key,
        )


def normalise_requirements(posting: dict[str, Any]) -> list[dict[str, str]]:
    from app.tools import extract_job_requirements

    return extract_job_requirements(posting)
