from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from app.schemas.common import CamelModel

RunKind = Literal["full_assessment", "reassess"]
RunStatus = Literal["queued", "running", "completed", "failed"]
EventStatus = Literal["queued", "running", "done", "warning", "failed", "info"]


class RunCreate(CamelModel):
    user_id: str | None = None
    kind: RunKind = "full_assessment"
    role_family: str | None = Field(default=None, max_length=64)
    target_role: str | None = Field(default=None, max_length=160)
    location_preference: str | None = Field(default=None, max_length=160)
    search_mode: Literal["standard", "freelance"] = "standard"


class RunEventRead(CamelModel):
    seq: int
    agent: str
    stage: str
    status: str
    message: str = ""
    payload: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class RunRead(CamelModel):
    id: str
    user_id: str | None = None
    kind: str
    status: str
    error: str | None = None
    result: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime
    updated_at: datetime
    completed_at: datetime | None = None


class RunDetail(RunRead):
    events: list[RunEventRead] = Field(default_factory=list)
