from datetime import datetime
from typing import Literal

from pydantic import AliasChoices, Field

from app.schemas.common import CamelModel

StudyStatus = Literal["studying", "graduated"]
StudyYear = Literal[
    "Year 1", "Year 2", "Year 3", "Year 4", "Year 5", "Year 6", "Year 7", "Year 8"
]
SkillLevel = Literal["Beginner", "Intermediate", "Advanced"]
EvidenceType = Literal["CV mention", "Project evidence", "Self-assessed"]
ConfidenceLevel = Literal["Low", "Medium", "High"]
# Open label: any discipline or user-defined role family is accepted.
RoleFamily = str


class SkillIn(CamelModel):
    skill_name: str = Field(
        min_length=1,
        max_length=120,
        validation_alias=AliasChoices("skill_name", "skillName", "name"),
    )
    level: SkillLevel = "Beginner"
    evidence_type: EvidenceType = "CV mention"
    confidence: ConfidenceLevel | None = None
    confirmed: bool = False
    evidence_note: str = ""
    linked_project_id: str | None = None


class ProjectIn(CamelModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    technologies: list[str] = Field(default_factory=list)
    link: str | None = None


class CourseIn(CamelModel):
    name: str = Field(
        min_length=1,
        max_length=240,
        validation_alias=AliasChoices("name", "courseName", "course_name"),
    )
    description: str | None = None
    learning_outcomes: str | None = None
    year: StudyYear
    semester: str | None = None
    source_page: str | None = None


class UserCreate(CamelModel):
    name: str = Field(min_length=1, max_length=160)
    education: str | None = None
    study_status: StudyStatus = "studying"
    current_year: StudyYear | None = "Year 3"
    graduation_date: str | None = None
    target_role: str | None = None
    location_preference: str | None = Field(default=None, max_length=160)
    role_family: RoleFamily = Field(default="ai-ml", max_length=64)
    skills: list[SkillIn] = Field(default_factory=list)
    projects: list[ProjectIn] = Field(default_factory=list)
    courses: list[CourseIn] = Field(default_factory=list)


class UserUpdate(CamelModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    education: str | None = None
    study_status: StudyStatus | None = None
    current_year: StudyYear | None = None
    graduation_date: str | None = None
    target_role: str | None = None
    location_preference: str | None = Field(default=None, max_length=160)
    role_family: RoleFamily | None = Field(default=None, max_length=64)


class SkillRead(CamelModel):
    id: str
    skill_name: str
    level: str
    evidence_type: str
    confidence: str
    confirmed: bool
    evidence_note: str
    linked_project_id: str | None = None


class ProjectRead(CamelModel):
    id: str
    name: str
    description: str
    technologies: list[str]
    link: str | None = None


class CourseRead(CamelModel):
    id: str
    name: str
    description: str | None = None
    learning_outcomes: str | None = None
    year: str
    semester: str | None = None
    source_page: str | None = None


LearningStylePref = Literal["video", "docs", "hands_on", "interactive"]


class LearnerPreferences(CamelModel):
    """User-level roadmap preferences remembered across roadmaps (PRD v7.1)."""

    learning_style: list[LearningStylePref] = Field(default_factory=list)
    free_only: bool = True


class LearnerPreferencesUpdate(CamelModel):
    learning_style: list[LearningStylePref] = Field(default_factory=list, max_length=2)
    free_only: bool = True


class UserRead(CamelModel):
    id: str
    name: str
    education: str | None = None
    study_status: str
    current_year: str | None = None
    graduation_date: str | None = None
    target_role: str | None = None
    location_preference: str | None = None
    role_family: str = "ai-ml"
    selected_job_id: str | None = None
    profile_confirmed_at: datetime | None = None
    curriculum_confirmed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    skills: list[SkillRead] = Field(default_factory=list)
    projects: list[ProjectRead] = Field(default_factory=list)
    courses: list[CourseRead] = Field(default_factory=list)
    learner_preferences: LearnerPreferences | None = None


class UserSessionRead(UserRead):
    """Profile response plus its one-time anonymous session credential."""

    access_token: str


class SkillsReplace(CamelModel):
    skills: list[SkillIn] = Field(default_factory=list)


class CoursesReplace(CamelModel):
    courses: list[CourseIn] = Field(default_factory=list)


class ProjectsReplace(CamelModel):
    projects: list[ProjectIn] = Field(default_factory=list)


class ConfirmRequest(CamelModel):
    profile: bool = True
    curriculum: bool = False


class ConfirmedRead(CamelModel):
    user_id: str
    profile_confirmed_at: datetime | None = None
    curriculum_confirmed_at: datetime | None = None


class TargetJobRequest(CamelModel):
    job_id: str


class TargetRoleRequest(CamelModel):
    """Free target role or an open role-family label, plus a location."""

    target_role: str | None = Field(default=None, max_length=160)
    role_family: RoleFamily | None = Field(default=None, max_length=64)
    location_preference: str = Field(min_length=1, max_length=160)
    start_assessment: bool = True
    search_mode: Literal["standard", "freelance"] = "standard"


class ReassessRequest(CamelModel):
    role_family: RoleFamily | None = Field(default=None, max_length=64)
    location_preference: str | None = Field(default=None, max_length=160)


class CvDeletionResult(CamelModel):
    user_id: str
    cv_stored: bool = False
    removed_skills: list[str] = Field(default_factory=list)
    removed_projects: int = 0
    kept_courses: int = 0
