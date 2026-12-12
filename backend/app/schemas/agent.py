"""Request/response schemas for the career agent console.

The client only sends IDs plus the user's message; the server resolves every
fact from stored assessment data and returns a small allowlist of UI actions.
"""

from typing import Literal

from pydantic import Field, field_validator

from app.schemas.common import CamelModel

AgentActionKind = Literal["open_gaps", "open_roadmap", "explain_job", "open_sharewall"]


class AgentContext(CamelModel):
    run_id: str = Field(min_length=1, max_length=64)
    job_id: str | None = Field(default=None, max_length=64)
    skill: str | None = Field(default=None, max_length=120)
    page: str | None = Field(default=None, max_length=32)


class AgentHistoryItem(CamelModel):
    role: Literal["user", "agent"]
    text: str = Field(min_length=1, max_length=600)


class AgentAskRequest(CamelModel):
    message: str = Field(min_length=1, max_length=600)
    context: AgentContext
    history: list[AgentHistoryItem] = Field(default_factory=list, max_length=12)

    @field_validator("message")
    @classmethod
    def _strip_message(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("message must not be blank")
        return cleaned


class AgentActionOut(CamelModel):
    kind: AgentActionKind
    job_id: str | None = None
    skill: str | None = None


class AgentEvidenceOut(CamelModel):
    claim: str = Field(max_length=400)
    source: str = Field(max_length=32)


class AgentAction(AgentActionOut):
    label: str


class AgentEvidence(AgentEvidenceOut):
    pass


class AgentAskResponse(CamelModel):
    reply: str
    actions: list[AgentAction] = Field(default_factory=list)
    evidence: list[AgentEvidence] = Field(default_factory=list)
    used_llm: bool = False
    mode: Literal["llm", "deterministic"] = "deterministic"


class AgentTurnOut(CamelModel):
    """Structured LLM output; labels are derived from the validated kind."""

    reply: str = Field(min_length=1, max_length=1200)
    actions: list[AgentActionOut] = Field(default_factory=list, max_length=3)
    evidence: list[AgentEvidenceOut] = Field(default_factory=list, max_length=5)
