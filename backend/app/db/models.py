"""SQLAlchemy models mirroring PRD section 11 (plus run tables for SSE replay)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


def new_id() -> str:
    return uuid.uuid4().hex


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class User(TimestampMixin, Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    education: Mapped[str | None] = mapped_column(String(240))
    study_status: Mapped[str] = mapped_column(String(24), default="studying", nullable=False)
    current_year: Mapped[str | None] = mapped_column(String(16))
    graduation_date: Mapped[str | None] = mapped_column(String(32))
    target_role: Mapped[str | None] = mapped_column(String(160))
    location_preference: Mapped[str | None] = mapped_column(String(160))
    role_family: Mapped[str] = mapped_column(String(64), default="ai-ml", nullable=False)
    auth_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    selected_job_id: Mapped[str | None] = mapped_column(
        ForeignKey(
            "job_listings.id",
            ondelete="SET NULL",
            use_alter=True,
            name="fk_users_selected_job_id_job_listings",
        )
    )
    profile_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    curriculum_confirmed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    # User-level roadmap preferences (learning_style[], free_only). Per PRD v7.1.
    learner_preferences_json: Mapped[dict[str, Any] | None] = mapped_column(JSON)

    skills: Mapped[list[UserSkill]] = relationship(
        back_populates="user", cascade="all, delete-orphan", lazy="selectin"
    )
    projects: Mapped[list[UserProject]] = relationship(
        back_populates="user", cascade="all, delete-orphan", lazy="selectin"
    )
    courses: Mapped[list[Course]] = relationship(
        back_populates="user", cascade="all, delete-orphan", lazy="selectin"
    )

    @property
    def learner_preferences(self) -> dict[str, Any] | None:
        return self.learner_preferences_json


class Account(Base):
    __tablename__ = "accounts"

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    email: Mapped[str] = mapped_column(String(254), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(String(160), nullable=False)


class UserSkill(TimestampMixin, Base):
    __tablename__ = "user_skills"
    __table_args__ = (UniqueConstraint("user_id", "skill_name", name="uq_user_skill"),)

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    skill_name: Mapped[str] = mapped_column(String(120), nullable=False)
    level: Mapped[str] = mapped_column(String(24), default="Beginner", nullable=False)
    evidence_type: Mapped[str] = mapped_column(
        String(32), default="CV mention", nullable=False
    )
    confidence: Mapped[str] = mapped_column(String(16), default="Low", nullable=False)
    confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    evidence_note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    linked_project_id: Mapped[str | None] = mapped_column(
        ForeignKey("user_projects.id", ondelete="SET NULL")
    )

    user: Mapped[User] = relationship(back_populates="skills")


class UserProject(TimestampMixin, Base):
    __tablename__ = "user_projects"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    technologies: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    link: Mapped[str | None] = mapped_column(String(500))

    user: Mapped[User] = relationship(back_populates="projects")


class Course(TimestampMixin, Base):
    """Curriculum rows. Only title + year are required (uploads often lack the rest)."""

    __tablename__ = "courses"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(240), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    learning_outcomes: Mapped[str | None] = mapped_column(Text)
    year: Mapped[str] = mapped_column(String(16), nullable=False)
    semester: Mapped[str | None] = mapped_column(String(16))
    source_page: Mapped[str | None] = mapped_column(String(500))

    user: Mapped[User] = relationship(back_populates="courses")
    mappings: Mapped[list[CurriculumMapping]] = relationship(
        back_populates="course", cascade="all, delete-orphan", lazy="selectin"
    )

    @property
    def is_complete(self) -> bool:
        return bool(self.description or self.learning_outcomes)


class AnalysisRun(TimestampMixin, Base):
    """One assessment run. Lets the UI reconnect to the SSE stream after a reload."""

    __tablename__ = "analysis_runs"
    __table_args__ = (
        Index("ix_analysis_runs_user_status", "user_id", "status"),
        Index(
            "uq_active_run_user_kind",
            "user_id",
            "kind",
            unique=True,
            sqlite_where=text("status IN ('queued', 'running')"),
            postgresql_where=text("status IN ('queued', 'running')"),
        ),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    kind: Mapped[str] = mapped_column(String(32), default="full_assessment", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="queued", nullable=False)
    error: Mapped[str | None] = mapped_column(Text)
    result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    events: Mapped[list[RunEvent]] = relationship(
        back_populates="run", cascade="all, delete-orphan"
    )


class RunEvent(Base):
    __tablename__ = "run_events"
    __table_args__ = (
        UniqueConstraint("run_id", "seq", name="uq_run_event_seq"),
        Index("ix_run_events_run_id", "run_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(
        ForeignKey("analysis_runs.id", ondelete="CASCADE"), nullable=False
    )
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    agent: Mapped[str] = mapped_column(String(64), nullable=False)
    stage: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    message: Mapped[str] = mapped_column(Text, default="", nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    run: Mapped[AnalysisRun] = relationship(back_populates="events")


class JobListing(TimestampMixin, Base):
    __tablename__ = "job_listings"
    __table_args__ = (
        Index("ix_job_listings_role_family", "role_family"),
        Index("ix_job_listings_company_title", "company", "title"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    company: Mapped[str] = mapped_column(String(200), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    role_family: Mapped[str] = mapped_column(String(64), nullable=False)
    run_id: Mapped[str | None] = mapped_column(
        ForeignKey("analysis_runs.id", ondelete="SET NULL"), index=True
    )
    location: Mapped[str | None] = mapped_column(String(160))
    search_location: Mapped[str | None] = mapped_column(String(160))
    experience_level: Mapped[str | None] = mapped_column(String(120))
    description: Mapped[str | None] = mapped_column(Text)
    original_url: Mapped[str] = mapped_column(String(700), nullable=False)
    source: Mapped[str] = mapped_column(String(160), default="Live Web Search", nullable=False)
    date_found: Mapped[str | None] = mapped_column(String(32))
    posting_date: Mapped[str | None] = mapped_column(String(32))
    retrieval_status: Mapped[str] = mapped_column(
        String(40), default="Verified active", nullable=False
    )
    from_saved_run: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    company_logo_url: Mapped[str | None] = mapped_column(String(700))
    details_json: Mapped[dict[str, Any] | None] = mapped_column(JSON)

    requirements: Mapped[list[JobRequirement]] = relationship(
        back_populates="job", cascade="all, delete-orphan", lazy="selectin"
    )


class JobRequirement(TimestampMixin, Base):
    __tablename__ = "job_requirements"
    __table_args__ = (
        UniqueConstraint("job_id", "skill_name", name="uq_job_requirement"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    job_id: Mapped[str] = mapped_column(
        ForeignKey("job_listings.id", ondelete="CASCADE"), nullable=False
    )
    skill_name: Mapped[str] = mapped_column(String(120), nullable=False)
    requirement_type: Mapped[str] = mapped_column(
        String(16), default="required", nullable=False
    )
    text_original: Mapped[str | None] = mapped_column(Text)
    canonical_name: Mapped[str | None] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(24), default="skill", nullable=False)
    level_hint: Mapped[str | None] = mapped_column(String(24))
    evidence_quote: Mapped[str | None] = mapped_column(Text)

    job: Mapped[JobListing] = relationship(back_populates="requirements")
    mappings: Mapped[list[CurriculumMapping]] = relationship(
        back_populates="requirement", cascade="all, delete-orphan"
    )


class JobMatch(TimestampMixin, Base):
    saved: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"), nullable=False)
    application_status: Mapped[str] = mapped_column(
        String(24), default="interested", server_default=text("'interested'"), nullable=False
    )
    __tablename__ = "job_matches"
    __table_args__ = (
        UniqueConstraint("user_id", "job_id", name="uq_job_match_user_job"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    job_id: Mapped[str] = mapped_column(
        ForeignKey("job_listings.id", ondelete="CASCADE"), nullable=False
    )
    match_score: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    matched: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    missing: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    unconfirmed: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    ranked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class CurriculumMapping(TimestampMixin, Base):
    __tablename__ = "curriculum_mappings"
    __table_args__ = (
        UniqueConstraint("course_id", "requirement_id", name="uq_curriculum_mapping"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    course_id: Mapped[str] = mapped_column(
        ForeignKey("courses.id", ondelete="CASCADE"), nullable=False
    )
    requirement_id: Mapped[str] = mapped_column(
        ForeignKey("job_requirements.id", ondelete="CASCADE"), nullable=False
    )
    coverage_status: Mapped[str] = mapped_column(String(48), nullable=False)
    confidence: Mapped[str] = mapped_column(String(16), default="Low", nullable=False)
    evidence_excerpt: Mapped[str | None] = mapped_column(Text)

    course: Mapped[Course] = relationship(back_populates="mappings")
    requirement: Mapped[JobRequirement] = relationship(back_populates="mappings")


class SkillGap(TimestampMixin, Base):
    __tablename__ = "skill_gaps"
    __table_args__ = (
        UniqueConstraint("user_id", "job_id", "skill_name", name="uq_skill_gap"),
        Index("ix_skill_gaps_user_job", "user_id", "job_id"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    job_id: Mapped[str] = mapped_column(
        ForeignKey("job_listings.id", ondelete="CASCADE"), nullable=False
    )
    skill_name: Mapped[str] = mapped_column(String(120), nullable=False)
    current_level: Mapped[str] = mapped_column(String(24), default="None", nullable=False)
    target_level: Mapped[str] = mapped_column(
        String(24), default="Beginner", nullable=False
    )
    priority: Mapped[str] = mapped_column(String(16), default="Medium", nullable=False)
    reason: Mapped[str] = mapped_column(Text, default="", nullable=False)
    gap_type: Mapped[str] = mapped_column(String(24), default="learn", nullable=False)
    demand_citation: Mapped[str | None] = mapped_column(String(300))


class Roadmap(TimestampMixin, Base):
    __tablename__ = "roadmaps"
    __table_args__ = (
        UniqueConstraint("user_id", "job_id", "version", name="uq_roadmap_version"),
        Index("ix_roadmaps_user_job_skill", "user_id", "job_id", "skill_name"),
        Index(
            "uq_saved_roadmap_user_job_skill",
            "user_id",
            "job_id",
            "skill_name",
            unique=True,
            sqlite_where=text("saved = 1"),
            postgresql_where=text("saved IS TRUE"),
        ),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    job_id: Mapped[str] = mapped_column(
        ForeignKey("job_listings.id", ondelete="CASCADE"), nullable=False
    )
    # One saved skill roadmap per user + job + skill (enforced in the service).
    skill_name: Mapped[str | None] = mapped_column(String(120))
    gap_id: Mapped[str | None] = mapped_column(
        ForeignKey("skill_gaps.id", ondelete="SET NULL")
    )
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    change_note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    total_hours: Mapped[float | None] = mapped_column()
    hours_per_week: Mapped[float | None] = mapped_column()
    target_date: Mapped[str | None] = mapped_column(String(32))
    saved: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    model: Mapped[str | None] = mapped_column(String(120))
    estimate_source: Mapped[str] = mapped_column(
        String(32), default="llm_estimate", nullable=False
    )
    phase_data: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    capstone_review_json: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    # Per-roadmap learner context (goal, learningStyle, hours, targetDate, focusNote, freeOnly).
    learner_context_json: Mapped[dict[str, Any] | None] = mapped_column(JSON)

    tasks: Mapped[list[RoadmapTask]] = relationship(
        back_populates="roadmap", cascade="all, delete-orphan", lazy="selectin"
    )

    @property
    def learner_context(self) -> dict[str, Any] | None:
        return self.learner_context_json


class RoadmapTask(TimestampMixin, Base):
    __tablename__ = "roadmap_tasks"
    __table_args__ = (Index("ix_roadmap_tasks_roadmap_id", "roadmap_id"),)

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    roadmap_id: Mapped[str] = mapped_column(
        ForeignKey("roadmaps.id", ondelete="CASCADE"), nullable=False
    )
    gap_id: Mapped[str | None] = mapped_column(
        ForeignKey("skill_gaps.id", ondelete="SET NULL")
    )
    prerequisite_gap_id: Mapped[str | None] = mapped_column(
        ForeignKey("skill_gaps.id", ondelete="SET NULL")
    )
    phase: Mapped[str] = mapped_column(String(80), nullable=False)
    order_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    topic: Mapped[str] = mapped_column(Text, default="", nullable=False)
    exercise: Mapped[str] = mapped_column(Text, default="", nullable=False)
    task_type: Mapped[str] = mapped_column(String(24), default="target_skill", nullable=False)
    is_prerequisite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="not_started", nullable=False)
    current_level: Mapped[str | None] = mapped_column(String(24))
    target_level: Mapped[str | None] = mapped_column(String(24))
    priority: Mapped[str | None] = mapped_column(String(16))
    curriculum_status: Mapped[str | None] = mapped_column(String(48))
    objective: Mapped[str] = mapped_column(Text, default="", nullable=False)
    milestone: Mapped[str] = mapped_column(Text, default="", nullable=False)
    advice: Mapped[str] = mapped_column(Text, default="", nullable=False)
    est_duration: Mapped[str | None] = mapped_column(String(48))
    evidence_link: Mapped[str | None] = mapped_column(String(700))
    note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    est_hours: Mapped[float] = mapped_column(default=4.0, nullable=False)
    estimate_source: Mapped[str] = mapped_column(
        String(32), default="llm_estimate", nullable=False
    )
    find_more_used: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    roadmap: Mapped[Roadmap] = relationship(back_populates="tasks")
    links: Mapped[list[LearningLink]] = relationship(
        back_populates="task", cascade="all, delete-orphan", lazy="selectin"
    )


class LearningLink(TimestampMixin, Base):
    __tablename__ = "learning_links"
    __table_args__ = (Index("ix_learning_links_task_id", "task_id"),)

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    task_id: Mapped[str] = mapped_column(
        ForeignKey("roadmap_tasks.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    url: Mapped[str] = mapped_column(String(700), nullable=False)
    provider: Mapped[str | None] = mapped_column(String(160))
    level: Mapped[str | None] = mapped_column(String(32))
    cost: Mapped[str | None] = mapped_column(String(16))
    tier: Mapped[int | None] = mapped_column(Integer)  # legacy, no longer displayed
    kind: Mapped[str | None] = mapped_column(String(24))
    source: Mapped[str | None] = mapped_column(String(40))
    duration: Mapped[str | None] = mapped_column(String(32))
    last_checked: Mapped[str | None] = mapped_column(String(32))
    checked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    task: Mapped[RoadmapTask] = relationship(back_populates="links")


class AgentMemory(TimestampMixin, Base):
    """Long-term and episodic memory for the LangGraph agents.

    Short-term memory lives in the LangGraph checkpointer; this table stores
    durable facts (long_term) and one summary per completed run (episodic).
    """

    __tablename__ = "agent_memory"
    __table_args__ = (
        Index("ix_agent_memory_user_kind", "user_id", "memory_type"),
        Index("ix_agent_memory_run_id", "run_id"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE")
    )
    run_id: Mapped[str | None] = mapped_column(
        ForeignKey("analysis_runs.id", ondelete="CASCADE")
    )
    agent: Mapped[str] = mapped_column(String(64), default="orchestrator", nullable=False)
    memory_type: Mapped[str] = mapped_column(String(24), nullable=False)
    key: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    content: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)


class ExploreRun(TimestampMixin, Base):
    """Career Deep Dive explore run. Anonymous ownership via capability token."""

    __tablename__ = "explore_runs"
    __table_args__ = (
        Index("ix_explore_runs_owner_token_hash", "owner_token_hash"),
        Index("ix_explore_runs_user_id", "user_id"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    owner_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    query: Mapped[str] = mapped_column(String(200), nullable=False)
    normalized_role: Mapped[str] = mapped_column(String(200), nullable=False)
    specialization: Mapped[str | None] = mapped_column(String(200))
    location: Mapped[str] = mapped_column(String(160), nullable=False)
    mode: Mapped[str] = mapped_column(String(16), default="quick", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="queued", nullable=False)
    model: Mapped[str | None] = mapped_column(String(120))
    prompt_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    search_calls: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    llm_calls: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    result: Mapped[dict[str, Any] | None] = mapped_column(JSON, default=None, nullable=True)
    error: Mapped[str | None] = mapped_column(Text)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    facts: Mapped[list[ExploreFact]] = relationship(
        back_populates="run", cascade="all, delete-orphan", lazy="select"
    )
    summaries: Mapped[list[ExploreSummary]] = relationship(
        back_populates="run", cascade="all, delete-orphan", lazy="select"
    )


class ExploreFact(TimestampMixin, Base):
    """Extracted and validated fact from explore run."""

    __tablename__ = "explore_facts"
    __table_args__ = (
        Index("ix_explore_facts_run_id", "run_id"),
        Index("ix_explore_facts_dimension", "run_id", "dimension"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    run_id: Mapped[str] = mapped_column(
        ForeignKey("explore_runs.id", ondelete="CASCADE"), nullable=False
    )
    fact_id: Mapped[str] = mapped_column(String(32), nullable=False)
    dimension: Mapped[str] = mapped_column(String(8), nullable=False)
    claim: Mapped[str] = mapped_column(Text, nullable=False)
    value_num_min: Mapped[int | None] = mapped_column(Integer)
    value_num_max: Mapped[int | None] = mapped_column(Integer)
    value_text: Mapped[str | None] = mapped_column(Text)
    unit: Mapped[str | None] = mapped_column(String(80))
    period: Mapped[str | None] = mapped_column(String(80))
    seniority: Mapped[str | None] = mapped_column(String(80))
    year: Mapped[int | None] = mapped_column(Integer)
    geography: Mapped[str] = mapped_column(String(160), nullable=False)
    source_url: Mapped[str] = mapped_column(String(700), nullable=False)
    source_domain: Mapped[str] = mapped_column(String(200), nullable=False)
    source_tier: Mapped[int] = mapped_column(Integer, nullable=False)
    quote: Mapped[str] = mapped_column(Text, nullable=False)
    retrieved_at: Mapped[str] = mapped_column(String(32), nullable=False)
    validation_status: Mapped[str] = mapped_column(String(32), default="valid", nullable=False)
    flags: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)

    run: Mapped[ExploreRun] = relationship(back_populates="facts")


class ExploreSummary(TimestampMixin, Base):
    """Synthesized text summary for one dimension of an explore run."""

    __tablename__ = "explore_summaries"
    __table_args__ = (
        UniqueConstraint("run_id", "dimension", name="uq_explore_summary"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    run_id: Mapped[str] = mapped_column(
        ForeignKey("explore_runs.id", ondelete="CASCADE"), nullable=False
    )
    dimension: Mapped[str] = mapped_column(String(8), nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    fact_ids: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    confidence: Mapped[str] = mapped_column(String(16), default="medium", nullable=False)

    run: Mapped[ExploreRun] = relationship(back_populates="summaries")


class SkillAlias(TimestampMixin, Base):
    """Cached LLM normalisation of a term to a canonical skill name."""

    __tablename__ = "skill_aliases"
    __table_args__ = (
        UniqueConstraint(
            "term", "prompt_version", "model", name="uq_skill_alias_term_version_model"
        ),
        Index("ix_skill_aliases_term", "term"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    term: Mapped[str] = mapped_column(String(160), nullable=False)
    canonical_name: Mapped[str] = mapped_column(String(160), nullable=False)
    prompt_version: Mapped[str] = mapped_column(String(32), nullable=False)
    model: Mapped[str] = mapped_column(String(80), nullable=False)
    confidence: Mapped[str] = mapped_column(String(16), default="low", nullable=False)


class SerpApiCache(TimestampMixin, Base):
    """Global privacy-safe cache of SerpApi job searches (keyed without user/CV data)."""

    __tablename__ = "serpapi_cache"
    __table_args__ = (
        Index("ix_serpapi_cache_expires", "expires_at"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    cache_key: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    engine: Mapped[str] = mapped_column(String(32), nullable=False)
    query_norm: Mapped[str] = mapped_column(String(200), nullable=False)
    location_norm: Mapped[str] = mapped_column(String(160), nullable=False)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    is_empty: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    retrieved_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class SerpApiCreditLedger(Base):
    """Per-call credit & telemetry ledger for SerpApi budget guard and tuning."""

    __tablename__ = "serpapi_credit_ledger"
    __table_args__ = (
        Index("ix_serpapi_ledger_month", "billing_month"),
        Index("ix_serpapi_ledger_user_created", "user_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    billing_month: Mapped[str] = mapped_column(String(7), nullable=False)
    engine: Mapped[str] = mapped_column(String(32), nullable=False)
    user_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    credits: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    cache_hit: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    results_full: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    results_partial: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    results_minimal: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    duplicates_removed: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )


class RequirementExtractionCache(TimestampMixin, Base):
    """7-day cache for LLM job requirement extraction keyed by posting fingerprint."""

    __tablename__ = "requirement_extraction_cache"
    __table_args__ = (
        Index("ix_req_extract_cache_expires", "expires_at"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    fingerprint: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    requirements_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, default=list, nullable=False
    )
    model: Mapped[str] = mapped_column(String(80), nullable=False)
    prompt_version: Mapped[str] = mapped_column(String(32), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class ShareWallPost(TimestampMixin, Base):
    """Public profile card posted from the Plotos Share Wall in the 3D world."""

    __tablename__ = "share_wall_posts"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    headline: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    university: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    major: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    linkedin_url: Mapped[str | None] = mapped_column(String(700))
    portfolio_url: Mapped[str | None] = mapped_column(String(700))
    skills: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    achievement: Mapped[str] = mapped_column(Text, default="", nullable=False)
