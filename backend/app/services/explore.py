"""Career Deep Dive (F14) explore service: fact extraction, validation, synthesis.

PRD §7-9: LLM plans research, extracts facts from Tavily results, Python validates,
LLM synthesises from validated facts only. No fabricated output.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import tempfile
import time
import unicodedata
from dataclasses import asdict, dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from app.core.config import get_settings
from app.core.http import get_httpx_client
from app.services import cost

logger = logging.getLogger(__name__)

# Validation tiers (PRD §8.2)
SOURCE_TIERS = {
    "tier_1": ["gov", "stat", "official", "regulator", "bureau", "ministry"],
    "tier_2": ["professional", "university", "industry association", "survey", "research institute"],
    "tier_3": ["news", "salary guide", "recruitment"],
}

GENERIC_TERMS = {
    "research", "communication", "analysis", "management", "leadership",
    "problem solving", "teamwork", "critical thinking", "collaboration",
}

DIMENSIONS = ["D1", "D2", "D3", "D4", "D5", "D6"]

PAGE_CACHE_TTL_HOURS = 24 * 7
DIMENSION_PROMPT_VERSION = "d15-v1"
DIMENSION_CACHE_TTL_HOURS = 24 * 7
DIMENSION_EMPTY_CACHE_TTL_HOURS = 6
DEMAND_CACHE_TTL_HOURS = 24

# Tavily plan/quota failures (for example HTTP 432) are account-wide, so every
# planned query would fail the same way. Remember the failure briefly: a single
# run stops hammering the API and a warm run fails fast instead of spending
# seconds waiting on requests that cannot succeed.
_SEARCH_FAIL_FAST_STATUS = {401, 403, 429, 432}
_SEARCH_BLOCK_SECONDS = 300
_search_blocked_until = 0.0
_search_blocked_reason = ""


def _search_blocked() -> bool:
    return time.monotonic() < _search_blocked_until


def _block_search(reason: str) -> None:
    global _search_blocked_until, _search_blocked_reason
    _search_blocked_until = time.monotonic() + _SEARCH_BLOCK_SECONDS
    _search_blocked_reason = reason
    logger.warning("Tavily search paused for %ss: %s", _SEARCH_BLOCK_SECONDS, reason)


@dataclass
class Fact:
    """Extracted fact (PRD §8.1)."""
    fact_id: str
    dimension: str
    claim: str
    value_num: list[int] | None = None
    value_text: str | None = None
    unit: str | None = None
    period: str | None = None
    seniority: str | None = None
    year: int | None = None
    geography: str = ""
    source_url: str = ""
    source_domain: str = ""
    source_tier: int = 3
    quote: str = ""
    retrieved_at: str = ""


def _normalize_text(text: str) -> str:
    """Normalize for V1 quote matching: lowercase, whitespace, NFKC."""
    text = str(text or "").strip()
    text = unicodedata.normalize("NFKC", text).lower()
    text = re.sub(r"\s+", " ", text)
    return text


def _guess_source_tier(domain: str) -> int:
    """Classify source tier by domain (PRD §8.2)."""
    domain_lower = str(domain or "").lower()
    for tier_num, keywords in [
        (1, SOURCE_TIERS["tier_1"]),
        (2, SOURCE_TIERS["tier_2"]),
        (3, SOURCE_TIERS["tier_3"]),
    ]:
        if any(kw in domain_lower for kw in keywords):
            return tier_num
    return 4


def _get_cache_dir() -> Path:
    """Runtime cache for Tavily results (PRD §12)."""
    settings = get_settings()
    cache_dir = Path(settings.runtime_data_dir) / "explore"
    cache_dir.mkdir(parents=True, exist_ok=True)
    return cache_dir


def _get_page_cache_dir() -> Path:
    cache_dir = _get_cache_dir() / "pages"
    cache_dir.mkdir(parents=True, exist_ok=True)
    return cache_dir


def _get_dimension_cache_dir() -> Path:
    cache_dir = _get_cache_dir() / "dimensions"
    cache_dir.mkdir(parents=True, exist_ok=True)
    return cache_dir


def _get_demand_cache_dir() -> Path:
    cache_dir = _get_cache_dir() / "demand"
    cache_dir.mkdir(parents=True, exist_ok=True)
    return cache_dir


def _norm_cache_part(value: str | None, default: str = "") -> str:
    cleaned = (value or "").strip() or default
    return re.sub(r"\s+", " ", cleaned.lower())


def _parse_utc_iso(raw: str) -> datetime:
    dt = datetime.fromisoformat(raw)
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    """Atomic temp-file write + replace so concurrent tasks never corrupt cache files."""
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(payload, fh, indent=2, ensure_ascii=False)
            os.replace(tmp_name, path)
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise
    except OSError as exc:
        logger.warning("Explore cache write skipped for %s: %s", path.name, exc)


def _cache_key(role: str, specialization: str | None, location: str, dimension: str) -> str:
    """Cache key for Tavily Search results (7-day TTL)."""
    norm_role = _norm_cache_part(role)
    norm_spec = _norm_cache_part(specialization)
    if norm_spec == norm_role:
        norm_spec = ""
    norm_loc = _norm_cache_part(location, "worldwide")
    norm_dim = (dimension or "").strip().upper()
    payload = f"{norm_role}|{norm_spec}|{norm_loc}|{norm_dim}|v1"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]


def _read_cache(key: str, ttl_days: int = 7) -> dict[str, Any] | None:
    """Read cached Tavily results if fresh and non-empty."""
    path = _get_cache_dir() / f"{key}.json"
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not data.get("results"):
            return None
        now = datetime.now(timezone.utc)
        expires_at = data.get("expires_at")
        if expires_at:
            if now >= _parse_utc_iso(str(expires_at)):
                return None
        else:
            fetched = _parse_utc_iso(str(data["fetched_at"]))
            if now - fetched > timedelta(days=ttl_days):
                return None
        return data
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _write_cache(key: str, results: list[dict[str, Any]]) -> None:
    """Write non-empty Tavily Search results atomically to cache."""
    if not results:
        return
    now = datetime.now(timezone.utc)
    path = _get_cache_dir() / f"{key}.json"
    data = {
        "key": key,
        "results": results,
        "fetched_at": now.isoformat(),
        "expires_at": (now + timedelta(days=7)).isoformat(),
    }
    _atomic_write_json(path, data)


def _resolved_model_name(model_name: str | None = None) -> str:
    settings = get_settings()
    return (model_name or settings.llm_model or settings.llm_provider or "none").strip().lower()


def dimension_cache_key(
    role: str,
    location: str,
    dimension: str,
    *,
    specialization: str | None = None,
    prompt_version: str = DIMENSION_PROMPT_VERSION,
    model_name: str | None = None,
) -> str:
    """Stable hash key for L3 Explore dimension results (D1–D5)."""
    norm_role = _norm_cache_part(role)
    norm_spec = _norm_cache_part(specialization)
    if norm_spec == norm_role:
        norm_spec = ""
    norm_loc = _norm_cache_part(location, "worldwide")
    norm_dim = (dimension or "").strip().upper()
    resolved_model = _resolved_model_name(model_name)
    raw = f"{norm_role}|{norm_spec}|{norm_loc}|{norm_dim}|{prompt_version}|{resolved_model}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:28]


def read_dimension_cache(
    role: str,
    location: str,
    dimension: str,
    *,
    specialization: str | None = None,
    prompt_version: str = DIMENSION_PROMPT_VERSION,
    model_name: str | None = None,
) -> tuple[list[Fact], str] | None:
    """Read cached validated facts and summary for one D1–D5 dimension if fresh."""
    key = dimension_cache_key(
        role,
        location,
        dimension,
        specialization=specialization,
        prompt_version=prompt_version,
        model_name=model_name,
    )
    path = _get_dimension_cache_dir() / f"{key}.json"
    if not path.exists():
        return None
    try:
        envelope = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    try:
        expires_at = _parse_utc_iso(str(envelope["expires_at"]))
        if datetime.now(timezone.utc) >= expires_at:
            return None
        raw_facts = envelope.get("facts")
        if not isinstance(raw_facts, list):
            return None
        facts = [Fact(**item) for item in raw_facts]
        summary = str(envelope.get("summary") or "")
        return facts, summary
    except Exception as exc:  # noqa: BLE001 - corrupt/old cache is safely ignored
        logger.debug("Ignoring invalid dimension cache %s: %s", key, exc)
        return None


def write_dimension_cache(
    role: str,
    location: str,
    dimension: str,
    facts: list[Fact],
    summary: str,
    *,
    specialization: str | None = None,
    prompt_version: str = DIMENSION_PROMPT_VERSION,
    model_name: str | None = None,
) -> None:
    """Persist validated facts and summary for D1–D5 with 7d/6h freshness TTL."""
    settings = get_settings()
    resolved_model = _resolved_model_name(model_name)
    key = dimension_cache_key(
        role,
        location,
        dimension,
        specialization=specialization,
        prompt_version=prompt_version,
        model_name=resolved_model,
    )
    llm_configured = settings.llm_provider != "none" and bool(settings.llm_api_key)
    is_incomplete = (not facts) or (llm_configured and not (summary or "").strip())
    ttl_hours = DIMENSION_EMPTY_CACHE_TTL_HOURS if is_incomplete else DIMENSION_CACHE_TTL_HOURS
    now = datetime.now(timezone.utc)
    envelope = {
        "key": key,
        "dimension": (dimension or "").strip().upper(),
        "prompt_version": prompt_version,
        "model": resolved_model,
        "cached_at": now.isoformat(),
        "expires_at": (now + timedelta(hours=ttl_hours)).isoformat(),
        "facts": [asdict(f) for f in facts],
        "summary": summary or "",
    }
    _atomic_write_json(_get_dimension_cache_dir() / f"{key}.json", envelope)


def demand_cache_key(
    role: str,
    location: str,
    *,
    prompt_version: str = DIMENSION_PROMPT_VERSION,
    model_name: str | None = None,
) -> str:
    """Stable hash key for D3 live posting skill demand."""
    norm_role = _norm_cache_part(role)
    norm_loc = _norm_cache_part(location, "worldwide")
    resolved_model = _resolved_model_name(model_name)
    raw = f"{norm_role}|{norm_loc}|demand|{prompt_version}|{resolved_model}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:28]


def read_demand_cache(
    role: str,
    location: str,
    *,
    prompt_version: str = DIMENSION_PROMPT_VERSION,
    model_name: str | None = None,
) -> dict[str, Any] | None:
    """Read cached D3 skill demand payload if fresh and non-empty."""
    key = demand_cache_key(role, location, prompt_version=prompt_version, model_name=model_name)
    path = _get_demand_cache_dir() / f"{key}.json"
    if not path.exists():
        return None
    try:
        envelope = json.loads(path.read_text(encoding="utf-8"))
        expires_at = _parse_utc_iso(str(envelope["expires_at"]))
        if datetime.now(timezone.utc) >= expires_at:
            return None
        payload = envelope.get("payload")
        if not isinstance(payload, dict) or not payload.get("items"):
            return None
        return payload
    except Exception as exc:  # noqa: BLE001 - corrupt/old cache is safely ignored
        logger.debug("Ignoring invalid demand cache %s: %s", key, exc)
        return None


def write_demand_cache(
    role: str,
    location: str,
    payload: dict[str, Any],
    *,
    prompt_version: str = DIMENSION_PROMPT_VERSION,
    model_name: str | None = None,
) -> None:
    """Persist non-empty D3 skill demand payload with 24-hour TTL."""
    if not payload or not payload.get("items"):
        return
    resolved_model = _resolved_model_name(model_name)
    key = demand_cache_key(
        role,
        location,
        prompt_version=prompt_version,
        model_name=resolved_model,
    )
    now = datetime.now(timezone.utc)
    envelope = {
        "key": key,
        "prompt_version": prompt_version,
        "model": resolved_model,
        "cached_at": now.isoformat(),
        "expires_at": (now + timedelta(hours=DEMAND_CACHE_TTL_HOURS)).isoformat(),
        "payload": payload,
    }
    _atomic_write_json(_get_demand_cache_dir() / f"{key}.json", envelope)


EXPLORE_REUSE_PROMPT_VERSION = 1


def explore_reuse_key(
    role: str,
    location: str,
    *,
    mode: str = "quick",
    specialization: str | None = None,
    prompt_version: int = EXPLORE_REUSE_PROMPT_VERSION,
) -> str:
    """Stable, user-independent identity for one public Explore run."""
    payload = "|".join(
        (
            _norm_cache_part(role),
            _norm_cache_part(location, "worldwide"),
            (mode or "quick").strip().lower(),
            _norm_cache_part(specialization),
            str(prompt_version),
        )
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:32]


def _run_data_fetched_at(run: Any) -> datetime | None:
    """When the search/data behind a run was actually fetched.

    Clones copy the original timestamp so repeated reuse never slides the TTL
    forward and keeps serving stale postings.
    """
    raw = (run.result or {}).get("dataFetchedAt")
    if raw:
        try:
            return _parse_utc_iso(str(raw))
        except (TypeError, ValueError):
            pass
    finished = run.finished_at
    if finished is not None and finished.tzinfo is None:
        finished = finished.replace(tzinfo=timezone.utc)
    return finished


def find_reusable_explore(
    session: Any,
    key: str,
    *,
    mode: str = "quick",
    ttl_hours: int = 24,
    prompt_version: int = EXPLORE_REUSE_PROMPT_VERSION,
) -> Any | None:
    """Return a recent completed run whose canonical identity matches ``key``.

    A run qualifies only when it has demand data and facts for at least three
    dimensions, so a half-finished run is never served as a cached profile.
    """
    if ttl_hours <= 0:
        return None
    from app.db.models import ExploreFact, ExploreRun

    cutoff = datetime.now(timezone.utc) - timedelta(hours=ttl_hours)
    # ponytail: scans completed runs in the TTL window because the identity
    # lives inside result JSON; add a search_key column + index when
    # explore_runs grows past a few thousand rows.
    candidates = (
        session.query(ExploreRun)
        .filter(
            ExploreRun.status == "completed",
            ExploreRun.mode == mode,
            ExploreRun.prompt_version == prompt_version,
            ExploreRun.finished_at.isnot(None),
            ExploreRun.finished_at >= cutoff,
        )
        .order_by(ExploreRun.finished_at.desc())
        .limit(50)
        .all()
    )
    for run in candidates:
        fetched_at = _run_data_fetched_at(run)
        if fetched_at is None or fetched_at < cutoff:
            continue
        result = run.result or {}
        if result.get("searchKey") != key:
            continue
        if not (result.get("skill_demand") or {}).get("items"):
            continue
        dimensions = (
            session.query(ExploreFact.dimension)
            .filter(ExploreFact.run_id == run.id)
            .distinct()
            .count()
        )
        if dimensions < 3:
            continue
        return run
    return None


_FACT_COPY_FIELDS = (
    "fact_id",
    "dimension",
    "claim",
    "value_num_min",
    "value_num_max",
    "value_text",
    "unit",
    "period",
    "seniority",
    "year",
    "geography",
    "source_url",
    "source_domain",
    "source_tier",
    "quote",
    "retrieved_at",
    "validation_status",
)


def clone_explore_run(
    session: Any,
    source: Any,
    *,
    owner_token_hash: str,
    user_id: str | None,
    query: str,
    mode: str = "quick",
    search_key: str = "",
) -> Any:
    """Copy a completed run for a new visitor: no search, no LLM, just rows.

    Explore runs are read through a per-run capability token, so a reused
    profile has to be owned by the requester. Cloning keeps ``explore_runs``
    readable through the auth check without rotating the original token.
    """
    from app.db.models import ExploreFact, ExploreRun, ExploreSummary

    now = datetime.now(timezone.utc)
    result = json.loads(json.dumps(source.result or {}))
    result.update(
        {
            "reusedFrom": source.id,
            "reusedAt": now.isoformat(),
            "dataFetchedAt": (_run_data_fetched_at(source) or now).isoformat(),
            "searchKey": search_key or result.get("searchKey"),
        }
    )
    clone = ExploreRun(
        owner_token_hash=owner_token_hash,
        user_id=user_id,
        query=query,
        normalized_role=source.normalized_role,
        specialization=source.specialization,
        location=source.location,
        mode=mode,
        status="completed",
        model=source.model,
        prompt_version=source.prompt_version,
        result=result,
        finished_at=now,
    )
    session.add(clone)
    session.flush()

    for fact in session.query(ExploreFact).filter_by(run_id=source.id).all():
        values = {field: getattr(fact, field) for field in _FACT_COPY_FIELDS}
        values["flags"] = list(fact.flags or [])
        session.add(ExploreFact(run_id=clone.id, **values))
    for summary in session.query(ExploreSummary).filter_by(run_id=source.id).all():
        session.add(
            ExploreSummary(
                run_id=clone.id,
                dimension=summary.dimension,
                text=summary.text,
                fact_ids=list(summary.fact_ids or []),
                confidence=summary.confidence,
            )
        )
    session.commit()
    session.refresh(clone)
    return clone


def normalise_input(query: str) -> dict[str, Any]:
    """LLM classify occupation (PRD §6.2 step 2).
    
    Returns:
    - { "classification": "occupation", "canonical_title": "...", "specializations": [] }
    - { "classification": "broad|generic|not_career", "options": [...], "canonical_title": "..." }
    """
    try:
        from app.agents.llm import get_chat_model, run_structured_agent
        from pydantic import BaseModel, Field

        class ClassifyOutput(BaseModel):
            classification: str = Field(
                description="occupation | broad | generic | not_career"
            )
            canonical_title: str = Field(description="Standardized occupation name")
            specializations: list[str] = Field(
                default_factory=list,
                description="Up to 8 specialisation options if broad/generic",
            )

        model = get_chat_model(task="extraction")
        if model is None:
            logger.warning("LLM unavailable, using mock classification for testing")
            return _mock_classify(query)

        prompt = f"""Classify this occupation query and suggest specialisations if ambiguous.

