from fastapi import APIRouter, Depends, HTTPException, Request, status
from app.core.auth import create_access_token
from app.core.config import get_settings
from app.core.rate_limit import enforce_rate_limit
from sqlalchemy.orm import Session

from app.db.base import get_db
from app.db.models import AnalysisRun, Course, User, UserProject, UserSkill, utcnow
from app.schemas.runs import RunRead
from app.schemas.users import (
    ConfirmRequest,
    ConfirmedRead,
    CourseIn,
    CourseRead,
    CoursesReplace,
    CvDeletionResult,
    LearnerPreferences,
    LearnerPreferencesUpdate,
    ProjectIn,
    ProjectRead,
    ProjectsReplace,
    ReassessRequest,
    SkillIn,
    SkillRead,
    SkillsReplace,
    TargetRoleRequest,
    UserCreate,
    UserRead,
    UserUpdate,
    UserSessionRead,
)
from app.services.run_start import start_run

router = APIRouter(prefix="/users", tags=["users"])


def derive_confidence(skill: SkillIn) -> str:
    """Same rule as the frontend: evidence type and confirmation decide confidence."""
    if skill.confidence:
        return skill.confidence
    if skill.evidence_type == "Project evidence" and skill.linked_project_id:
        return "High"
    if skill.confirmed or skill.evidence_type == "Self-assessed":
        return "Medium"
    return "Low"


def _dedupe_skills(skills: list[SkillIn]) -> list[SkillIn]:
    seen: set[str] = set()
    unique: list[SkillIn] = []
    for skill in skills:
        key = skill.skill_name.strip().lower()
        if key and key not in seen:
            seen.add(key)
            unique.append(skill)
    return unique


def _build_skill(skill: SkillIn) -> UserSkill:
    return UserSkill(
        skill_name=skill.skill_name.strip(),
        level=skill.level,
        evidence_type=skill.evidence_type,
        confidence=derive_confidence(skill),
        confirmed=skill.confirmed,
        evidence_note=skill.evidence_note,
        linked_project_id=skill.linked_project_id,
    )


def _build_course(course: CourseIn) -> Course:
    return Course(
        name=course.name.strip(),
        description=course.description,
        learning_outcomes=course.learning_outcomes,
        year=course.year,
        semester=course.semester,
        source_page=course.source_page,
    )


def _get_user_or_404(db: Session, user_id: str) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return user


def _enforce_create_user_rate_limit(request: Request) -> None:
    enforce_rate_limit(
        request,
        bucket="create_user",
        limit_per_minute=get_settings().public_rate_limit_per_minute,
    )


@router.post("", response_model=UserSessionRead, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreate,
    db: Session = Depends(get_db),
    _rate_limit: None = Depends(_enforce_create_user_rate_limit),
) -> User:
    from app.services.search import canonical_role_family

    access_token, token_hash = create_access_token()
    user = User(
        name=payload.name.strip(),
        education=payload.education,
        study_status=payload.study_status,
        current_year=payload.current_year if payload.study_status == "studying" else None,
        graduation_date=payload.graduation_date,
        target_role=payload.target_role,
        location_preference=payload.location_preference,
        role_family=canonical_role_family(payload.role_family, payload.target_role),
        auth_token_hash=token_hash,
    )
    user.projects = [
        UserProject(
            name=project.name,
            description=project.description,
            technologies=project.technologies,
            link=project.link,
        )
        for project in payload.projects
    ]
    user.skills = [_build_skill(skill) for skill in _dedupe_skills(payload.skills)]
    user.courses = [_build_course(course) for course in payload.courses]

    db.add(user)
    db.commit()
    db.refresh(user)
    # This transient attribute is serialized by UserSessionRead, never mapped
    # to a database column. Only the SHA-256 digest is persisted.
    user.access_token = access_token
    return user


@router.get("/{user_id}", response_model=UserRead)
def get_user(user_id: str, db: Session = Depends(get_db)) -> User:
    return _get_user_or_404(db, user_id)


@router.patch("/{user_id}", response_model=UserRead)
def update_user(
    user_id: str, payload: UserUpdate, db: Session = Depends(get_db)
) -> User:
    user = _get_user_or_404(db, user_id)
    updates = payload.model_dump(exclude_unset=True)
    for field, value in updates.items():
        setattr(user, field, value)
    if user.study_status == "graduated":
        user.current_year = None
    db.commit()
    db.refresh(user)
    return user


@router.put("/{user_id}/learner-preferences", response_model=LearnerPreferences)
def update_learner_preferences(
    user_id: str, payload: LearnerPreferencesUpdate, db: Session = Depends(get_db)
) -> LearnerPreferences:
    """Remember roadmap intake preferences at user level (PRD v7.1 §7.6.6)."""
    user = _get_user_or_404(db, user_id)
    preferences = {
        "learningStyle": list(dict.fromkeys(payload.learning_style))[:2],
        "freeOnly": payload.free_only,
    }
    user.learner_preferences_json = preferences
    db.commit()
    db.refresh(user)
    return LearnerPreferences.model_validate(preferences)


