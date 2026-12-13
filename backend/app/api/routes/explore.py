"""Career Deep Dive (F14) explore endpoints."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any, Union

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.auth import create_access_token, resolve_user_id
from app.core.events import registry
from app.core.config import get_settings
from app.core.rate_limit import enforce_rate_limit
from app.db.base import get_db, SessionLocal
from app.db.models import ExploreRun, ExploreFact, ExploreSummary, utcnow
from app.services import explore as explore_svc
from app.services.explore_d6 import D6RealityPayload
from app.services.query_normalize import canonicalize_search

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/explore", tags=["explore"])
_EXPLORE_TASKS: set[asyncio.Task[None]] = set()


class ExploreCreateBody(BaseModel):
    """Validated body for POST /explore (OPT-009)."""

    query: str = ""
    location: str = ""
    specialization: str | None = None
    mode: str = "quick"


async def _run_explore_graph(explore_id: str) -> None:
    """Run the real explore pipeline: emit SSE progress and persist results."""
    from app.agents.explore_graph import run_explore_pipeline

    channel = registry.get(explore_id)
    if channel is None:
        logger.error(f"[explore/{explore_id}] Channel not found; cannot start run")
        return

    seq = 0

    def emit(
        agent: str,
        stage: str,
        status: str,
        message: str = "",
        id: str | None = None,
        factCount: int | None = None,
    ) -> None:
        """Publish one SSE progress event."""
        nonlocal seq
        seq += 1
        event: dict[str, Any] = {
            "seq": seq,
            "exploreId": explore_id,
            "agent": agent,
            "stage": stage,
            "status": status,
            "message": message,
            "at": datetime.now(timezone.utc).isoformat(),
        }
        if id is not None:
            event["id"] = id
        if factCount is not None:
            event["factCount"] = factCount
        channel.publish(event)
        logger.info(f"[explore/{explore_id}] event #{seq} {status} {stage} {message}")

    try:
        with SessionLocal() as db:
            run = db.query(ExploreRun).filter_by(id=explore_id).first()
            if not run:
                logger.error(f"[explore/{explore_id}] Run not found in DB")
                return
            role = run.normalized_role
            location = run.location
            specialization = run.specialization
            run.status = "running"
            db.commit()

        result = await run_explore_pipeline(
            run_id=explore_id,
            role=role,
            location=location,
            specialization=specialization,
            emit=emit,
        )

        with SessionLocal() as db:
            run = db.query(ExploreRun).filter_by(id=explore_id).first()
            if run:
                merged = dict(result)
                # Keep the canonical identity written at insert time so the run
                # stays discoverable for reuse.
                for preserved in ("searchKey", "searchCanonical"):
                    value = (run.result or {}).get(preserved)
                    if value is not None:
                        merged[preserved] = value
                merged.setdefault("dataFetchedAt", utcnow().isoformat())
                run.status = "completed"
                run.result = merged
                run.finished_at = utcnow()
                db.commit()

        emit("orchestrator", "complete", "done", "Career profile ready")

    except Exception as exc:
        logger.error(f"[explore/{explore_id}] Pipeline error: {exc}", exc_info=True)
        # Surface the failure to the client instead of swallowing it.
        try:
            emit("orchestrator", "error", "error", str(exc))
        except Exception:
            logger.error(f"[explore/{explore_id}] Failed to emit error event")

        try:
            with SessionLocal() as db:
                run = db.query(ExploreRun).filter_by(id=explore_id).first()
                if run:
                    run.status = "failed"
                    run.error = str(exc)
                    run.finished_at = utcnow()
                    db.commit()
        except Exception as db_exc:
            logger.error(f"[explore/{explore_id}] Failed to persist error: {db_exc}")

    finally:
        # Close now so live streams finish cleanly, then drop after a brief
        # replay window so finished Explore channels do not accumulate in RAM.
        if not channel.closed:
            channel.close()
        cleanup_task = asyncio.create_task(_drop_channel_later(explore_id))
        _EXPLORE_TASKS.add(cleanup_task)
        cleanup_task.add_done_callback(_EXPLORE_TASKS.discard)


async def _drop_channel_later(explore_id: str, delay_seconds: float = 120.0) -> None:
    await asyncio.sleep(delay_seconds)
    registry.drop(explore_id)


class ExploreStartSchema(BaseModel):
    """Response for POST /explore (202)."""

    exploreId: str
    runToken: str
    reused: bool = False


class ExploreClarificationSchema(BaseModel):
    """Response for POST /explore (needs clarification, 200)."""
    status: str = "needs_clarification"
    options: list[dict[str, str]]


class FactSchema(BaseModel):
    """Validated fact from explore run."""
    factId: str
    claim: str
    valueNum: list[int] | None = None
    valueText: str | None = None
    unit: str | None = None
    period: str | None = None
    seniority: str | None = None
    year: int | None = None
    geography: str
    sourceUrl: str
    sourceDomain: str
    sourceTier: int
    quote: str
    retrievedAt: str
    validationStatus: str = "valid"


class DimensionSchema(BaseModel):
    """One dimension result."""
    id: str
    status: str  # ok | partial | not_found | error | queued
    summary: str | None = None
    facts: list[FactSchema] = []
    range: list[dict[str, Any]] | None = None
    skillDemand: dict[str, Any] | None = None
    d6Reality: dict[str, Any] | None = None


class ExploreProfileSchema(BaseModel):
    """Response for GET /explore/{id} (200)."""
    exploreId: str
    status: str
    role: str
    location: str
    mode: str
    coverage: dict[str, Any]
    dimensions: list[DimensionSchema] = []
    computed: dict[str, Any] | None = None
    warnings: list[str] = []


@router.post("", response_model=Union[ExploreStartSchema, ExploreClarificationSchema])
async def create_explore(
    request: Request,
    response: Response,
    session: Session = Depends(get_db),
) -> Union[ExploreStartSchema, ExploreClarificationSchema]:
    """
    Start a career deep dive explore run.

    POST /api/explore
    Body: { query, location, specialization?, mode: "quick" }

    Returns:
    - 200 { status: "needs_clarification", options: [...] } if input needs clarification
    - 202 { exploreId, runToken } to start the run
    - 422 if input is not career-related
    """
    try:
        enforce_rate_limit(
            request,
            bucket="explore",
            limit_per_minute=get_settings().public_rate_limit_per_minute,
        )
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid JSON body")

        try:
            payload = ExploreCreateBody.model_validate(body)
        except Exception:
            raise HTTPException(status_code=422, detail="query and location must be strings")

        query = (payload.query or "").strip()
        location = (payload.location or "").strip()
        specialization = (payload.specialization or "").strip() or None
        mode = payload.mode or "quick"

        if not query or not location:
            raise HTTPException(status_code=422, detail="query and location are required")

        if mode != "quick":
            raise HTTPException(status_code=422, detail="Only 'quick' mode is supported")

        # Optionally attach the authenticated user if a valid Bearer token was sent.
        authorization = request.headers.get("Authorization", "")
        scheme, _, bearer_token = authorization.partition(" ")
        user_id = (
            resolve_user_id(bearer_token.strip())
            if scheme.lower() == "bearer" and bearer_token.strip()
            else None
        )

        # Compare canonical search intent before spending an LLM classification
        # call: an identical role/location can reuse a recent completed run
        # instead of re-running search, extraction and synthesis.
        canonical = await asyncio.to_thread(canonicalize_search, query, location)
        reuse_key = explore_svc.explore_reuse_key(
            canonical.role,
            canonical.location,
            mode=mode,
            specialization=specialization,
        )
        reusable = explore_svc.find_reusable_explore(
            session,
            reuse_key,
            mode=mode,
            ttl_hours=int(get_settings().explore_reuse_ttl_hours or 0),
        )
        if reusable is not None:
            token, token_hash = create_access_token()
            clone = explore_svc.clone_explore_run(
                session,
                reusable,
                owner_token_hash=token_hash,
                user_id=user_id,
                query=query,
                mode=mode,
                search_key=reuse_key,
            )
            logger.info(
                "Explore reuse hit: %s -> %s (key=%s)",
                reusable.id,
                clone.id,
                reuse_key[:8],
            )
            response.status_code = 202
            return ExploreStartSchema(exploreId=clone.id, runToken=token, reused=True)

        # Classify input via LLM (off the event loop), unless the user already
        # picked a specialisation on the clarification screen.
        if specialization:
            classification = "occupation"
            canonical_title = specialization
            specializations = []
        else:
            classification_result = await asyncio.to_thread(
                explore_svc.normalise_input, query
            )

            if classification_result.get("error"):
                raise HTTPException(status_code=500, detail="Classification failed")

            classification = classification_result.get("classification", "").lower()
            canonical_title = classification_result.get("canonical_title", query)
            specializations = classification_result.get("specializations", [])

            # Handle needs_clarification (200, not 202)
            if classification in {"broad", "generic"}:
                response.status_code = 200
                return ExploreClarificationSchema(
                    status="needs_clarification",
                    options=[
                        {"label": spec, "specialization": spec}
                        for spec in specializations[:8]
                    ],
                )

        # Reject non-career input (422)
        if classification not in {"occupation"}:
            raise HTTPException(status_code=422, detail="Input is not career-related")

        # Create explore run
        token, token_hash = create_access_token()

        explore_run = ExploreRun(
            owner_token_hash=token_hash,
            user_id=user_id,
            query=query,
            normalized_role=canonical_title,
            specialization=specialization,
            location=location,
            mode=mode,
            status="queued",
            result={
                "searchKey": reuse_key,
                "searchCanonical": canonical.model_dump(by_alias=True),
            },
        )
        session.add(explore_run)
        session.commit()
        session.refresh(explore_run)

        # Register event channel for SSE
        registry.create(explore_run.id)

        # Start graph async (background) with a strong task reference
        task = asyncio.create_task(_run_explore_graph(explore_run.id))
        _EXPLORE_TASKS.add(task)
        task.add_done_callback(_EXPLORE_TASKS.discard)

        response.status_code = 202
        return ExploreStartSchema(
            exploreId=explore_run.id,
            runToken=token,
        )
    
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"POST /explore error: {e}", exc_info=True)
        detail = (
            f"Explore failed: {str(e)}"
            if get_settings().environment.strip().lower() == "development"
            else "Explore failed due to an internal error."
        )
        raise HTTPException(status_code=500, detail=detail)


@router.get("/{explore_id}/events")
async def get_explore_events(
    explore_id: str,
    request: Request,
    session: Session = Depends(get_db),
) -> StreamingResponse:
    """
    Stream explore run events as Server-Sent Events (SSE).

    GET /api/explore/{explore_id}/events

    Events emitted:
    - plan, dimension_started, dimension_done, done, error
    """
    explore_run = session.query(ExploreRun).filter_by(id=explore_id).first()
    if not explore_run:
        raise HTTPException(status_code=404, detail="Explore run not found")

    raw_last_id = request.headers.get("Last-Event-ID", "").strip()
    last_event_id = int(raw_last_id) if raw_last_id.isdigit() else None

    channel = registry.get(explore_id)
    if channel is None:
        if explore_run.status in {"completed", "failed"}:
            async def terminal_stream():
                yield "event: done\ndata: {}\n\n"

            return StreamingResponse(terminal_stream(), media_type="text/event-stream")
        raise HTTPException(status_code=404, detail="Event channel not found or already closed")

    async def stream_events():
        async for event_data in channel.stream(last_event_id=last_event_id):
            yield event_data

    return StreamingResponse(stream_events(), media_type="text/event-stream")


@router.get("/{explore_id}", response_model=ExploreProfileSchema)
async def get_explore_profile(
    explore_id: str,
    session: Session = Depends(get_db),
) -> ExploreProfileSchema:
    """
    Retrieve completed explore profile.

    GET /api/explore/{explore_id}

    Returns full profile with dimensions D1-D5, facts, citations, confidence.
    """
    explore_run = session.query(ExploreRun).filter_by(id=explore_id).first()
    if not explore_run:
        raise HTTPException(status_code=404, detail="Explore run not found")

    facts = session.query(ExploreFact).filter_by(run_id=explore_id).all()
    summaries = session.query(ExploreSummary).filter_by(run_id=explore_id).all()

    # Group facts by dimension
    facts_by_dim: dict[str, list[ExploreFact]] = {}
    for fact in facts:
        if fact.dimension not in facts_by_dim:
            facts_by_dim[fact.dimension] = []
        facts_by_dim[fact.dimension].append(fact)

    # Build dimensions
    dimension_skill_demand = None
    d6_reality_validated: dict[str, Any] | None = None
    d6_error: str | None = None
    if explore_run.result:
        dimension_skill_demand = explore_run.result.get("skill_demand") or None
        raw_d6 = explore_run.result.get("d6_reality")
        d6_error = explore_run.result.get("d6_error")
        if isinstance(raw_d6, dict):
            try:
                d6_reality_validated = D6RealityPayload.model_validate(raw_d6).model_dump(mode="json")
            except Exception as exc:  # noqa: BLE001
                logger.warning("Stored D6 payload invalid for explore %s: %s", explore_id, exc)
                d6_error = d6_error or "Invalid stored D6 payload"

    dimensions: list[DimensionSchema] = []
    for dim in ["D1", "D2", "D3", "D4", "D5", "D6"]:
        dim_facts = facts_by_dim.get(dim, [])
        dim_summary = next((s for s in summaries if s.dimension == dim), None)
        dim_skill_demand = dimension_skill_demand if dim == "D3" else None
        dim_d6 = d6_reality_validated if dim == "D6" else None

        if dim == "D6":
            if d6_error and not dim_d6:
                status = "error"
            elif dim_d6:
                has_items = bool(
                    dim_d6.get("challenges")
                    or dim_d6.get("trade_offs")
                    or dim_d6.get("risks_and_responsibilities")
                )
                ev_status = dim_d6.get("overall_evidence_status")
                if not has_items or ev_status == "INSUFFICIENT_EVIDENCE":
                    status = "not_found"
                elif ev_status == "LIMITED_EVIDENCE" or not (
                    dim_d6.get("challenges")
                    and dim_d6.get("trade_offs")
                    and dim_d6.get("risks_and_responsibilities")
                ):
                    status = "partial"
                else:
                    status = "ok"
            elif dim_facts:
                status = "ok"
            elif explore_run.status == "completed":
                status = "not_found"
            else:
                status = "queued"
        elif dim_facts or dim_skill_demand:
            status = "ok"
        elif explore_run.status == "completed":
            status = "not_found"
        else:
            status = "queued"
        
        fact_schemas = [
            FactSchema(
                factId=f.fact_id,
                claim=f.claim,
                valueNum=[f.value_num_min, f.value_num_max] if f.value_num_min is not None else None,
                valueText=f.value_text,
                unit=f.unit,
                period=f.period,
                seniority=f.seniority,
                year=f.year,
                geography=f.geography,
                sourceUrl=f.source_url,
                sourceDomain=f.source_domain,
                sourceTier=f.source_tier,
                quote=f.quote,
                retrievedAt=f.retrieved_at,
                validationStatus=f.validation_status,
            )
            for f in dim_facts
        ]
        
        # Compute pay bands for D4: one band per seniority level, never one
        # aggregated min-max that mixes entry-level and senior pay.
        range_data = None
        if dim == "D4" and dim_facts:
            bands: dict[str, dict[str, Any]] = {}
            for f in dim_facts:
                if f.value_num_min is None or f.value_num_max is None:
                    continue
                seniority = (f.seniority or "").strip().lower()
                if "senior" in seniority and "entry" in seniority:
                    key, label = "all", "All levels"
                elif "senior" in seniority:
                    key, label = "senior", "Senior-level"
                elif "entry" in seniority:
                    key, label = "entry", "Entry-level"
                else:
                    key, label = "all", "All levels"
                unit = f.unit or ""
                band = bands.setdefault(
                    key,
                    {"label": label, "currency": unit, "mins": [], "maxs": [], "sourceCount": 0},
                )
                if unit and not band["currency"]:
                    band["currency"] = unit
                band["mins"].append(f.value_num_min)
                band["maxs"].append(f.value_num_max)
                band["sourceCount"] += 1

            ordered = ["entry", "senior", "all"]
            range_data = [
                {
                    "label": bands[k]["label"],
                    "min": min(bands[k]["mins"]),
                    "max": max(bands[k]["maxs"]),
                    "currency": bands[k]["currency"],
                    "sourceCount": bands[k]["sourceCount"],
                }
                for k in ordered
                if k in bands and bands[k]["mins"]
            ] or None
        
        dimensions.append(
            DimensionSchema(
                id=dim,
                status=status,
                summary=dim_summary.text if dim_summary else None,
                facts=fact_schemas,
                range=range_data,
                skillDemand=dim_skill_demand,
                d6Reality=dim_d6,
            )
        )

    # Compute coverage across D1-D6
    def _dim_populated(d: DimensionSchema) -> bool:
        if d.facts or d.skillDemand:
            return True
        if d.id == "D6" and d.d6Reality:
            return bool(
                d.d6Reality.get("challenges")
                or d.d6Reality.get("trade_offs")
                or d.d6Reality.get("risks_and_responsibilities")
            )
        return False

    found = sum(1 for d in dimensions if _dim_populated(d))
    missing = [d.id for d in dimensions if not _dim_populated(d)]

    # Skill demand (D3 computed)
    computed = None
    if explore_run.result:
        computed = explore_run.result.get("skill_demand")

    warnings = []
    if explore_run.error:
        warnings.append(f"Run error: {explore_run.error}")
    if explore_run.status != "completed":
        warnings.append(f"Run not yet complete (status: {explore_run.status})")

    return ExploreProfileSchema(
        exploreId=explore_run.id,
        status=explore_run.status,
        role=explore_run.normalized_role,
        location=explore_run.location,
        mode=explore_run.mode,
        coverage={"found": found, "total": 6, "missing": missing},
        dimensions=dimensions,
        computed=computed,
        warnings=warnings,
    )
