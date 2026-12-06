"""Deterministic Python tools used by the assessment pipeline.

Every number the product shows — match scores, demand percentages, gap
priorities, sample-size confidence and roadmap durations — is computed here (or
in the small services these functions wrap). No LLM is allowed to invent a
number.

The public names match the PRD tool list:

    parsing:        parse_cv, parse_curriculum
    jobs:           extract_job_requirements, normalize_skills,
                    deduplicate_job_listings, validate_job_posting
    scoring/stats:  calculate_job_match, rank_job_matches,
                    analyze_skill_demand (Pandas), check_sample_size
    gaps/coverage:  compute_gap_priority, classify_coverage
    links/progress: check_link, update_progress
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Iterable, Mapping

import httpx

from app.core.config import get_settings
from app.services import coverage as coverage_service
from app.services import match as match_service
from app.services import pdf as pdf_service
from app.services.roadmap import MARKING_TO_STATUS, recalculate
from app.services.skills import canonical_skill, skill_key

# --------------------------------------------------------------------------- #
# Parsing
# --------------------------------------------------------------------------- #
def parse_cv(pdf_bytes: bytes) -> pdf_service.ParsedCv:
    """Extract text from a text-based PDF and return a reviewable CV draft."""
    text, pages = pdf_service.extract_pdf_text(pdf_bytes)
    parsed = pdf_service.parse_cv_text(text)
    parsed.pages = pages
    parsed.text_chars = len(text)
    return parsed


def parse_curriculum(pdf_bytes: bytes) -> pdf_service.ParsedCurriculum:
    """Extract course titles + years from a text-based curriculum PDF."""
    text, pages = pdf_service.extract_pdf_text(pdf_bytes)
    parsed = pdf_service.parse_curriculum_text(text)
    parsed.pages = pages
    parsed.text_chars = len(text)
    return parsed


# --------------------------------------------------------------------------- #
# Job tools
# --------------------------------------------------------------------------- #
def _requirement(skill: str, req_type: str = "required") -> dict[str, str]:
    return {
        "skill": canonical_skill(skill),
        "type": "preferred" if str(req_type).lower() == "preferred" else "required",
    }


def normalize_skills(skills: Iterable[Any]) -> list[str]:
    """Canonicalise and de-duplicate skills from strings, dicts or ORM rows."""
    seen: set[str] = set()
    output: list[str] = []
    for item in skills:
        if isinstance(item, Mapping):
            raw = item.get("skill") or item.get("name") or item.get("skillName") or ""
        else:
            raw = getattr(item, "skill_name", None) or getattr(item, "name", None) or item
        name = canonical_skill(str(raw))
        key = skill_key(name)
        if not name or key in seen:
            continue
        seen.add(key)
        output.append(name)
    return output


def extract_job_requirements(posting: Mapping[str, Any]) -> list[dict[str, str]]:
    """Normalise a posting's requirement list, de-duplicating by skill."""
    raw_requirements = posting.get("requirements") or posting.get("skills") or []
    seen: set[str] = set()
    output: list[dict[str, str]] = []
    for requirement in raw_requirements:
        if isinstance(requirement, str):
            skill, req_type = requirement, "required"
        else:
            skill = str(requirement.get("skill") or requirement.get("name") or "")
            req_type = str(requirement.get("type") or "required")
        normalized = _requirement(skill, req_type)
        if isinstance(requirement, Mapping):
            for key in ("text_original", "canonical_name", "kind", "level_hint", "evidence_quote"):
                if requirement.get(key) is not None:
                    normalized[key] = str(requirement[key])
        key = skill_key(normalized["skill"])
        if not normalized["skill"] or key in seen:
            continue
        seen.add(key)
        output.append(normalized)
    return output


def _canonical_url(url: str) -> str:
    from urllib.parse import urlsplit, urlunsplit

    try:
        parts = urlsplit(url.strip())
        path = parts.path.rstrip("/")
        return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), path, "", ""))
    except Exception:  # noqa: BLE001
        return url.strip().lower()


def deduplicate_job_listings(
    postings: Iterable[Mapping[str, Any]],
) -> list[Mapping[str, Any]]:
    """Drop duplicate postings by canonical URL first, then company/title/location."""
    seen_urls: set[str] = set()
    seen_keys: set[str] = set()
    unique: list[Mapping[str, Any]] = []

    for posting in postings:
        url_key = _canonical_url(str(posting.get("originalUrl") or posting.get("url") or ""))
        key = (
            str(posting.get("company", "")).strip().lower()
            + "|"
            + str(posting.get("title", "")).strip().lower()
            + "|"
            + str(posting.get("location", "")).strip().lower()
        )
        if url_key and url_key in seen_urls:
            continue
        if key.strip("|") and key in seen_keys:
            continue
        if url_key:
            seen_urls.add(url_key)
        seen_keys.add(key)
        unique.append(posting)
    return unique