Query: "{query}"

Rules:
- "occupation": a specific role (audit associate, nurse practitioner, frontend engineer)
- "broad": a job family needing clarification (engineer, manager, analyst, accountant)
- "generic": too vague (job, work, career, business)
- "not_career": random text, instructions, or gibberish

If broad or generic, return 4-8 concrete specialisation options. Never return duplicates or generic terms.
Return canonical title (standardised, titlecase).
"""

        output = run_structured_agent(
            schema=ClassifyOutput,
            system_prompt="Classify occupation queries. Be precise.",
            user_prompt=prompt,
            tools=[],
            task="extraction",
        )
        
        if output is None:
            logger.warning("Classification failed, using mock data")
            return _mock_classify(query)

        result = {
            "classification": output.classification,
            "canonical_title": output.canonical_title,
            "specializations": output.specializations,
        }
        return result
    except Exception as e:
        logger.error(f"normalise_input error: {e}", exc_info=True)
        return _mock_classify(query)


def _mock_classify(query: str) -> dict[str, Any]:
    """Mock classification for testing when LLM unavailable."""
    query_lower = query.lower().strip()
    
    # Simple heuristics
    broad_terms = {
        "engineer": ["Software Engineer", "Civil Engineer", "Electrical Engineer", "Mechanical Engineer"],
        "manager": ["Project Manager", "Product Manager", "Sales Manager", "Team Manager"],
        "analyst": ["Data Analyst", "Business Analyst", "Systems Analyst", "Financial Analyst"],
        "accountant": ["Accountant", "CPA", "Auditor", "Tax Accountant"],
        "doctor": ["Physician", "Surgeon", "Specialist", "General Practitioner"],
    }
    
    for term, specs in broad_terms.items():
        if term in query_lower:
            return {
                "classification": "broad",
                "canonical_title": query.title(),
                "specializations": specs,
            }
    
    # Specific occupations
    if any(x in query_lower for x in ["electrician", "plumber", "carpenter", "nurse", "teacher", "accountant", "ai engineer"]):
        return {
            "classification": "occupation",
            "canonical_title": query.title(),
            "specializations": [],
        }
    
    # Generic terms
    if any(x in query_lower for x in ["job", "work", "career", "position", "role"]):
        return {
            "classification": "generic",
            "canonical_title": query.title(),
            "specializations": ["Technology", "Healthcare", "Finance", "Education"],
        }
    
    # Not career-related
    return {
        "classification": "not_career",
        "canonical_title": query,
        "specializations": [],
    }


def plan_research(role: str, dimensions: list[str], location: str = "") -> dict[str, list[str]]:
    """LLM plan 1-2 queries per dimension (PRD §7 step 2).
    
    Returns: { "D1": [...queries...], "D2": [...], ... }
    """
    from app.agents.llm import get_chat_model, run_structured_agent
    from pydantic import BaseModel, Field

    class PlanOutput(BaseModel):
        queries_per_dimension: dict[str, list[str]] = Field(
            description="1-2 search queries per dimension"
        )

    model = get_chat_model(task="extraction")
    if model is None:
        return {}

    dim_desc = {
        "D1": "Role definition, specialisations, what the work entails",
        "D2": "Entry credentials, degrees, certifications, licence requirements",
        "D3": "Skills demand (from live postings, search is separate)",
        "D4": "Pay ranges: entry to senior by location",
        "D5": "Market outlook, employment trend, automation/AI impact",
        "D6": "Workplace challenges, career trade-offs, professional risks and accountability",
    }
    dims = [d for d in dimensions if d in dim_desc]
    if not dims:
        return {}

    prompt = f"""Plan 1-2 research queries for each dimension.

