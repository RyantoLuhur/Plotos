from fastapi import APIRouter, HTTPException, Query, status

from app.schemas.jobs import GapsResponse, JobDetail, JobListResponse, RankedJob
from app.schemas.roadmaps import (
    RoadmapCreated,
    RoadmapRead,
    SkillRoadmapDraft,
    SkillRoadmapGenerate,
    SkillRoadmapSave,
)
from app.schemas.runs import RunRead
from app.schemas.users import TargetJobRequest
from app.services import assessment, roadmap_run, skill_roadmap, telemetry
from app.timing import timed

router = APIRouter(tags=["jobs"])


def _ranked(run_id: str) -> JobListResponse:
    jobs, result = assessment.ranked_jobs(run_id)
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")
    # OPT-022: the list view only needs a short preview; the full description is
    # served by GET /jobs/{id} (used by the detail drawer).
    lean_jobs = []
    for job in jobs:
        row = dict(job)
        description = str(row.get("description") or "")
        if len(description) > 300:
            row["description"] = description[:300].rstrip() + "…"
        lean_jobs.append(RankedJob(**row))
    return JobListResponse(
        run_id=run_id,
        result=result,
        jobs=lean_jobs,
    )


@router.get("/runs/{run_id}/jobs", response_model=JobListResponse)
def jobs_for_run(run_id: str) -> JobListResponse:
    return _ranked(run_id)


@router.get("/jobs", response_model=JobListResponse)
def jobs_by_query(run_id: str = Query(..., alias="runId")) -> JobListResponse:
    return _ranked(run_id)


@router.get("/jobs/{job_id}", response_model=JobDetail)
def job_detail(job_id: str) -> JobDetail:
    job = assessment.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    return JobDetail(**job)


@router.get("/jobs/{job_id}/gaps", response_model=GapsResponse)
def job_gaps(job_id: str, fast: bool = Query(False)) -> GapsResponse:
    # ``fast`` returns right away with a deterministic course-coverage estimate
    # (flagged coverageProvisional); the page then asks again without it.
    analysis = assessment.compute_gaps(job_id, provisional=fast)
    if analysis is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    return GapsResponse(**analysis)


@router.post("/jobs/{job_id}/roadmap", response_model=SkillRoadmapDraft)
def generate_skill_roadmap(job_id: str, payload: SkillRoadmapGenerate) -> SkillRoadmapDraft:
    """Generate a draft for ONE selected gap. Nothing is written to the database."""
    with timed("roadmap.request_total", status="error") as request_timer:
        try:
            with telemetry.collect("roadmap_generate"):
                draft = skill_roadmap.generate_draft(
                    job_id,
                    payload.skill_name,
                    hours_per_week=payload.hours_per_week,
                    target_date=payload.target_date,
                    learner_context=(
                        payload.learner_context.model_dump(by_alias=True)
                        if payload.learner_context is not None
                        else None
                    ),
                )
        except skill_roadmap.RoadmapScopeError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
            ) from exc
        if draft is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Job or actionable gap not found for that skill",
            )
        request_timer.meta["status"] = "ok"
        request_timer.meta["steps"] = len(draft.get("steps") or [])
        return SkillRoadmapDraft(**draft)


@router.post(
    "/jobs/{job_id}/roadmap/start",
    response_model=RunRead,
    status_code=status.HTTP_202_ACCEPTED,
)
async def start_skill_roadmap_job(job_id: str, payload: SkillRoadmapGenerate) -> RunRead:
    """Start roadmap generation as a background run with live SSE progress."""
    try:
        run = roadmap_run.start_roadmap_run(
            job_id,
            payload.skill_name,
            hours_per_week=payload.hours_per_week,
            target_date=payload.target_date,
            learner_context=(
                payload.learner_context.model_dump(by_alias=True)
                if payload.learner_context is not None
                else None
            ),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc
    return RunRead.model_validate(run)


@router.get("/jobs/{job_id}/roadmap", response_model=RoadmapRead | None)
def get_saved_skill_roadmap(job_id: str, skill: str = Query(..., min_length=1)) -> RoadmapRead | None:
    roadmap = skill_roadmap.get_saved(job_id, skill)
    if roadmap is None:
        # Return 200/null: "nothing saved yet" is a normal state, not an error.
        return None
    return RoadmapRead.model_validate(roadmap)


@router.post(
    "/jobs/{job_id}/roadmap/save",
    response_model=RoadmapCreated,
    status_code=status.HTTP_201_CREATED,
)
def save_skill_roadmap(job_id: str, payload: SkillRoadmapSave) -> RoadmapCreated:
    """Save the user-approved draft; replacement requires replace=true."""
    try:
        with telemetry.collect("roadmap_save"):
            created = skill_roadmap.save_draft(job_id, payload)
    except skill_roadmap.RoadmapConflict as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "message": "A saved roadmap already exists for this skill.",
                "roadmapId": exc.roadmap_id,
            },
        ) from exc
    except skill_roadmap.RoadmapSimilar as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "similar_roadmap",
                "message": "A similar saved roadmap already exists.",
                "reason": exc.reason,
                "roadmap": exc.roadmap,
            },
        ) from exc
    except skill_roadmap.RoadmapScopeError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc
    if created is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Job or actionable gap not found for that skill",
        )
    return RoadmapCreated(**created)


@router.post("/users/{user_id}/target-job", status_code=status.HTTP_204_NO_CONTENT)
def select_target_job(user_id: str, payload: TargetJobRequest) -> None:
    try:
        assessment.set_target_job(user_id, payload.job_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