@router.post("/{user_id}/confirm", response_model=ConfirmedRead)
def confirm_profile(
    user_id: str, payload: ConfirmRequest, db: Session = Depends(get_db)
) -> ConfirmedRead:
    user = _get_user_or_404(db, user_id)
    if payload.profile:
        if not user.skills:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Add at least one skill before confirming the profile.",
            )
        user.profile_confirmed_at = utcnow()
    if payload.curriculum:
        user.curriculum_confirmed_at = utcnow()
    db.commit()
    db.refresh(user)
    return ConfirmedRead(
        user_id=user.id,
        profile_confirmed_at=user.profile_confirmed_at,
        curriculum_confirmed_at=user.curriculum_confirmed_at,
    )


@router.put("/{user_id}/projects", response_model=list[ProjectRead])
def replace_projects(
    user_id: str, payload: ProjectsReplace, db: Session = Depends(get_db)
) -> list[UserProject]:
    user = _get_user_or_404(db, user_id)
    user.projects = [
        UserProject(
            name=project.name,
            description=project.description,
            technologies=project.technologies,
            link=project.link,
        )
        for project in payload.projects
    ]
    db.commit()
    db.refresh(user)
    return user.projects


@router.put("/{user_id}/skills", response_model=list[SkillRead])
def replace_skills(
    user_id: str, payload: SkillsReplace, db: Session = Depends(get_db)
) -> list[UserSkill]:
    user = _get_user_or_404(db, user_id)
    user.skills.clear()
    db.flush()
    user.skills = [_build_skill(skill) for skill in _dedupe_skills(payload.skills)]
    db.commit()
    db.refresh(user)
    return user.skills


@router.put("/{user_id}/courses", response_model=list[CourseRead])
def replace_courses(
    user_id: str, payload: CoursesReplace, db: Session = Depends(get_db)
) -> list[Course]:
    user = _get_user_or_404(db, user_id)
    user.courses = [_build_course(course) for course in payload.courses]
    db.commit()
    db.refresh(user)
    return user.courses


@router.post("/{user_id}/target-role", response_model=RunRead | None)
async def set_target_role(
    user_id: str, payload: TargetRoleRequest, db: Session = Depends(get_db)
) -> AnalysisRun | None:
    """Save a free target role (or open role-family label) plus a location.

    A full assessment is queued unless ``startAssessment`` is false.
    """
    user = _get_user_or_404(db, user_id)
    if payload.target_role is not None:
        user.target_role = payload.target_role.strip() or None
    if payload.role_family is not None:
        from app.services.search import canonical_role_family

        user.role_family = canonical_role_family(payload.role_family, payload.target_role)
    user.location_preference = payload.location_preference.strip()
    db.commit()
    db.refresh(user)

    if not payload.start_assessment:
        return None
    return start_run(db, user, "full_assessment", search_mode=payload.search_mode)


@router.post("/{user_id}/reassess", response_model=RunRead)
async def reassess(
    user_id: str, payload: ReassessRequest, db: Session = Depends(get_db)
) -> AnalysisRun:
    """Re-run discovery for the saved target role/location and flag new postings."""
    user = _get_user_or_404(db, user_id)
    if payload.role_family is not None:
        from app.services.search import canonical_role_family

        user.role_family = canonical_role_family(payload.role_family, user.target_role)
    if payload.location_preference is not None:
        user.location_preference = payload.location_preference.strip()
    db.commit()
    db.refresh(user)
    return start_run(db, user, "reassess", require_profile=False)


@router.delete("/{user_id}/cv", response_model=CvDeletionResult)
def delete_cv_data(
    user_id: str,
    scope: str = "cv",
    db: Session = Depends(get_db),
) -> CvDeletionResult:
    """Delete CV-derived data after a session or on request, keeping courses."""
    user = _get_user_or_404(db, user_id)
    removed_skills: list[str] = []
    removed_projects = 0

    if scope.strip().lower() == "all":
        removed_skills = [skill.skill_name for skill in user.skills]
        removed_projects = len(user.projects)
        user.skills = []
        user.projects = []
        user.education = None
        user.profile_confirmed_at = None
    else:
        kept_skills: list[UserSkill] = []
        for skill in user.skills:
            if skill.evidence_type == "CV mention" and not skill.confirmed:
                removed_skills.append(skill.skill_name)
            else:
                kept_skills.append(skill)
        user.skills = kept_skills

    kept_courses = len(user.courses)
    db.commit()
    return CvDeletionResult(
        user_id=user.id,
        cv_stored=False,
        removed_skills=removed_skills,
        removed_projects=removed_projects,
        kept_courses=kept_courses,
    )