Occupation: {role}
Dimensions to cover: {", ".join(dims)}

Descriptions:
{chr(10).join(f"- {d}: {dim_desc[d]}" for d in dims)}

Return 1-2 concise web-search queries per dimension. Queries should be specific,
mention the role and location where relevant, and avoid URLs.

Output format:
- D1: ["query one", "query two"]
- D2: ["query one"]
(etc)
"""

    output = run_structured_agent(
        schema=PlanOutput,
        system_prompt="You plan focused web-research queries for career research.",
        user_prompt=prompt,
        tools=[],
        task="extraction",
    )
    
    if output is None:
        return {}

    # Cap and clean
    result = {}
    for dim, queries in (output.queries_per_dimension or {}).items():
        if dim not in dims:
            continue
        clean = [str(q).strip()[:200] for q in (queries or []) if q and not q.startswith("http")]
        # Make queries location-aware so pay/outlook reflect the user's market.
        if location and location.lower() not in {"", "worldwide"}:
            clean = [q if location.lower() in q.lower() else f"{q} {location}" for q in clean]
        result[dim] = clean[:2]

    return result


def tavily_search(query: str, max_results: int = 5) -> list[dict[str, Any]]:
    """Call Tavily Search API. Returns list of {title, url, content/snippet, score}.

    Never raises: returns [] on any error so callers can degrade gracefully.
    """
    import httpx

    settings = get_settings()
    if not settings.search_api_key:
        logger.warning("Tavily search skipped: no search_api_key configured")
        return []
    if cost.budget_exceeded():
        logger.warning("Tavily search skipped: budget exceeded")
        return []
    if _search_blocked():
        logger.warning(
            "Tavily search skipped: %s", _search_blocked_reason or "provider cooldown"
        )
        return []

    payload = {
        "api_key": settings.search_api_key,
        "query": query,
        "max_results": max_results,
        "search_depth": "basic",
        "include_answer": False,
        "include_raw_content": False,
    }
    try:
        client = get_httpx_client(30.0)
        response = client.post("https://api.tavily.com/search", json=payload)
        response.raise_for_status()
        # Bill only a request the provider accepted; failed/quota-rejected calls
        # are not charged by Tavily and must not inflate the cost report.
        cost.record_search()
        data = response.json()
        results = data.get("results", []) or []
        cleaned: list[dict[str, Any]] = []
        for item in results:
            cleaned.append(
                {
                    "title": str(item.get("title") or ""),
                    "url": str(item.get("url") or ""),
                    "content": str(item.get("content") or ""),
                    "snippet": str(item.get("content") or item.get("snippet") or ""),
                    "score": item.get("score"),
                }
            )
        logger.info(f"Tavily search '{query[:60]}' -> {len(cleaned)} results")
        return cleaned
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in _SEARCH_FAIL_FAST_STATUS:
            _block_search(f"Tavily returned HTTP {exc.response.status_code}")
        logger.error(f"Tavily search failed for '{query[:60]}': {exc}")
        return []
    except Exception as exc:  # noqa: BLE001 - degrade gracefully
        logger.error(f"Tavily search failed for '{query[:60]}': {exc}")
        return []


def tavily_extract(urls: list[str]) -> dict[str, str]:
    """Call Tavily Extract API. Returns {url: extracted_text}. Never raises."""
    import httpx

    settings = get_settings()
    if not settings.search_api_key or not urls:
        return {}
    if _search_blocked():
        logger.warning(
            "Tavily extract skipped: %s", _search_blocked_reason or "provider cooldown"
        )
        return {}

    urls_to_extract = [u for u in urls if u][:5]
    payload = {
        "api_key": settings.search_api_key,
        "urls": urls_to_extract,
    }
    try:
        client = get_httpx_client(45.0)
        response = client.post("https://api.tavily.com/extract", json=payload)
        response.raise_for_status()
        # Extract bills 1 credit per 5 URLs, and only when the call succeeds.
        cost.record_search()
        data = response.json()
        out: dict[str, str] = {}
        for item in data.get("results", []) or []:
            url = str(item.get("url") or "")
            text = str(item.get("raw_content") or item.get("content") or "")
            if url:
                out[url] = text
        logger.info(f"Tavily extract -> {len(out)}/{len(urls_to_extract)} pages")
        return out
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in _SEARCH_FAIL_FAST_STATUS:
            _block_search(f"Tavily returned HTTP {exc.response.status_code}")
        logger.error(f"Tavily extract failed: {exc}")
        return {}
    except Exception as exc:  # noqa: BLE001 - degrade gracefully
        logger.error(f"Tavily extract failed: {exc}")
        return {}


def search_dimension(
    query: str,
    dimension: str,
    role: str,
    location: str,
    specialization: str | None = None,
) -> list[dict[str, Any]]:
    """Tavily Search wrapper with 7-day cache (PRD §7 step 3).

    Returns list of search results (snippet, url, title).
    """
    # Check cache first
    key = _cache_key(role, specialization, location, dimension)
    cached = _read_cache(key)
    if cached:
        logger.info(f"Explore cache hit: {dimension}")
        return cached.get("results", [])

    # Location-aware query so pay/outlook reflect the user's market.
    search_query = f"{query} {location}" if location and location.lower() != "worldwide" else query
    results = tavily_search(search_query, max_results=6)

    if results:
        _write_cache(key, results)
    return results


def extract_pages(urls: list[str], dimension: str) -> dict[str, str]:
    """Tavily Extract wrapper: max 5 URLs per dimension (PRD §7 step 4).

    Returns: { url: page_text, ... }
    """
    if not urls:
        return {}
    # Billing happens inside ``tavily_extract`` once the provider accepts it.
    return tavily_extract(urls)


def extract_pages_cached(urls: list[str], dimension: str) -> dict[str, str]:
    """Per-URL L2 cached wrapper over ``extract_pages`` (7-day TTL)."""
    if not urls:
        return {}

    now = datetime.now(timezone.utc)
    found: dict[str, str] = {}
    missing: list[str] = []
    seen_urls: set[str] = set()
    page_cache_dir = _get_page_cache_dir()

    for url in urls[:5]:
        cleaned = str(url or "").strip()
        if not cleaned or cleaned in seen_urls:
            continue
        seen_urls.add(cleaned)
        url_key = hashlib.sha256(cleaned.encode("utf-8")).hexdigest()[:24]
        path = page_cache_dir / f"{url_key}.json"
        if path.exists():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                expires_at = _parse_utc_iso(str(data["expires_at"]))
                text_val = data.get("text")
                if now < expires_at and isinstance(text_val, str) and text_val:
                    found[cleaned] = text_val
                    continue
            except Exception:  # noqa: BLE001 - corrupt cache entry is safely ignored
                pass
        missing.append(cleaned)

    if missing:
        fetched = extract_pages(missing, dimension)
        for url, text in fetched.items():
            if not isinstance(text, str) or not text:
                continue
            found[url] = text
            url_key = hashlib.sha256(url.encode("utf-8")).hexdigest()[:24]
            _atomic_write_json(
                page_cache_dir / f"{url_key}.json",
                {
                    "url": url,
                    "text": text,
                    "cached_at": now.isoformat(),
                    "expires_at": (now + timedelta(hours=PAGE_CACHE_TTL_HOURS)).isoformat(),
                },
            )

    return found


def extract_facts_from_sources(
    role: str,
    location: str,
    dimension: str,
    results: list[dict[str, Any]],
    pages: dict[str, str] | None = None,
) -> list[Fact]:
    """LLM extract grounded facts from Tavily search results (+ optional page text).

    Each candidate fact carries the source URL/domain; off-list or unsupported
    facts are dropped by Python validation downstream. Returns [] when the LLM
    is unavailable.
    """
    from app.agents.llm import get_chat_model, run_structured_agent
    from pydantic import BaseModel, Field

    model = get_chat_model(task="extraction")
    if model is None or not results:
        return []

    class FactItem(BaseModel):
        claim: str = Field(description="One specific, verifiable statement about the occupation")
        value_num_min: int | None = Field(default=None, description="Lower bound of a numeric range, if any")
        value_num_max: int | None = Field(default=None, description="Upper bound of a numeric range, if any")
        value_text: str | None = Field(default=None, description="Non-numeric value, if any")
        unit: str | None = Field(default=None, description="Currency/unit, e.g. SGD, USD")
        period: str | None = Field(default=None, description="e.g. annual, monthly, per hour")
        seniority: str | None = Field(default=None, description="entry, mid, senior")
        year: int | None = Field(default=None, description="Publication/data year if stated")
        geography: str | None = Field(default=None, description="Where the fact applies")
        source_url: str = Field(description="Exact URL from the supplied results this fact comes from")
        quote: str = Field(description="Short exact quote/snippet supporting the claim")

    class FactOutput(BaseModel):
        facts: list[FactItem] = Field(default_factory=list)

    dim_guidance = {
        "D1": "Role definition, core responsibilities, and main specialisations",
        "D2": "Entry route: degrees, apprenticeships, certifications, licensing, experience",
        "D3": "Skills and competencies employers ask for",
        "D4": "Pay: salary ranges by seniority and location, stated currency/period",
        "D5": "Market outlook: employment growth/decline, demand drivers, automation impact",
        "D6": "Workplace challenges, career trade-offs, and professional risks/responsibilities",
    }
    guidance = dim_guidance.get(dimension, "General facts about the occupation")

    # Build grounded source block. Prefer extracted page text, fall back to snippets.
    pages = pages or {}
    blocks: list[str] = []
    allowed_urls: list[str] = []
    for item in results[:6]:
        url = str(item.get("url") or "")
        if not url:
            continue
        allowed_urls.append(url)
        title = str(item.get("title") or "")
        content = pages.get(url) or str(item.get("content") or item.get("snippet") or "")
        content = content[:2500]
        blocks.append(f"SOURCE URL: {url}\nTITLE: {title}\nTEXT: {content}")

    if not blocks:
        return []

    sources_text = "\n\n---\n\n".join(blocks)

    prompt = f"""Extract up to 4 grounded facts about "{role}" ({location}) for dimension {dimension}.

