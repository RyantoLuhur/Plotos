from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.events import format_sse, registry
from app.db.base import SessionLocal, get_db
from app.db.models import AnalysisRun, RunEvent, User
from app.schemas.runs import RunCreate, RunDetail, RunEventRead, RunRead
from app.services.run_start import start_run

router = APIRouter(prefix="/runs", tags=["runs"])


@router.post("", response_model=RunRead, status_code=status.HTTP_201_CREATED)
async def create_run(
    payload: RunCreate, request: Request, db: Session = Depends(get_db)
) -> AnalysisRun:
    if payload.user_id is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="userId is required"
        )

    user = db.get(User, payload.user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    request_user_id = getattr(request.state, "user_id", payload.user_id)
    if request_user_id != payload.user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="A user may only start runs for their own profile.",
        )

    if payload.role_family is not None:
        user.role_family = payload.role_family
    if payload.target_role is not None:
        user.target_role = payload.target_role
    if payload.location_preference is not None:
        user.location_preference = payload.location_preference
    if any(
        value is not None
        for value in (
            payload.role_family,
            payload.target_role,
            payload.location_preference,
        )
    ):
        db.commit()

    return start_run(db, user, payload.kind, search_mode=payload.search_mode)


@router.get("/{run_id}", response_model=RunDetail)
def get_run(run_id: str, db: Session = Depends(get_db)) -> RunDetail:
    run = db.get(AnalysisRun, run_id)
    if run is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")

    events = db.scalars(
        select(RunEvent).where(RunEvent.run_id == run_id).order_by(RunEvent.seq)
    ).all()

    return RunDetail(
        **RunRead.model_validate(run).model_dump(),
        events=[RunEventRead.model_validate(event) for event in events],
    )


@router.get("/{run_id}/events")
async def stream_run_events(
    run_id: str,
    request: Request,
    last_event_id: str | None = Header(default=None),
) -> StreamingResponse:
    channel = registry.get(run_id)
    parsed_id = int(last_event_id) if last_event_id and last_event_id.isdigit() else None

    if channel is None:
        with SessionLocal() as db:
            run = db.get(AnalysisRun, run_id)
            if run is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")
            stored_events = db.scalars(
                select(RunEvent)
                .where(RunEvent.run_id == run_id)
                .where(RunEvent.seq > parsed_id if parsed_id is not None else RunEvent.seq > 0)
                .order_by(RunEvent.seq)
            ).all()
            replay = [
                {
                    "seq": event.seq,
                    "runId": event.run_id,
                    "agent": event.agent,
                    "stage": event.stage,
                    "status": event.status,
                    "message": event.message,
                    "payload": event.payload or {},
                    "at": event.created_at.isoformat(),
                }
                for event in stored_events
            ]
            terminal = run.status in {"completed", "failed"}

        async def replay_stored_events():
            for event in replay:
                yield format_sse(event)
            if terminal:
                yield "event: done\ndata: {}\n\n"

        return StreamingResponse(
            replay_stored_events(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    async def generate():
        async for frame in channel.stream(parsed_id):
            if await request.is_disconnected():
                break
            yield frame

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
