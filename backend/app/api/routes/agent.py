"""Career agent endpoint: reads existing assessment data, never new input forms."""

from fastapi import APIRouter, HTTPException, Request, status

from app.core.auth import owns_run
from app.core.config import get_settings
from app.core.rate_limit import enforce_rate_limit
from app.db.base import SessionLocal
from app.db.models import AnalysisRun
from app.schemas.agent import AgentAskRequest, AgentAskResponse
from app.services import agent_chat

router = APIRouter(prefix="/agent", tags=["agent"])


@router.post("/ask", response_model=AgentAskResponse)
def ask_agent(payload: AgentAskRequest, request: Request) -> AgentAskResponse:
    enforce_rate_limit(request, bucket="agent_ask", limit_per_minute=20)

    user_id = getattr(request.state, "user_id", None)
    if not user_id and not get_settings().requires_auth:
        # Auth-disabled local/dev mode: resolve the owner from the run itself.
        with SessionLocal() as db:
            run = db.get(AnalysisRun, payload.context.run_id)
            user_id = run.user_id if run else None
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="A valid user access token is required.",
        )
    if not owns_run(payload.context.run_id, user_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This assessment does not belong to the current user.",
        )

    response = agent_chat.answer_agent(user_id, payload)
    if response is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No assessment data was found for that context.",
        )
    return response
