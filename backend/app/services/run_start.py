"""Shared run-start helper used by every endpoint that queues an analysis run."""

from __future__ import annotations

import asyncio

from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.events import registry
from app.db.models import AnalysisRun, User

_RUN_TASKS: set[asyncio.Task[None]] = set()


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
