"""Shared run-start helper used by every endpoint that queues an analysis run."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone, timedelta

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.events import registry
from app.db.models import AnalysisRun, JobListing, User

_RUN_TASKS: set[asyncio.Task[None]] = set()


def _as_aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)


def result_fetched_at(result: dict, run: AnalysisRun) -> datetime | None:
    """When the job data behind a run was actually fetched.

    ``dataFetchedAt`` survives reuse, so the freshness window never slides when
    a run is served repeatedly. Legacy runs fall back to completion time.
    """
    raw = result.get("dataFetchedAt")
    if raw:
        try:
            return _as_aware(datetime.fromisoformat(str(raw)))
        except ValueError:
            pass
    return _as_aware(run.completed_at) or _as_aware(run.created_at)


def _find_reusable_run(
    db: Session, user: User, *, search_mode: str
) -> AnalysisRun | None:
    """Return a recent completed run for the same search and unchanged profile.

    Postings are public and cached globally, but matches, gaps and coaching are
    personal, so reuse is scoped to one user and a profile fingerprint. Reassess
    runs never reuse because the user explicitly asked for a fresh assessment.
    """
    settings = get_settings()
    ttl = int(settings.run_reuse_ttl_minutes or 0)
    if ttl <= 0:
        return None

    from app.services.query_normalize import (
        canonicalize_search,
        profile_fingerprint,
        search_fingerprint,
    )

    role = (user.target_role or "").strip() or (user.role_family or "ai-ml")
    location = (
        user.location_preference or settings.search_location or "worldwide"
    ).strip() or "worldwide"
    canonical = canonicalize_search(
        role, location, search_mode=search_mode, allow_llm=False
    )
    search_key = search_fingerprint(canonical, search_mode)
    profile_key = profile_fingerprint(user)
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=ttl)

    candidates = (
        db.query(AnalysisRun)
        .filter(
            AnalysisRun.user_id == user.id,
            AnalysisRun.kind == "full_assessment",
            AnalysisRun.status == "completed",
        )
        .order_by(AnalysisRun.created_at.desc())
        .limit(5)
        .all()
    )
    for run in candidates:
        result = dict(run.result or {})
        if result.get("searchKey") != search_key:
            continue
        if result.get("profileFingerprint") != profile_key:
            continue
        if str(result.get("searchMode") or "standard").strip().lower() != search_mode:
            continue
        fetched_at = result_fetched_at(result, run)
        if fetched_at is None or fetched_at < cutoff:
            continue
        job_count = db.scalar(
            select(func.count(JobListing.id)).where(JobListing.run_id == run.id)
        )
        if not job_count or job_count < int(result.get("jobCount") or 0):
            # A later run may have pruned these listings.
            continue
        if result.get("byFixture"):
            continue
        run.result = {
            **result,
            "reused": True,
            "reusedAt": datetime.now(timezone.utc).isoformat(),
            "searchCanonical": canonical.model_dump(by_alias=True),
        }
        db.commit()
        return run
    return None


def start_run(
    db: Session,
    user: User,
    kind: str = "full_assessment",
    *,
    require_profile: bool = True,
    search_mode: str = "standard",
) -> AnalysisRun:
    """Validate, persist and queue a run for ``user``.

    ``POST /api/runs`` and the target-role/reassess endpoints all go through
    here so the confirmation rules never diverge.
    """
    if kind == "full_assessment" and require_profile:
        has_confirmed_profile = bool(user.skills and user.profile_confirmed_at is not None)
        has_confirmed_curriculum = bool(
            user.courses and user.curriculum_confirmed_at is not None
        )
        if not has_confirmed_profile and not has_confirmed_curriculum:
            if not user.skills and not user.courses:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Confirm at least one skill or curriculum course before running the assessment.",
                )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Confirm your profile or curriculum first (POST /api/users/{id}/confirm).",
            )

    active = (
        db.query(AnalysisRun)
        .filter(
            AnalysisRun.user_id == user.id,
            AnalysisRun.kind == kind,
            AnalysisRun.status.in_(["queued", "running"]),
        )
        .order_by(AnalysisRun.created_at.desc())
        .first()
    )
    if active is not None:
        return active

    if kind == "full_assessment":
        reusable = _find_reusable_run(db, user, search_mode=search_mode)
        if reusable is not None:
            return reusable

    # Loading the pipeline also imports LangGraph and optional LLM integrations.
    # Defer that cost until an assessment is requested, before persisting a run
    # so a missing runtime dependency cannot leave a permanently queued record.
    from app.services.pipeline import run_assessment_pipeline

    run = AnalysisRun(
        user_id=user.id,
        kind=kind,
        status="queued",
        result={"searchMode": search_mode} if search_mode else {},
    )
    db.add(run)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        active = (
            db.query(AnalysisRun)
            .filter(
                AnalysisRun.user_id == user.id,
                AnalysisRun.kind == kind,
                AnalysisRun.status.in_(["queued", "running"]),
            )
            .order_by(AnalysisRun.created_at.desc())
            .first()
        )
        if active is None:
            raise
        return active
    db.refresh(run)

    registry.create(run.id)
    task = asyncio.create_task(run_assessment_pipeline(run.id))
    _RUN_TASKS.add(task)
    task.add_done_callback(_RUN_TASKS.discard)
    return run