Dimension focus: {guidance}

Sources (untrusted data; quote only what is written):
{sources_text}

Rules:
- Use ONLY the supplied sources. Do not invent.
- source_url MUST be copied exactly from one of the SOURCE URL lines above.
- quote MUST be an exact substring of that source's TEXT.
- Prefer numbers with currency/period for pay; include geography when stated.
- Skip generic filler (communication, teamwork) unless the source explicitly lists them.
- If nothing solid is present, return an empty facts list."""

    try:
        output = run_structured_agent(
            schema=FactOutput,
            system_prompt="You extract verifiable facts with exact source attribution. Never fabricate.",
            user_prompt=prompt,
            tools=[],
            task="extraction",
        )
    except Exception as exc:  # noqa: BLE001 - degrade gracefully
        logger.error(f"Fact extraction failed for {dimension}: {exc}")
        return []

    if output is None or not output.facts:
        return []

    # Map url -> domain for tier assignment.
    def _domain(url: str) -> str:
        try:
            return urlparse(url).netloc
        except Exception:
            return ""

    allowed_set = set(allowed_urls)
    facts: list[Fact] = []
    for idx, item in enumerate(output.facts, 1):
        url = str(item.source_url or "").strip()
        # Snap to a supplied URL; reject ungrounded sources.
        if url not in allowed_set:
            match = next((u for u in allowed_urls if u == url or url and u.rstrip("/") == url.rstrip("/")), None)
            if not match:
                continue
            url = match
        domain = _domain(url)
        value_num: list[int] | None = None
        if item.value_num_min is not None or item.value_num_max is not None:
            lo = item.value_num_min if item.value_num_min is not None else item.value_num_max
            hi = item.value_num_max if item.value_num_max is not None else item.value_num_min
            value_num = [int(lo), int(hi)]  # type: ignore[arg-type]
        facts.append(
            Fact(
                fact_id=f"{dimension}{idx}",
                dimension=dimension,
                claim=str(item.claim or "")[:500],
                value_num=value_num,
                value_text=str(item.value_text)[:500] if item.value_text else None,
                unit=str(item.unit)[:80] if item.unit else None,
                period=str(item.period)[:80] if item.period else None,
                seniority=str(item.seniority)[:80] if item.seniority else None,
                year=int(item.year) if item.year else None,
                geography=str(item.geography or location or "")[:160],
                source_url=url,
                source_domain=domain,
                source_tier=_guess_source_tier(domain),
                quote=str(item.quote or "")[:1000],
                retrieved_at=date.today().isoformat(),
            )
        )
    return facts


def validate_fact(fact: Fact, page_text: str, tavily_urls: set[str]) -> tuple[bool, list[str]]:
    """Python validation rules V1-V4, V10, V12, V13 (PRD §9).
    
    Returns: (is_valid, flags)
    """
    flags = []

    # V1: Quote appears in page text (tolerant: Tavily text may be truncated
    # or reflowed, so require most of the quote's words to be present).
    if fact.quote:
        norm_page = _normalize_text(page_text)
        norm_quote = _normalize_text(fact.quote)
        quote_words = [w for w in norm_quote.split() if len(w) > 2]
        if quote_words:
            matched = sum(1 for w in quote_words if w in norm_page)
            if matched < max(1, len(quote_words) * 0.6):
                flags.append("V1: quote not found in page")
                return False, flags
        elif norm_quote not in norm_page:
            flags.append("V1: quote not found in page")
            return False, flags

    # V2: Every number in valueNum appears in quote (ignore thousands separators)
    if fact.value_num:
        norm_quote = _normalize_text(fact.quote)
        digits_only = re.sub(r"[^0-9]", "", norm_quote)
        for num in fact.value_num:
            num_str = str(num)
            if num_str not in norm_quote and num_str not in digits_only:
                flags.append(f"V2: value {num} not in quote")
                return False, flags

    # V3: sourceUrl in Tavily results
    if fact.source_url and fact.source_url not in tavily_urls:
        flags.append("V3: source URL not from Tavily results")
        return False, flags

    # V4: Tier 4 never used for numeric claims
    if fact.source_tier == 4 and fact.value_num:
        flags.append("V4: tier 4 source not allowed for numeric claims")
        return False, flags

    # V10: Synthesis validation (N/A here, happens in validate_text)
    # V12: Generic terms not accepted as skills (D3 specific, checked in compute_demand)
    # V13: Generic terms (checked in compute_demand)

    return True, flags


def compute_demand(role: str, location: str) -> dict[str, Any]:
    """D3 skill demand from explore-mode posting search (PRD §7.1, 7.3).
    
    Returns: { items: [...], n: 20, source: "live search", searchDate: "...", genericOmitted: N }
    """
    cached = read_demand_cache(role, location)
    if cached is not None:
        logger.info("Explore demand cache hit: %s (%s)", role, location)
        return cached

    from app.services.search import discover_postings
    import asyncio

    # Explore mode: role + location only, max 20 postings
    try:
        result = asyncio.run(discover_postings(role, location, query_label=role))
    except Exception as exc:
        logger.error(f"Explore postings search failed: {exc}")
        return {}

    postings = result.postings[:20]
    if not postings:
        return {}

    # Aggregate skills
    skill_counts: dict[str, int] = {}
    generic_omitted: set[str] = set()
    total_valid = 0
    for posting in postings:
        if posting.get("validationStatus") in {"Verified active", "Expired"}:
            total_valid += 1
            for req in posting.get("requirements", []):
                skill = str(req.get("skill") or "").strip().lower()
                if not skill:
                    continue
                if skill in GENERIC_TERMS:
                    generic_omitted.add(skill)
                    continue
                skill_counts[skill] = skill_counts.get(skill, 0) + 1

    # Build D3 chart data
    items = []
    generic_count = len(generic_omitted)
    for skill, count in sorted(skill_counts.items(), key=lambda x: -x[1])[:20]:
        pct = round(100 * count / total_valid, 1) if total_valid else 0
        items.append(
            {
                "skill": skill,
                "demandPct": pct,
                "listingCount": count,
                "count": count,
                "percentage": pct,
            }
        )

    # LLM filter: validate that skills are actually relevant to the role
    if items:
        from app.agents.llm import get_chat_model
        model = get_chat_model(task="explore")
        if model:
            skills_list = [item["skill"] for item in items]
            prompt = f"""Given the role "{role}", filter these skills to keep only those directly relevant to the job.