def validate_job_posting(posting: Mapping[str, Any]) -> dict[str, Any]:
    """Deterministically decide whether a posting may count in demand stats.

    Returns ``{"valid", "status", "reasons"}``. Only ``Verified active``
    postings are valid; inaccessible, expired and unverifiable postings are
    kept for display but excluded from demand and ranked below active ones.
    """
    reasons: list[str] = []
    declared = str(
        posting.get("validationStatus")
        or posting.get("validation_status")
        or "Verified active"
    ).strip()

    url = str(posting.get("originalUrl") or posting.get("url") or "").strip()
    if not url:
        reasons.append("Missing original URL.")
    elif not url.lower().startswith(("http://", "https://")):
        reasons.append("Original URL is not an http(s) address.")

    if not str(posting.get("title") or "").strip():
        reasons.append("Missing job title.")
    if not str(posting.get("company") or "").strip():
        reasons.append("Missing company.")

    lowered = declared.lower()
    if any(
        marker in lowered
        for marker in ("inaccessible", "robots", "fetch failed", "404", "410")
    ) or not url.lower().startswith(("http://", "https://")):
        status = "Inaccessible"
        reasons.append(f"Marked as {declared}." if declared else "Original URL is inaccessible.")
    elif any(marker in lowered for marker in ("expired", "closed", "filled", "not found")):
        status = "Expired"
        reasons.append(f"Marked as {declared}.")
    elif not (posting.get("requirements") or posting.get("skills")):
        status = "Unverifiable / Snippet only"
        reasons.append("No requirements could be extracted from the original posting.")
    elif "snippet" in lowered or "unverified" in lowered or "unverifiable" in lowered:
        status = "Unverifiable / Snippet only"
        reasons.append(f"Marked as {declared}.")
    else:
        status = "Verified active"

    return {
        "valid": status == "Verified active",
        "status": status,
        "reasons": reasons,
    }


# --------------------------------------------------------------------------- #
# Scoring and statistics
# --------------------------------------------------------------------------- #
def calculate_job_match(
    requirements: Iterable[Any],
    user_skills: Iterable[Any],
    courses: Iterable[Any] | None = None,
    study_year: str | None = None,
    *,
    experience_level: str | None = None,
    user_education: str | None = None,
    study_status: str | None = None,
    project_count: int = 0,
) -> match_service.MatchResult:
    """Weighted required/preferred coverage score (0–100), computed in Python."""
    return match_service.score_requirements(
        requirements,
        user_skills,
        courses,
        study_year,
        experience_level=experience_level,
        user_education=user_education,
        study_status=study_status,
        project_count=project_count,
    )


def rank_job_matches(
    jobs: Iterable[Mapping[str, Any]],
    *,
    score_key: str = "match_score",
    date_key: str = "date_found",
    title_key: str = "title",
    status_key: str = "validation_status",
) -> list[Mapping[str, Any]]:
    """Active postings first, then score, newest date, title (all descending)."""
    return sorted(
        jobs,
        key=lambda job: (
            job.get(status_key) == "Verified active",
            job.get(score_key) or 0,
            job.get(date_key) or "",
            job.get(title_key) or "",
        ),
        reverse=True,
    )


def analyze_skill_demand(
    requirements_by_posting: Iterable[Iterable[Any]],
) -> list[dict[str, Any]]:
    """Share of postings mentioning each skill, computed deterministically.

    Skills are normalised via ``canonical_skill`` and tagged ``required`` or
    ``preferred`` based on how postings classify them.
    """
    groups = [list(group) for group in requirements_by_posting]
    total_postings = len(groups)
    if total_postings == 0:
        return []

    display: dict[str, str] = {}
    # [listing_count, required_count, preferred_count]
    counts: dict[str, list[int]] = {}
    for requirements in groups:
        seen: dict[str, str] = {}
        for requirement in requirements:
            name = getattr(requirement, "skill_name", None) or (
                requirement.get("skill") or requirement.get("name")
                if isinstance(requirement, Mapping)
                else str(requirement)
            )
            req_type = getattr(requirement, "requirement_type", None) or (
                requirement.get("type") or requirement.get("requirement_type")
                if isinstance(requirement, Mapping)
                else "required"
            )
            norm_type = "preferred" if str(req_type).lower() == "preferred" else "required"
            canon = canonical_skill(str(name or ""))
            key = skill_key(canon)
            if not key:
                continue
            display.setdefault(key, canon)
            if key not in seen or norm_type == "required":
                seen[key] = norm_type
        for key, norm_type in seen.items():
            bucket = counts.setdefault(key, [0, 0, 0])
            bucket[0] += 1
            if norm_type == "required":
                bucket[1] += 1
            else:
                bucket[2] += 1

    if not counts:
        return []

    stats = [
        {
            "skill": display[key],
            "listingCount": listing_count,
            "demandPct": round((listing_count / total_postings) * 100),
            "requiredCount": required_count,
            "preferredCount": preferred_count,
            "requirementType": (
                "required" if required_count >= preferred_count else "preferred"
            ),
        }
        for key, (listing_count, required_count, preferred_count) in counts.items()
    ]
    stats.sort(key=lambda row: (-row["demandPct"], row["skill"]))
    return stats


