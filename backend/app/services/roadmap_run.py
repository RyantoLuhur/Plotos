"""Background roadmap generation with live SSE progress.

The blocking ``POST /jobs/{id}/roadmap`` endpoint stays for compatibility.
This job-based path lets the UI show real phases instead of a static skeleton.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.exc import OperationalError
from sqlalchemy import select

from app.core.events import registry
from app.db.base import SessionLocal
from app.db.models import AnalysisRun, JobListing, RunEvent, utcnow
from app.schemas.roadmaps import SkillRoadmapDraft
from app.services import telemetry
from app.timing import timed

logger = logging.getLogger(__name__)

_TASKS: set[asyncio.Task[None]] = set()

_PHASE_MESSAGES = {
    "links": "Searching for learning resources…",
    "llm_roadmap": "Structuring roadmap steps…",
    "steps": "Building steps…",
    "validate": "Validating roadmap…",
}


def _persist_event(run_id: str, event: dict[str, Any]) -> None:
    for attempt in range(4):
        try:
            with SessionLocal() as db:
                db.add(
                    RunEvent(
                        run_id=run_id,
                        seq=event["seq"],
                        agent=event["agent"],
                        stage=event["stage"],
                        status=event["status"],
                        message=event["message"],
                        payload=event.get("payload") or {},
                    )
                )
                db.commit()
            return
        except OperationalError as exc:
            if "locked" in str(exc).lower() and attempt < 3:
                import time

                time.sleep(0.15 * (attempt + 1))
                continue
            logger.warning("roadmap event write skipped run_id=%s", run_id)
            return


async def _run_roadmap_job(
    run_id: str,
    job_id: str,
    skill_name: str,
    hours_per_week: float | None,
    target_date: str | None,
    learner_context: dict[str, Any] | None,
) -> None:
    from app.services import skill_roadmap

    channel = registry.get(run_id)
    seq = 0

    async def emit(stage: str, status: str, message: str, payload: dict[str, Any] | None = None) -> None:
        nonlocal seq
        seq += 1
        event = {
            "seq": seq,
            "runId": run_id,
            "agent": "career_coach",
            "stage": stage,
            "status": status,
            "message": message,
            "payload": payload or {},
            "at": datetime.now(timezone.utc).isoformat(),
        }
        if channel is not None:
            channel.publish(event)
        with timed(
            "roadmap.job.persist_event",
            stage=stage,
            status="ok",
        ) as persist_timer:
            await asyncio.to_thread(_persist_event, run_id, event)
            persist_timer.meta["seq"] = seq

    def _set_status(status: str, error: str | None = None, result: dict[str, Any] | None = None) -> None:
        with SessionLocal() as db:
            run = db.get(AnalysisRun, run_id)
            if run is None:
                return
            run.status = status
            run.error = error
            run.updated_at = utcnow()
            if result is not None:
                run.result = result
            if status in {"completed", "failed"}:
                run.completed_at = utcnow()
            db.commit()

    loop = asyncio.get_running_loop()
    pending_emits: set[asyncio.Task[None]] = set()

    def _schedule_emit(stage: str, status: str, message: str, payload: dict[str, Any]) -> None:
        task = asyncio.create_task(emit(stage, status, message, payload))
        pending_emits.add(task)
        task.add_done_callback(pending_emits.discard)

    def progress(phase: str, current: int = 0, total: int = 0) -> None:
        if phase == "steps" and total:
            message = f"{_PHASE_MESSAGES['steps']} {current}/{total}"
        else:
            message = _PHASE_MESSAGES.get(phase, phase)
        payload = {"current": current, "total": total} if total else {}
        loop.call_soon_threadsafe(
            lambda: _schedule_emit(phase, "running", message, payload)
        )

    with timed("roadmap.job.total", status="error") as job_timer:
        try:
            with timed("roadmap.job.status_running", status="ok"):
                _set_status("running")
            with timed("roadmap.job.sse_links", status="ok"):
                await emit("links", "running", _PHASE_MESSAGES["links"])
            with timed("roadmap.job.generate", status="error") as generate_timer:
                with telemetry.collect("roadmap_job") as collector:
                    draft = await asyncio.to_thread(
                        skill_roadmap.generate_draft,
                        job_id,
                        skill_name,
                        hours_per_week=hours_per_week,
                        target_date=target_date,
                        learner_context=learner_context,
                        progress=progress,
                    )
                generate_timer.meta["status"] = "ok" if draft is not None else "missing"
            if draft is None:
                raise ValueError("Job or actionable gap not found for that skill.")
            with timed("roadmap.job.build_result", status="ok") as result_timer:
                with SessionLocal() as db:
                    run = db.get(AnalysisRun, run_id)
                    base = dict(run.result or {}) if run else {}
                result = {
                    **base,
                    # The run result is an opaque dict, so Pydantic will not
                    # camelize it later. Serialize the draft through the same
                    # schema the blocking endpoint returns, otherwise the UI
                    # reads target_level/est_hours and falls back to defaults.
                    "draft": SkillRoadmapDraft(**draft).model_dump(by_alias=True),
                    "telemetry": collector.to_dict(),
                }
                result_timer.meta["steps"] = len(draft.get("steps") or [])
            with timed("roadmap.job.persist_completed", status="ok"):
                _set_status("completed", result=result)
            with timed("roadmap.job.sse_done", status="ok"):
                await emit(
                    "done",
                    "done",
                    "Roadmap siap.",
                    {"steps": len(draft.get("steps") or [])},
                )
            job_timer.meta["status"] = "ok"
        except Exception as exc:  # noqa: BLE001 - surface a clean failure
            message = str(exc) or type(exc).__name__
            with timed("roadmap.job.persist_failed", status="ok"):
                _set_status("failed", error=message)
            with timed("roadmap.job.sse_failed", status="ok"):
                await emit("failed", "failed", message)
            job_timer.meta["status"] = "error"
            job_timer.meta["error"] = type(exc).__name__
            logger.warning("roadmap job failed run_id=%s: %s", run_id, message)
        finally:
            if pending_emits:
                await asyncio.gather(*list(pending_emits), return_exceptions=True)
            if channel is not None:
                channel.close()
            registry.drop(run_id)


def start_roadmap_run(
    job_id: str,
    skill_name: str,
    *,
    hours_per_week: float | None = None,
    target_date: str | None = None,
    learner_context: dict[str, Any] | None = None,
) -> AnalysisRun:
    from app.db.base import SessionLocal

    with SessionLocal() as db:
        job = db.get(JobListing, job_id)
        if job is None:
            raise ValueError("Job not found")
        analysis_run = db.get(AnalysisRun, job.run_id)
        user_id = analysis_run.user_id if analysis_run else None
        if not user_id:
            raise ValueError("Run has no user")

        active = db.scalars(
            select(AnalysisRun)
            .where(
                AnalysisRun.user_id == user_id,
                AnalysisRun.kind == "roadmap_draft",
                AnalysisRun.status.in_(["queued", "running"]),
            )
            .order_by(AnalysisRun.created_at.desc())
        ).first()
        if active is not None:
            return active

        run = AnalysisRun(
            user_id=user_id,
            kind="roadmap_draft",
            status="queued",
            result={"jobId": job_id, "skillName": skill_name},
        )
        db.add(run)
        db.commit()
        db.refresh(run)

    registry.create(run.id)
    task = asyncio.create_task(
        _run_roadmap_job(
            run.id,
            job_id,
            skill_name,
            hours_per_week,
            target_date,
            learner_context,
        )
    )
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)
    return run
