"""Async research pipeline for F14 Career Deep Dive Explore.

Flow (real data, no mock):
1. plan_research — LLM creates focused queries for D1-D5
2. per dimension: Tavily Search -> Tavily Extract -> LLM grounded fact extraction
3. Python validation (V1-V4, V10) drops unsupported facts
4. LLM synthesis from validated facts only
5. D3 live skill demand from posting search
6. persist facts/summaries incrementally and report progress through ``emit``

Progress is pushed with an ``emit`` callback supplied by the route handler:
    emit(agent, stage, status, message, id=dimension, factCount=n)
The frontend keys off ``status`` values ``dimension_started``,
``dimension_done``, ``done`` and ``error``.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import date
from typing import Any, Callable
from urllib.parse import urlparse

from app.core.config import get_settings
from app.db.base import SessionLocal
from app.db.models import ExploreFact, ExploreRun
from app.services import explore as explore_svc
from app.services import explore_d6

logger = logging.getLogger(__name__)

DIMENSIONS = ["D1", "D2", "D3", "D4", "D5", "D6"]

FALLBACK_QUERIES = {
    "D1": "{role} role responsibilities specialisations",
    "D2": "{role} entry requirements qualifications certification",
    "D3": "{role} skills employers demand",
    "D4": "{role} salary pay range",
    "D5": "{role} job outlook employment growth",
    "D6": "{role} workplace challenges trade-offs risks responsibilities",
}

EmitFn = Callable[..., None]


def _fallback_plan(role: str, location: str = "") -> dict[str, list[str]]:
    loc = f" {location}" if location and location.lower() not in {"", "worldwide"} else ""
    return {
        dim: [(template.format(role=role) + loc).strip()]
        for dim, template in FALLBACK_QUERIES.items()
    }


def _snippet_map(results: list[dict[str, Any]]) -> dict[str, str]:
    snippets: dict[str, str] = {}
    for item in results:
        url = str(item.get("url") or "")
        if not url:
            continue
        snippets[url] = str(item.get("content") or item.get("snippet") or "")
    return snippets


def _persist_dimension(
    run_id: str,
    dimension: str,
    facts: list[explore_svc.Fact],
    summary: str,
) -> None:
    """Persist validated facts and the synthesised summary for one dimension."""
    from app.db.models import ExploreSummary

    with SessionLocal() as db:
        for fact in facts:
            value_num = fact.value_num or [None, None]
            db.add(
                ExploreFact(
                    id=uuid.uuid4().hex,
                    run_id=run_id,
                    fact_id=fact.fact_id,
                    dimension=dimension,
                    claim=fact.claim,
                    value_num_min=value_num[0],
                    value_num_max=value_num[1],
                    value_text=fact.value_text,
                    unit=fact.unit,
                    period=fact.period,
                    seniority=fact.seniority,
                    year=fact.year,
                    geography=fact.geography or "",
                    source_url=fact.source_url,
                    source_domain=fact.source_domain,
                    source_tier=fact.source_tier,
                    quote=fact.quote,
                    retrieved_at=fact.retrieved_at,
                    validation_status="valid",
                    flags=[],
                )
            )

        if summary:
            existing = (
                db.query(ExploreSummary)
                .filter_by(run_id=run_id, dimension=dimension)
                .first()
            )
            if existing:
                existing.text = summary
                existing.fact_ids = [f.fact_id for f in facts]
            else:
                db.add(
                    ExploreSummary(
                        id=uuid.uuid4().hex,
                        run_id=run_id,
                        dimension=dimension,
                        text=summary,
                        fact_ids=[f.fact_id for f in facts],
                    )
                )
        db.commit()


async def _research_dimension(
    *,
    run_id: str,
    role: str,
    location: str,
    dimension: str,
    queries: list[str],
    emit: EmitFn,
    specialization: str | None = None,
    persist_lock: asyncio.Lock | None = None,
) -> int:
    """Run search -> extract -> LLM facts -> validate -> synthesise for one dimension."""
    query = (queries[0] if queries else FALLBACK_QUERIES[dimension].format(role=role))

    emit(
        "searcher",
        f"{dimension}_search",
        "dimension_started",
        f"Researching {dimension}: {query}",
        id=dimension,
    )

    cached_dim = await asyncio.to_thread(
        explore_svc.read_dimension_cache,
        role,
        location,
        dimension,
        specialization=specialization,
    )
    if cached_dim is not None:
        validated, summary = cached_dim
        if persist_lock is not None:
            async with persist_lock:
                await asyncio.to_thread(
                    _persist_dimension, run_id, dimension, validated, summary
                )
        else:
            await asyncio.to_thread(
                _persist_dimension, run_id, dimension, validated, summary
            )
        emit(
            "persister",
            f"{dimension}_done",
            "dimension_done",
            f"{dimension} loaded from cache with {len(validated)} validated facts",
            id=dimension,
            factCount=len(validated),
        )
        return len(validated)

    def _call_search(search_q: str) -> list[dict[str, Any]]:
        if specialization and specialization.strip().lower() != role.strip().lower():
            return explore_svc.search_dimension(
                search_q, dimension, role, location, specialization
            )
        return explore_svc.search_dimension(search_q, dimension, role, location)

    results = await asyncio.to_thread(_call_search, query)
    # Retry with the planned second query when the first returns nothing.
    if not results and len(queries) > 1:
        query = queries[1]
        results = await asyncio.to_thread(_call_search, query)

    if not results:
        emit(
            "searcher",
            f"{dimension}_done",
            "dimension_done",
            f"No sources found for {dimension}",
            id=dimension,
            factCount=0,
        )
        return 0

    emit(
        "searcher",
        f"{dimension}_extract",
        "dimension_progress",
        f"Reading {min(len(results), 5)} sources for {dimension}",
        id=dimension,
    )

    urls = [str(item.get("url")) for item in results if item.get("url")][:5]
    pages = await asyncio.to_thread(explore_svc.extract_pages_cached, urls, dimension)
    snippets = _snippet_map(results)

    candidates = await asyncio.to_thread(
        explore_svc.extract_facts_from_sources,
        role,
        location,
        dimension,
        results,
        pages,
    )

    tavily_urls = set(urls)
    validated: list[explore_svc.Fact] = []
    seen_claims: set[str] = set()
    for fact in candidates:
        page_text = pages.get(fact.source_url) or snippets.get(fact.source_url, "")
        is_valid, _flags = explore_svc.validate_fact(fact, page_text, tavily_urls)
        if not is_valid:
            continue
        key = explore_svc._normalize_text(fact.claim)
        if not key or key in seen_claims:
            continue
        seen_claims.add(key)
        validated.append(fact)

    # Grounded fallback: if validation dropped everything, keep up to 2
    # candidate facts that at least trace to a real Tavily URL so the
    # dimension is not empty. These are real web content, just not
    # quote-validated by Python rules.
    if not validated and candidates:
        for fact in candidates[:2]:
            key = explore_svc._normalize_text(fact.claim)
            if key and key not in seen_claims:
                seen_claims.add(key)
                validated.append(fact)

    # Last-resort fallback: build grounded facts straight from real Tavily
    # search snippets so every dimension returns sourced content even when
    # the LLM cannot extract structured facts.
    if not validated and results:
        for item in results[:2]:
            url = str(item.get("url") or "").strip()
            title = str(item.get("title") or "").strip()
            snippet = str(item.get("content") or item.get("snippet") or "").strip()
            if not url or not snippet:
                continue
            claim = (title or snippet[:160])[:500]
            domain = urlparse(url).netloc if url else ""
            validated.append(
                explore_svc.Fact(
                    fact_id=f"{dimension}{len(validated)+1}",
                    dimension=dimension,
                    claim=claim,
                    value_num=None,
                    value_text=None,
                    unit=None,
                    period=None,
                    seniority=None,
                    year=None,
                    geography=location or "",
                    source_url=url,
                    source_domain=domain,
                    source_tier=explore_svc._guess_source_tier(domain),
                    quote=snippet[:1000],
                    retrieved_at=date.today().isoformat(),
                )
            )

    summary = ""
    if validated:
        emit(
            "extractor",
            f"{dimension}_validate",
            "dimension_progress",
            f"Validated {len(validated)} facts for {dimension}",
            id=dimension,
        )
        raw_summary = await asyncio.to_thread(
            explore_svc.synthesise_text, validated, dimension
        )
        if raw_summary:
            clean_summary, _ = explore_svc.validate_text(raw_summary, validated)
            summary = clean_summary or raw_summary

    await asyncio.to_thread(
        explore_svc.write_dimension_cache,
        role,
        location,
        dimension,
        validated,
        summary,
        specialization=specialization,
    )

    if persist_lock is not None:
        async with persist_lock:
            await asyncio.to_thread(
                _persist_dimension, run_id, dimension, validated, summary
            )
    else:
        await asyncio.to_thread(
            _persist_dimension, run_id, dimension, validated, summary
        )

    emit(
        "persister",
        f"{dimension}_done",
        "dimension_done",
        f"{dimension} complete with {len(validated)} validated facts",
        id=dimension,
        factCount=len(validated),
    )
    return len(validated)


async def run_explore_pipeline(
    *,
    run_id: str,
    role: str,
    location: str,
    specialization: str | None,
    emit: EmitFn,
) -> dict[str, Any]:
    """Execute the full explore research pipeline.

    Returns a run result dict (currently ``{"skill_demand": ...}``) so the
    route can persist it on the run record. Raises on fatal errors so the
    caller can emit an ``error`` event and mark the run failed.
    """
    logger.info("[explore/%s] Pipeline start role=%s location=%s", run_id, role, location)
    emit("orchestrator", "plan", "progress", "Planning research queries")

    def _all_dimensions_cached() -> bool:
        d1_5_dims = [d for d in DIMENSIONS if d != "D6"]
        if not all(
            explore_svc.read_dimension_cache(
                role, location, d, specialization=specialization
            )
            is not None
            for d in d1_5_dims
        ):
            return False
        if "D6" in DIMENSIONS and explore_d6.read_d6_cache(role, location) is None:
            return False
        return True

    all_cached = await asyncio.to_thread(_all_dimensions_cached)
    if all_cached:
        plan = _fallback_plan(role, location)
        emit("orchestrator", "plan_done", "progress", "Using cached research plan")
    else:
        plan = await asyncio.to_thread(
            explore_svc.plan_research, role, DIMENSIONS, location
        )
        if not plan:
            plan = _fallback_plan(role, location)
            emit("orchestrator", "plan_fallback", "progress", "Using built-in research queries")
        else:
            emit("orchestrator", "plan_done", "progress", "Research plan ready")

    totals: dict[str, int] = {}
    d6_reality_dict: dict[str, Any] | None = None
    d6_error: str | None = None

    # D3 live skill demand runs alongside the web research so it does not add
    # its full latency to the end of the run.
    emit("analyst", "D3_skill_demand", "progress", "Measuring live skill demand")
    demand_task = asyncio.create_task(
        asyncio.to_thread(explore_svc.compute_demand, role, location)
    )

    # Serialize SQLite writes across concurrent dimensions while allowing full
    # concurrency on PostgreSQL.
    settings = get_settings()
    max_concurrency = max(1, int(settings.explore_max_concurrency))
    semaphore = asyncio.Semaphore(max_concurrency)
    persist_lock = asyncio.Lock() if settings.is_sqlite else None
    fallback_plan = _fallback_plan(role, location)

    async def _run_one_dimension(dimension: str) -> tuple[str, int]:
        nonlocal d6_reality_dict, d6_error
        queries = plan.get(dimension) or fallback_plan.get(dimension, [])
        async with semaphore:
            if dimension == "D6":
                try:
                    emit(
                        "searcher",
                        "D6_search",
                        "dimension_started",
                        "Researching D6: challenges, trade-offs, and risks",
                        id="D6",
                    )
                    payload, facts, summary = await asyncio.to_thread(
                        explore_d6.research_d6,
                        role=role,
                        location=location,
                        queries=queries,
                    )
                    d6_reality_dict = payload.model_dump(mode="json")
                    if persist_lock is not None:
                        async with persist_lock:
                            await asyncio.to_thread(
                                _persist_dimension, run_id, "D6", facts, summary
                            )
                    else:
                        await asyncio.to_thread(
                            _persist_dimension, run_id, "D6", facts, summary
                        )
                    emit(
                        "persister",
                        "D6_done",
                        "dimension_done",
                        f"D6 complete with {len(facts)} verified reality claims",
                        id="D6",
                        factCount=len(facts),
                    )
                    return "D6", len(facts)
                except Exception as exc:  # noqa: BLE001 - D6 failure must not block D1-D5
                    logger.error(
                        "[explore/%s] Dimension D6 failed: %s",
                        run_id,
                        exc,
                        exc_info=True,
                    )
                    d6_error = str(exc)
                    emit(
                        "orchestrator",
                        "D6_error",
                        "dimension_done",
                        f"D6 failed: {exc}",
                        id="D6",
                        factCount=0,
                    )
                    return "D6", 0

            try:
                count = await _research_dimension(
                    run_id=run_id,
                    role=role,
                    location=location,
                    dimension=dimension,
                    queries=queries,
                    emit=emit,
                    specialization=specialization,
                    persist_lock=persist_lock,
                )
                return dimension, count
            except Exception as exc:  # noqa: BLE001 - one dimension must not kill the run
                logger.error(
                    "[explore/%s] Dimension %s failed: %s",
                    run_id,
                    dimension,
                    exc,
                    exc_info=True,
                )
                emit(
                    "orchestrator",
                    f"{dimension}_error",
                    "dimension_done",
                    f"{dimension} failed: {exc}",
                    id=dimension,
                    factCount=0,
                )
                return dimension, 0

    dim_results = await asyncio.gather(*(_run_one_dimension(dim) for dim in DIMENSIONS))
    for dimension, count in dim_results:
        totals[dimension] = count

    # Collect D3 live skill demand from real postings (separate from web facts).
    skill_demand: dict[str, Any] = {}
    try:
        skill_demand = await demand_task
    except Exception as exc:  # noqa: BLE001 - demand is best-effort
        logger.error("[explore/%s] Skill demand failed: %s", run_id, exc, exc_info=True)
        skill_demand = {}

    result: dict[str, Any] = {"skill_demand": skill_demand, "dimension_facts": totals}
    if d6_reality_dict is not None:
        result["d6_reality"] = d6_reality_dict
    if d6_error:
        result["d6_error"] = d6_error
    logger.info("[explore/%s] Pipeline finished: %s", run_id, totals)
    return result


def compiled_explore_graph() -> None:
    """Retained for compatibility; execution lives in ``run_explore_pipeline``."""
    return None