def check_sample_size(
    valid_count: int, threshold: int = 30
) -> dict[str, Any]:
    """Return the low-sample warning and confidence for a run."""
    low = valid_count < threshold
    warning = (
        f"Low sample size: {valid_count} valid postings (threshold {threshold}). "
        "Treat percentages as a signal, not a market-wide statistic."
        if low
        else ""
    )
    return {
        "n": valid_count,
        "threshold": threshold,
        "isLow": low,
        "confidence": "Low" if low else "Medium",
        "warning": warning,
    }


# --------------------------------------------------------------------------- #
# Gaps and coverage
# --------------------------------------------------------------------------- #
def compute_gap_priority(
    demand_pct: float | None,
    requirement_type: str,
    current_level: str | None,
    target_level: str | None,
    *,
    is_prerequisite: bool = False,
) -> tuple[str, float, str]:
    """demand × required-weight × level-gap, computed in Python."""
    return match_service.compute_gap_priority(
        demand_pct,
        requirement_type,
        current_level,
        target_level,
        is_prerequisite=is_prerequisite,
    )


@dataclass
class _Course:
    id: str | None
    name: str
    year: str | None


def _coerce_course(item: Any) -> _Course:
    if isinstance(item, Mapping):
        return _Course(
            id=item.get("id") or item.get("courseId") or item.get("course_id"),
            name=str(item.get("courseName") or item.get("name") or ""),
            year=item.get("year") or item.get("courseYear"),
        )
    return _Course(
        id=getattr(item, "id", None),
        name=str(getattr(item, "name", getattr(item, "course_name", "")) or ""),
        year=getattr(item, "year", None),
    )


def classify_coverage(
    mapping: Mapping[str, Any], current_year: str | None
) -> coverage_service.Coverage:
    """Classify a skill mapping into one of four statuses.

    ``mapping`` accepts either ``{"skill": ..., "courses": [...]}`` or a single
    course row such as ``{"skill": ..., "courseName": ..., "year": ...}``.
    Statuses: ``Covered``, ``Scheduled for a later year``,
    ``Unclear``, ``Not found in the provided curriculum``.
    """
    skill = str(mapping.get("skill") or mapping.get("skillName") or mapping.get("name") or "")
    raw_courses = mapping.get("courses")
    if raw_courses is None:
        raw_courses = [mapping] if (mapping.get("courseName") or mapping.get("course_name")) else []
    courses = [_coerce_course(item) for item in raw_courses if _coerce_course(item).name]
    return coverage_service.classify_coverage(skill, courses, current_year)


# --------------------------------------------------------------------------- #
# Links and progress
# --------------------------------------------------------------------------- #
def check_link(url: str) -> dict[str, Any]:
    """Check that a learning link resolves. Never raises; records the result."""
    settings = get_settings()
    checked_at = datetime.now(timezone.utc).isoformat()
    try:
        response = httpx.get(
            url,
            timeout=settings.link_check_timeout,
            follow_redirects=True,
            headers={"User-Agent": "Plotos/0.1 (link check)"},
        )
        reachable = response.status_code < 400
        status_code = response.status_code
    except Exception:  # noqa: BLE001 - offline / DNS / timeout all mean "unreachable"
        reachable = False
        status_code = None
    return {
        "url": url,
        "reachable": reachable,
        "statusCode": status_code,
        "checkedAt": checked_at,
    }


def resolve_marking(marking: str | None) -> str | None:
    if marking is None:
        return None
    resolved = MARKING_TO_STATUS.get(marking.strip().lower())
    if resolved is None:
        raise ValueError(f"Unknown marking: {marking}")
    return resolved


def update_progress(
    tasks: Iterable[Mapping[str, Any]],
    *,
    task_id: str | None = None,
    marking: str | None = None,
    status: str | None = None,
    hours_per_week: float | None = None,
    target_date: str | None = None,
) -> dict[str, Any]:
    """Apply a marking/status to a task and recompute roadmap totals in Python.

    ``tasks`` are plain dicts with at least ``id``, ``status``, ``estHours`` and
    ``phase``. Returns the updated task list plus the recalculated totals.
    """
    resolved = resolve_marking(marking) if marking is not None else None
    if status is not None and status not in {
        "not_started",
        "in_progress",
        "completed_self_reported",
        "completed_evidence_linked",
    }:
        raise ValueError(f"Unknown status: {status}")

    items = [dict(task) for task in tasks]
    updated: dict[str, Any] | None = None
    for item in items:
        if task_id is not None and item.get("id") != task_id:
            continue
        if resolved is not None:
            item["status"] = resolved
        if status is not None:
            item["status"] = status
        updated = item
        if task_id is not None:
            break

    totals = recalculate(items, hours_per_week, target_date)
    return {"tasks": items, "task": updated, **totals}


__all__ = [
    "parse_cv",
    "parse_curriculum",
    "extract_job_requirements",
    "normalize_skills",
    "deduplicate_job_listings",
    "validate_job_posting",
    "calculate_job_match",
    "rank_job_matches",
    "analyze_skill_demand",
    "check_sample_size",
    "compute_gap_priority",
    "classify_coverage",
    "check_link",
    "update_progress",
    "resolve_marking",
]