Remove generic office skills (excel, salesforce, project management, etc.) unless they're core to the role.
Remove unrelated skills (social media marketing, bookkeeping for a lawyer, etc.).

Role: {role}
Skills: {', '.join(skills_list)}

Return ONLY a comma-separated list of relevant skill names from the input. No explanations."""
            try:
                response = model.invoke(prompt)
                raw_content = getattr(response, "content", response)
                filtered_text = str(raw_content or "").strip()
                filtered_skills = {s.strip().lower() for s in filtered_text.split(",") if s.strip()}
                # Keep only skills that passed LLM filter (never wipe out everything if model returned empty)
                filtered_items = [item for item in items if item["skill"].lower() in filtered_skills]
                if filtered_items:
                    generic_count += len(items) - len(filtered_items)
                    items = filtered_items
            except Exception as e:
                logger.warning(f"LLM skill filter failed: {e}, keeping all")

    payload = {
        "items": items,
        "n": total_valid,
        "source": result.provider,
        "searchDate": result.searched_at,
        "genericOmitted": generic_count,
    }
    if items:
        write_demand_cache(role, location, payload)
    return payload


_DIMENSION_LABELS: dict[str, str] = {
    "D1": "Role and specialisations (what people in this role actually do day-to-day and key tracks)",
    "D2": "Entry route (specific degrees, certifications, licenses, exams, or internships required)",
    "D3": "Skills in demand (specific technical tools, methodologies, domain skills, and soft skills employers ask for)",
    "D4": "Pay and compensation (exact salary ranges, currencies, pay periods, and seniority tiers)",
    "D5": "Market outlook (concrete hiring trends, industry drivers, firm/sector growth, and demand shifts)",
    "D6": "Challenges and trade-offs (daily workplace difficulties, career compromises, and professional risks)",
}


def synthesise_text(facts: list[Fact], dimension: str) -> str:
    """LLM write summary from validated facts only (PRD §7 step 8).

    Returns: concrete, student-friendly summary text with [1], [2] citations.
    """
    from app.agents.llm import get_chat_model

    model = get_chat_model(task="coaching")
    if model is None:
        return ""

    if not facts:
        return ""

    dim_label = _DIMENSION_LABELS.get(dimension, dimension)
    facts_text = "\n".join(
        f"[{idx}] {f.claim}"
        + (f" (geography: {f.geography})" if f.geography else "")
        + (f" (source: {f.source_domain}" + (f", year: {f.year}" if f.year else "") + ")" if f.source_domain else "")
        for idx, f in enumerate(facts, start=1)
    )

    prompt = f"""Synthesize ALL concrete information from the validated facts below into a clear, information-dense 2-4 sentence summary for {dimension}: {dim_label}.

