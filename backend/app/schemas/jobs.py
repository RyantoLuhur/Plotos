from typing import Any, Literal

from pydantic import Field

from app.schemas.common import CamelModel


class RankedJob(CamelModel):
    id: str
    title: str
    company: str
    role_family: str
    location: str = ""
    search_location: str = ""
    experience_note: str = ""
    source: str
    date_found: str = ""
    posting_date: str = ""
    description: str = ""
    original_url: str
    validation_status: str
    from_saved_run: bool = False
    match_score: int
    matched_skills: list[str] = Field(default_factory=list)
    unconfirmed_skills: list[str] = Field(default_factory=list)
    missing_skills: list[str] = Field(default_factory=list)
    run_id: str | None = None
    company_logo_url: str | None = None
    employment_type: str | None = None
    work_mode: str | None = None
    salary_range: str | None = None
    posted_ago: str | None = None
    job_highlights: list[dict[str, Any]] = Field(default_factory=list)
    apply_options: list[dict[str, str]] = Field(default_factory=list)
    evidence_level: str = "full"
    source_engine: str | None = None
    company_rating: float | None = None
    platform_tags: list[str] = Field(default_factory=list)
    salary_info: dict[str, Any] | None = None
    retrieved_at: str | None = None
    is_older: bool = False


class RequirementRead(CamelModel):
    skill: str
    type: str


class RequirementEvidenceRead(CamelModel):
    skill: str
    requirement_type: str = "required"
    status: str
    user_level: str | None = None
    evidence_type: str | None = None
    evidence_note: str | None = None
    confidence: str | None = None


class JobDetail(RankedJob):
    requirements: list[RequirementRead] = Field(default_factory=list)
    requirement_evidence: list[RequirementEvidenceRead] = Field(default_factory=list)


class JobListResponse(CamelModel):
    run_id: str
    result: dict[str, Any] = Field(default_factory=dict)
    jobs: list[RankedJob] = Field(default_factory=list)


class EvidencedSkill(CamelModel):
    skill: str
    level: str
    evidence_type: str
    confidence: str
    note: str = ""


class GapRead(CamelModel):
    gap_id: str | None = None
    skill: str
    current_level: str
    target_level: str
    gap_size: int = 1
    priority: str
    priority_score: float
    priority_reason: str
    gap_type: str
    requirement_type: str
    requirement_kind: str = "skill"
    demand_pct: float | None = None
    demand_citation: str
    coverage: str | None = None
    coverage_confidence: str | None = None
    coverage_reason: str | None = None
    course_name: str | None = None
    course_year: str | None = None


class GapsResponse(CamelModel):
    job_id: str
    job_title: str
    company: str
    match_score: int
    gaps: list[GapRead] = Field(default_factory=list)
    # True when course coverage is the quick deterministic estimate; ask again
    # without ``fast`` for the LLM-refined result.
    coverage_provisional: bool = False
    counts: dict[str, int] = Field(default_factory=dict)
    evidenced: list[EvidencedSkill] = Field(default_factory=list)
    validator: dict[str, Any] = Field(default_factory=dict)
    sample: dict[str, Any] = Field(default_factory=dict)


class RawJobSearchRequest(CamelModel):
    query: str = Field(..., min_length=1, max_length=120)
    location: str = Field(default="Worldwide", max_length=120)
    search_mode: Literal["standard", "freelance"] = "standard"


class RawJobItem(CamelModel):
    id: str
    title: str
    company: str
    location: str = ""
    source: str = ""
    source_engine: str | None = None
    date_found: str = ""
    posting_date: str = ""
    posted_ago: str | None = None
    employment_type: str | None = None
    work_mode: str | None = None
    salary_range: str | None = None
    salary_info: dict[str, Any] | None = None
    company_logo_url: str | None = None
    company_rating: float | None = None
    platform_tags: list[str] = Field(default_factory=list)
    original_url: str = ""
    apply_options: list[dict[str, str]] = Field(default_factory=list)
    description: str = ""
    job_highlights: list[dict[str, Any]] = Field(default_factory=list)
    is_older: bool = False


class RawJobSearchResponse(CamelModel):
    query: str
    location: str
    search_mode: str = "standard"
    provider: str = ""
    searched_at: str = ""
    cached: bool = False
    total_found: int = 0
    notice: str = ""
    warnings: list[str] = Field(default_factory=list)
    jobs: list[RawJobItem] = Field(default_factory=list)
