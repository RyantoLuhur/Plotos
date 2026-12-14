import hashlib

from fastapi import APIRouter, HTTPException, Query, Request, status

from app.core.config import get_settings
from app.core.rate_limit import enforce_rate_limit
from app.schemas.jobs import (
    GapsResponse,
    JobDetail,
    JobListResponse,
    RankedJob,
    RawJobItem,
    RawJobSearchRequest,
    RawJobSearchResponse,
)
from app.schemas.roadmaps import (
    RoadmapCreated,
    RoadmapRead,
    SkillRoadmapDraft,
    SkillRoadmapGenerate,
    SkillRoadmapSave,
)
from app.schemas.runs import RunRead
from app.schemas.users import TargetJobRequest
from app.services import assessment, roadmap_run, search, skill_roadmap, telemetry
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


@router.post("/jobs/search-raw", response_model=RawJobSearchResponse)
async def search_raw_jobs(
    payload: RawJobSearchRequest, request: Request
) -> RawJobSearchResponse:
    """Public raw job search without CV, curriculum, or deterministic scoring."""
    settings = get_settings()
    enforce_rate_limit(
        request,
        bucket="jobs_search_raw",
        limit_per_minute=settings.public_rate_limit_per_minute,
    )
    query = " ".join((payload.query or "").split()).strip()
    if not query:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Please enter a job title or keyword to search.",
        )
    location = " ".join((payload.location or "").split()).strip() or "Worldwide"
    search_mode = "freelance" if payload.search_mode == "freelance" else "standard"

    discovery = await search.discover_postings(
        role_family=query,
        location=location,
        query_label=query,
        search_mode=search_mode,
    )

    items: list[RawJobItem] = []
    for idx, posting in enumerate(discovery.postings or []):
        title = str(posting.get("title") or "").strip()
        company = str(posting.get("company") or "Unknown company").strip()
        if not title:
            continue
        url = str(posting.get("original_url") or posting.get("url") or "").strip()
        raw_id = str(posting.get("id") or "").strip()
        if not raw_id:
            digest = hashlib.sha1(
                f"{title}|{company}|{url}|{idx}".encode("utf-8", errors="ignore")
            ).hexdigest()[:12]
            raw_id = f"raw-{digest}"

        raw_apply = posting.get("apply_options")
        apply_options: list[dict[str, str]] = []
        if isinstance(raw_apply, list):
            for opt in raw_apply:
                if isinstance(opt, dict) and opt.get("link"):
                    apply_options.append(
                        {
                            "title": str(opt.get("title") or "Apply"),
                            "link": str(opt.get("link")),
                        }
                    )

        raw_highlights = posting.get("job_highlights")
        highlights = (
            [h for h in raw_highlights if isinstance(h, dict)]
            if isinstance(raw_highlights, list)
            else []
        )

        raw_tags = posting.get("platform_tags")
        tags = (
            [str(t) for t in raw_tags if t]
            if isinstance(raw_tags, list)
            else []
        )

        rating_val = posting.get("company_rating")
        try:
            company_rating = float(rating_val) if rating_val is not None else None
        except (TypeError, ValueError):
            company_rating = None

        items.append(
            RawJobItem(
                id=raw_id,
                title=title,
                company=company,
                location=str(posting.get("location") or location),
                source=str(posting.get("source") or discovery.provider or "Live Search"),
                source_engine=(
                    str(posting.get("source_engine"))
                    if posting.get("source_engine")
                    else None
                ),
                date_found=str(posting.get("date_found") or discovery.searched_at or ""),
                posting_date=str(posting.get("posting_date") or ""),
                posted_ago=(
                    str(posting.get("posted_ago"))
                    if posting.get("posted_ago")
                    else None
                ),
                employment_type=(
                    str(posting.get("employment_type"))
                    if posting.get("employment_type")
                    else None
                ),
                work_mode=(
                    str(posting.get("work_mode"))
                    if posting.get("work_mode")
                    else None
                ),
                salary_range=(
                    str(posting.get("salary_range"))
                    if posting.get("salary_range")
                    else None
                ),
                salary_info=(
                    posting.get("salary_info")
                    if isinstance(posting.get("salary_info"), dict)
                    else None
                ),
                company_logo_url=(
                    str(posting.get("company_logo_url"))
                    if posting.get("company_logo_url")
                    else None
                ),
                company_rating=company_rating,
                platform_tags=tags,
                original_url=url,
                apply_options=apply_options,
                description=str(posting.get("description") or "").strip(),
                job_highlights=highlights,
                is_older=bool(posting.get("is_older", False)),
            )
        )

    notice = ""
    if not items:
        notice = (
            discovery.warnings[0]
            if discovery.warnings
            else "No live job postings matched that search right now. Try a broader role title or location."
        )

    return RawJobSearchResponse(
        query=query,
        location=discovery.location or location,
        search_mode=search_mode,
        provider=discovery.provider or "",
        searched_at=discovery.searched_at or "",
        cached=bool(discovery.cached),
        total_found=len(items),
        notice=notice,
        warnings=list(discovery.warnings or []),
        jobs=items,
    )


@router.post("/users/{user_id}/target-job", status_code=status.HTTP_204_NO_CONTENT)
def select_target_job(user_id: str, payload: TargetJobRequest) -> None:
    try:
        assessment.set_target_job(user_id, payload.job_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