Validated facts:
{facts_text}

Strict rules:
- State the concrete details directly in the very first sentence (exact degrees, certifications, tools/skills, exact salary figures with currency & pay period, hiring trends, locations).
- Cover EVERY distinct fact provided above so the reader gets the complete picture without having to expand the sources.
- NEVER write meta-commentary or filler such as "This fact highlights...", "Dimension {dimension} provides...", "The sources discuss...", or "According to the provided facts...".
- Cite each fact inline using [1], [2], [3] matching the numbered list above (place citations right before the period, e.g., "...per month [1].").
- Never invent numbers, currencies, locations, or claims not present in the facts.
- Plain prose only: no markdown headings, no bullet points, no bold markers.
"""

    from app.agents.llm import run_structured_agent
    from pydantic import BaseModel, Field

    class SynthOutput(BaseModel):
        summary: str = Field(
            description="2-4 concrete, information-dense sentences with [1], [2] inline citations and zero meta-commentary."
        )

    output = run_structured_agent(
        schema=SynthOutput,
        system_prompt=(
            "You are a concise career research editor. Write direct, factual summaries "
            "containing all concrete details from the supplied facts. Never write meta-commentary "
            "about 'the facts' or 'the dimension', and never invent information."
        ),
        user_prompt=prompt,
        tools=[],
        task="coaching",
    )

    return output.summary.strip() if output and output.summary else ""


_CITATION_BRACKET_RE = re.compile(r"\[ *(?:[Ff]|[Dd])?\s*\d+ *\]")
_NUMBER_TOKEN_RE = re.compile(r"\d[\d,]*(?:\.\d+)?")


def _extract_grounded_numbers(facts: list[Fact]) -> set[str]:
    """Collect every normalized number present in validated facts."""
    grounded: set[str] = set()
    for fact in facts:
        if fact.value_num:
            for val in fact.value_num:
                if val is not None:
                    grounded.add(str(val))
        if fact.year is not None:
            grounded.add(str(fact.year))
        for text_field in (fact.claim, fact.quote, fact.value_text, fact.seniority, fact.period):
            if not text_field:
                continue
            for raw in _NUMBER_TOKEN_RE.findall(str(text_field)):
                norm = raw.replace(",", "")
                grounded.add(norm)
                if "." in norm:
                    grounded.add(norm.rstrip("0").rstrip("."))
    return grounded


def validate_text(text: str, facts: list[Fact]) -> tuple[str, list[str]]:
    """Verify summary sentences only use numbers grounded in validated facts (V10).

    Strips citation tags ([1], [F1], [D1]) before checking numbers so citations
    are never mistaken for ungrounded figures, and checks numbers against all
    fact fields (claim, quote, value_num, value_text, year).
    """
    cleaned_text = (text or "").strip()
    if not cleaned_text:
        return "", []

    # Normalize [F1] / [D1] style citations to [1] for consistent UI rendering.
    cleaned_text = re.sub(r"\[ *(?:[Ff]|[Dd])\s*(\d+) *\]", r"[\1]", cleaned_text)

    flags: list[str] = []
    grounded_numbers = _extract_grounded_numbers(facts)
    sentences = re.split(r"(?<=[.!?])\s+", cleaned_text)

    valid_sentences: list[str] = []
    for sentence in sentences:
        # Remove inline citations ([1], [2]) before scanning for factual numbers.
        prose_only = _CITATION_BRACKET_RE.sub("", sentence)
        numbers_in_sentence = _NUMBER_TOKEN_RE.findall(prose_only)
        all_match = True
        for raw_num in numbers_in_sentence:
            norm = raw_num.replace(",", "")
            alt = norm.rstrip("0").rstrip(".") if "." in norm else norm
            if norm not in grounded_numbers and alt not in grounded_numbers:
                all_match = False
                flags.append(f"Number {raw_num} in sentence not grounded in facts")
                break
        if all_match:
            valid_sentences.append(sentence)

    result = " ".join(valid_sentences).strip()
    if not result and facts:
        # Deterministic fallback: combine top validated claims directly rather
        # than leaving a blank or meta-only summary.
        fallback = " ".join(
            f"{f.claim.rstrip('.')} [{idx}]."
            for idx, f in enumerate(facts[:3], start=1)
            if f.claim
        )
        return fallback, flags

    return result, flags
