from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from app.core.rate_limit import enforce_rate_limit
from app.db.base import SessionLocal
from app.db.models import Roadmap
from app.schemas.roadmaps import (
    FindMoreResponse,
    RoadmapRead,
    TaskUpdate,
    TaskUpdateResponse,
)
from app.services import assessment
from app.services.capstone_review import (
    CapstoneError,
    MAX_CAPSTONE_PDF_BYTES,
    confirm_capstone_level,
    review_capstone_submission,
)

router = APIRouter(prefix="/roadmaps", tags=["roadmaps"])


@router.get("/{roadmap_id}", response_model=RoadmapRead)
def get_roadmap(roadmap_id: str) -> RoadmapRead:
    roadmap = assessment.get_roadmap(roadmap_id)
    if roadmap is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Roadmap not found")
    return RoadmapRead.model_validate(roadmap)


@router.patch("/{roadmap_id}/tasks/{task_id}", response_model=TaskUpdateResponse)
def update_task(roadmap_id: str, task_id: str, payload: TaskUpdate) -> TaskUpdateResponse:
    try:
        updated = assessment.update_task(
            roadmap_id,
            task_id,
            marking=payload.marking,
            status=payload.status,
            note=payload.note,
            evidence_link=payload.evidence_link,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc
    if updated is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Roadmap or task not found"
        )
    return TaskUpdateResponse(**updated)


@router.post(
    "/{roadmap_id}/tasks/{task_id}/find-more",
    response_model=FindMoreResponse,
    status_code=status.HTTP_201_CREATED,
)
def find_more(roadmap_id: str, task_id: str) -> FindMoreResponse:
    try:
        result = assessment.find_more_links(roadmap_id, task_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Roadmap or task not found"
        )
    return FindMoreResponse(**result)


class CapstoneConfirmPayload(BaseModel):
    suggestedLevel: str = Field(min_length=1, max_length=24)
    evidenceUrl: str | None = Field(default=None, max_length=700)


def _resolve_roadmap_owner(request: Request, roadmap_id: str) -> str:
    user_id = getattr(request.state, "user_id", None)
    if user_id:
        return str(user_id)
    with SessionLocal() as db:
        rm = db.get(Roadmap, roadmap_id)
        if rm is None:
            raise HTTPException(status_code=404, detail="Roadmap not found")
        return rm.user_id


@router.post("/{roadmap_id}/capstone/review")
async def review_capstone(
    roadmap_id: str,
    request: Request,
    what_built: str = Form(...),
    your_part: str = Form(...),
    where_skill_used: str = Form(...),
    repo_url: str | None = Form(default=None),
    pdf: UploadFile | None = File(default=None),
):
    enforce_rate_limit(request, bucket="capstone_review", limit_per_minute=10)
    user_id = _resolve_roadmap_owner(request, roadmap_id)

    pdf_bytes: bytes | None = None
    pdf_filename: str | None = None
    if pdf is not None and pdf.filename:
        pdf_bytes = await pdf.read(MAX_CAPSTONE_PDF_BYTES + 1)
        pdf_filename = pdf.filename
        if len(pdf_bytes) > MAX_CAPSTONE_PDF_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="PDF exceeds the 5 MB size limit.",
            )

    try:
        # Sync LLM/PDF work must not run on the event loop, or every other
        # request (even /api/health) stalls until the review finishes.
        return await run_in_threadpool(
            review_capstone_submission,
            roadmap_id=roadmap_id,
            user_id=user_id,
            what_built=what_built,
            your_part=your_part,
            where_skill_used=where_skill_used,
            repo_url=repo_url,
            pdf_bytes=pdf_bytes,
            pdf_filename=pdf_filename,
        )
    except CapstoneError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/{roadmap_id}/capstone/confirm")
def confirm_capstone(
    roadmap_id: str,
    payload: CapstoneConfirmPayload,
    request: Request,
):
    enforce_rate_limit(request, bucket="capstone_confirm", limit_per_minute=15)
    user_id = _resolve_roadmap_owner(request, roadmap_id)
    try:
        return confirm_capstone_level(
            roadmap_id=roadmap_id,
            user_id=user_id,
            suggested_level=payload.suggestedLevel,
            evidence_url=payload.evidenceUrl,
        )
    except CapstoneError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
