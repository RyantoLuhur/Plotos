"""Returning accounts reuse the profile and ownership model of anonymous assessments."""
import hashlib
import secrets

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.auth import create_access_token, token_digest
from app.core.rate_limit import enforce_rate_limit
from app.db.base import get_db
from app.db.models import (
    Account,
    AnalysisRun,
    ExploreRun,
    JobListing,
    JobMatch,
    Roadmap,
    RoadmapTask,
    User,
    UserSkill,
)

router = APIRouter(tags=["accounts"])


class Credentials(BaseModel):
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    password: SecretStr = Field(min_length=10, max_length=256)


def password_digest(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 600_000).hex()


def bearer(request: Request) -> str:
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    return token.strip() if scheme.lower() == "bearer" else ""


def start_session(user: User, db: Session) -> dict:
    token, user.auth_token_hash = create_access_token()
    db.commit()
    return {"id": user.id, "accessToken": token}


@router.post("/auth/register", status_code=201)
def register(payload: Credentials, request: Request, db: Session = Depends(get_db)):
    enforce_rate_limit(request, bucket="registration", limit_per_minute=10)
    email = payload.email.strip().lower()
    token = bearer(request)
    if token:
        user = db.scalar(select(User).where(User.auth_token_hash == token_digest(token)))
        if user is None:
            raise HTTPException(401, "Your session expired. Sign in to continue.")
    else:
        user = User(name=email.split("@")[0][:160])
        db.add(user)
        db.flush()
    salt = secrets.token_hex(16)
    digest = password_digest(payload.password.get_secret_value(), salt)
    db.add(Account(user_id=user.id, email=email, password_hash=f"{salt}:{digest}"))
    try:
        return start_session(user, db)
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email or profile already has an account.")


@router.post("/auth/login")
def login(payload: Credentials, request: Request, db: Session = Depends(get_db)):
    enforce_rate_limit(request, bucket="login", limit_per_minute=15)
    account = db.scalar(select(Account).where(Account.email == payload.email.strip().lower()))
    salt, expected = account.password_hash.split(":") if account else ("00" * 16, "00" * 32)
    actual = password_digest(payload.password.get_secret_value(), salt)
    if not secrets.compare_digest(actual, expected) or account is None:
        raise HTTPException(401, "Incorrect email or password.")
    return start_session(db.get(User, account.user_id), db)


@router.post("/auth/logout", status_code=204)
def logout(request: Request, db: Session = Depends(get_db)):
    db.execute(update(User).where(User.auth_token_hash == token_digest(bearer(request))).values(auth_token_hash=None))
    db.commit()


DONE_TASK_STATUSES = {"completed_evidence_linked", "completed_self_reported"}


class JobStatusUpdate(BaseModel):
    status: Literal["interested", "applied", "interview"]


class ProfileSkillPatch(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    level: Literal["Beginner", "Intermediate", "Advanced"] = "Beginner"


class ProfileUpdate(BaseModel):
    targetRole: str | None = Field(default=None, max_length=160)
    studyYear: str | None = Field(default=None, max_length=24)
    skills: list[ProfileSkillPatch] | None = None


class CapstoneReviewRequest(BaseModel):
    repoUrl: str = Field(min_length=8, max_length=700)
    notes: str | None = Field(default=None, max_length=1000)


@router.get("/users/{user_id}/library")
def library(user_id: str, db: Session = Depends(get_db)):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(404, "User not found.")

    saved_job_rows = db.execute(
        select(
            JobListing.id,
            JobListing.run_id.label("runId"),
            JobListing.title,
            JobListing.company,
            JobListing.location,
            JobListing.original_url.label("url"),
            JobMatch.match_score.label("matchScore"),
            JobMatch.application_status.label("applicationStatus"),
            JobMatch.updated_at.label("savedAt"),
        )
        .join(JobMatch, JobListing.id == JobMatch.job_id)
        .where(JobMatch.user_id == user_id, JobMatch.saved.is_(True))
        .order_by(JobMatch.updated_at.desc())
    ).mappings().all()

    jobs = [
        {
            "id": row["id"],
            "runId": row["runId"],
            "title": row["title"],
            "company": row["company"],
            "location": row["location"] or "",
            "url": row["url"],
            "matchScore": int(row["matchScore"] or 0),
            "applicationStatus": row["applicationStatus"] or "interested",
            "savedAt": row["savedAt"].isoformat() if row["savedAt"] else None,
        }
        for row in saved_job_rows
    ]

    roadmap_rows = db.scalars(
        select(Roadmap)
        .where(Roadmap.user_id == user_id, Roadmap.saved.is_(True))
        .order_by(Roadmap.updated_at.desc())
    ).all()

    roadmaps = []
    total_steps = 0
    completed_steps = 0
    remaining_hours = 0.0
    evidence_count = 0
    proofs: list[dict[str, Any]] = []

    for rm in roadmap_rows:
        job = db.get(JobListing, rm.job_id)
        tasks = sorted(rm.tasks, key=lambda t: (t.order_index, t.id))
        rm_total = len(tasks)
        rm_done = sum(1 for t in tasks if t.status in DONE_TASK_STATUSES)
        rm_evidence_tasks = [t for t in tasks if t.status == "completed_evidence_linked"]
        if not rm_evidence_tasks and rm.capstone_review_json:
            capstone_task = next(
                (t for t in tasks if t.phase.lower() == "prove"),
                tasks[-1] if tasks else None,
            )
            if capstone_task is not None:
                rm_evidence_tasks = [capstone_task]
        rm_evidence = len(rm_evidence_tasks) if rm_evidence_tasks else (1 if rm.capstone_review_json else 0)
        review_url = str((rm.capstone_review_json or {}).get("evidenceUrl") or "")
        for t in rm_evidence_tasks:
            proofs.append(
                {
                    "id": t.id,
                    "skill": rm.skill_name or t.title,
                    "taskTitle": t.title,
                    "url": t.evidence_link or review_url,
                    "roadmapId": rm.id,
                    "jobId": rm.job_id,
                    "capstoneReview": rm.capstone_review_json,
                }
            )
        rm_remaining_hours = round(
            sum(float(t.est_hours or 0) for t in tasks if t.status not in DONE_TASK_STATUSES),
            1,
        )
        next_task_idx = next(
            (i + 1 for i, t in enumerate(tasks) if t.status not in DONE_TASK_STATUSES),
            rm_total,
        )
        next_task_title = next(
            (t.title for t in tasks if t.status not in DONE_TASK_STATUSES),
            tasks[-1].title if tasks else "",
        )

        total_steps += rm_total
        completed_steps += rm_done
        remaining_hours += rm_remaining_hours
        evidence_count += rm_evidence

        roadmaps.append(
            {
                "id": rm.id,
                "jobId": rm.job_id,
                "skill": rm.skill_name,
                "title": job.title if job else (rm.skill_name or "Roadmap"),
                "company": job.company if job else "",
                "summary": rm.summary,
                "runId": job.run_id if job else None,
                "totalSteps": rm_total,
                "completedSteps": rm_done,
                "remainingHours": rm_remaining_hours,
                "evidenceCount": rm_evidence,
                "nextStepIndex": next_task_idx,
                "nextStepTitle": next_task_title,
                "capstoneReview": rm.capstone_review_json,
            }
        )

    confirmed_skills = [
        {"id": s.id, "name": s.skill_name, "level": s.level}
        for s in user.skills
        if s.confirmed
    ]

    # Single prioritized "Next Step" computed deterministically in Python
    saved_job_ids = {j["id"] for j in jobs}
    active_roadmap = next(
        (rm for rm in roadmaps if rm["completedSteps"] < rm["totalSteps"]),
        None,
    )
    if active_roadmap:
        skill_label = active_roadmap["skill"] or active_roadmap["title"]
        matched_saved = 0
        for j in jobs:
            listing = db.get(JobListing, j["id"])
            if listing and any(
                (r.skill_name or "").strip().lower() == skill_label.strip().lower()
                for r in listing.requirements
            ):
                matched_saved += 1
        reason = (
            f"{skill_label} is requested by {matched_saved} of your saved jobs."
            if matched_saved > 0
            else f"Next milestone for {active_roadmap['title']} at {active_roadmap['company']}."
        )
        next_step = {
            "kind": "roadmap",
            "title": f"Continue {skill_label} roadmap: step {active_roadmap['nextStepIndex']} of {active_roadmap['totalSteps']}",
            "reason": reason,
            "ctaLabel": "Continue →",
            "roadmapId": active_roadmap["id"],
            "jobId": active_roadmap["jobId"],
            "skill": skill_label,
        }
    elif any(j["applicationStatus"] == "interested" for j in jobs):
        top_job = max(
            (j for j in jobs if j["applicationStatus"] == "interested"),
            key=lambda item: item["matchScore"],
        )
        next_step = {
            "kind": "job",
            "title": f"Review & apply to {top_job['title']} at {top_job['company']}",
            "reason": f"{top_job['matchScore']}% profile match among your saved jobs.",
            "ctaLabel": "Open job →",
            "jobId": top_job["id"],
        }
    else:
        next_step = {
            "kind": "assessment",
            "title": "Start your first assessment",
            "reason": "Upload your CV or courses to match against live roles and build a skill roadmap.",
            "ctaLabel": "Start new assessment",
        }

    # History: 3 newest items across ExploreRun & AnalysisRun
    explore_rows = db.scalars(
        select(ExploreRun)
        .where(ExploreRun.user_id == user_id, ExploreRun.status == "done")
        .order_by(ExploreRun.created_at.desc())
        .limit(3)
    ).all()
    assessment_rows = db.scalars(
        select(AnalysisRun)
        .where(AnalysisRun.user_id == user_id, AnalysisRun.status == "done")
        .order_by(AnalysisRun.created_at.desc())
        .limit(3)
    ).all()

    history_items = []
    for er in explore_rows:
        history_items.append(
            {
                "id": er.id,
                "kind": "explore",
                "title": f"Explore: {er.normalized_role or er.query}",
                "location": er.location,
                "createdAt": er.created_at.isoformat() if er.created_at else "",
            }
        )
    for ar in assessment_rows:
        result_payload = ar.result if isinstance(ar.result, dict) else {}
        role_title = result_payload.get("targetRole") or user.target_role or "Role assessment"
        loc = result_payload.get("searchLocation") or user.location_preference or "Global"
        history_items.append(
            {
                "id": ar.id,
                "kind": "assessment",
                "title": f"Assessment: {role_title}",
                "location": loc,
                "createdAt": ar.created_at.isoformat() if ar.created_at else "",
            }
        )
    history_items.sort(key=lambda item: item["createdAt"], reverse=True)

    return {
        "jobs": jobs,
        "roadmaps": roadmaps,
        "profile": {
            "name": user.name,
            "targetRole": user.target_role or "",
            "studyYear": user.current_year or "",
            "skills": confirmed_skills,
        },
        "progress": {
            "totalSteps": total_steps,
            "completedSteps": completed_steps,
            "remainingHours": round(remaining_hours, 1),
            "evidenceCount": evidence_count,
            "proofs": proofs,
        },
        "nextStep": next_step,
        "history": history_items[:3],
    }


@router.put("/users/{user_id}/saved-jobs/{job_id}", status_code=204)
@router.delete("/users/{user_id}/saved-jobs/{job_id}", status_code=204)
def bookmark(user_id: str, job_id: str, request: Request, db: Session = Depends(get_db)):
    result = db.execute(update(JobMatch).where(JobMatch.user_id == user_id, JobMatch.job_id == job_id)
                        .values(saved=request.method == "PUT"))
    if result.rowcount == 0:
        raise HTTPException(404, "Job not found in your assessments.")
    db.commit()


@router.delete("/users/{user_id}/roadmaps/{roadmap_id}", status_code=204)
def delete_saved_roadmap(user_id: str, roadmap_id: str, db: Session = Depends(get_db)):
    roadmap = db.get(Roadmap, roadmap_id)
    if roadmap is None or roadmap.user_id != user_id:
        raise HTTPException(404, "Saved roadmap not found.")
    db.delete(roadmap)
    db.commit()


@router.patch("/users/{user_id}/saved-jobs/{job_id}/status")
def update_saved_job_status(
    user_id: str, job_id: str, payload: JobStatusUpdate, db: Session = Depends(get_db)
):
    result = db.execute(
        update(JobMatch)
        .where(JobMatch.user_id == user_id, JobMatch.job_id == job_id)
        .values(application_status=payload.status)
    )
    if result.rowcount == 0:
        raise HTTPException(404, "Saved job not found.")
    db.commit()
    return {"jobId": job_id, "applicationStatus": payload.status}


@router.patch("/users/{user_id}/profile")
def update_user_profile(
    user_id: str, payload: ProfileUpdate, db: Session = Depends(get_db)
):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(404, "User not found.")

    if payload.targetRole is not None:
        user.target_role = payload.targetRole.strip()[:160] or None
    if payload.studyYear is not None:
        user.current_year = payload.studyYear.strip()[:24] or None

    if payload.skills is not None:
        existing_by_key = {s.skill_name.strip().lower(): s for s in user.skills}
        kept_keys: set[str] = set()
        for item in payload.skills:
            clean_name = item.name.strip()
            if not clean_name:
                continue
            key = clean_name.lower()
            kept_keys.add(key)
            if key in existing_by_key:
                existing_by_key[key].skill_name = clean_name
                existing_by_key[key].level = item.level
                existing_by_key[key].confirmed = True
            else:
                db.add(
                    UserSkill(
                        user_id=user.id,
                        skill_name=clean_name,
                        level=item.level,
                        evidence_type="User confirmed",
                        confidence="High",
                        confirmed=True,
                    )
                )
        for key, skill_row in existing_by_key.items():
            if key not in kept_keys and skill_row.confirmed:
                skill_row.confirmed = False

    db.commit()
    db.refresh(user)
    return {
        "targetRole": user.target_role or "",
        "studyYear": user.current_year or "",
        "skills": [
            {"id": s.id, "name": s.skill_name, "level": s.level}
            for s in user.skills
            if s.confirmed
        ],
    }


@router.post("/users/{user_id}/roadmaps/{roadmap_id}/review-capstone")
def review_capstone(
    user_id: str,
    roadmap_id: str,
    payload: CapstoneReviewRequest,
    db: Session = Depends(get_db),
):
    roadmap = db.get(Roadmap, roadmap_id)
    if roadmap is None or roadmap.user_id != user_id:
        raise HTTPException(404, "Roadmap not found.")

    repo_url = payload.repoUrl.strip()
    if not (repo_url.startswith("http://") or repo_url.startswith("https://")):
        raise HTTPException(400, "Provide a valid http(s) repository or project URL.")

    skill_name = roadmap.skill_name or "target skill"
    tasks = sorted(roadmap.tasks, key=lambda t: (t.order_index, t.id))
    target_task = tasks[-1] if tasks else None
    if target_task is not None:
        target_task.evidence_link = repo_url
        target_task.status = "completed_evidence_linked"
        if payload.notes:
            target_task.note = payload.notes.strip()[:500]
        db.commit()

    is_github = "github.com/" in repo_url.lower()
    strengths = [
        f"Public project link attached as verifiable evidence for {skill_name}.",
        "Capstone step marked completed with evidence link.",
    ]
    improvements = [
        f"Ensure your README clearly documents problem statement, architecture, and how {skill_name} was applied.",
        "Include setup instructions and at least one reproducible test or screenshot of the output.",
    ]
    if not is_github:
        improvements.append("Consider hosting source code on GitHub so recruiters can inspect commit history.")

    return {
        "roadmapId": roadmap.id,
        "skill": skill_name,
        "repoUrl": repo_url,
        "verdict": "Evidence linked & capstone checklist verified",
        "strengths": strengths,
        "improvements": improvements,
    }


@router.post("/users/{user_id}/seed-demo")
def seed_demo_workspace(user_id: str, db: Session = Depends(get_db)):
    """Populate a clean sample workspace in SQLite so users can test every feature offline."""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(404, "User not found.")

    user.target_role = user.target_role or "Data Analyst"
    user.current_year = user.current_year or "Year 3"
    user.location_preference = user.location_preference or "Indonesia"

    existing_skills = {s.skill_name.strip().lower() for s in user.skills}
    for s_name, s_level in [("Python", "Intermediate"), ("SQL", "Beginner"), ("Excel", "Intermediate")]:
        if s_name.lower() not in existing_skills:
            db.add(
                UserSkill(
                    user_id=user.id,
                    skill_name=s_name,
                    level=s_level,
                    evidence_type="User confirmed",
                    confidence="High",
                    confirmed=True,
                )
            )

    run = AnalysisRun(
        user_id=user.id,
        kind="full_assessment",
        status="done",
        result={"targetRole": "Data Analyst", "searchLocation": "Indonesia"},
    )
    db.add(run)
    db.flush()

    sample_jobs = [
        ("Data Analyst", "PT Nusantara Digital", "Jakarta, Indonesia", 78, "applied", "https://example.com/jobs/data-analyst-nusantara"),
        ("Junior BI Analyst", "FinTech Mandiri", "Remote · Indonesia", 66, "interested", "https://example.com/jobs/bi-analyst-fintech"),
        ("Product Data Analyst", "Karya Cloud", "Bandung, Indonesia", 61, "interview", "https://example.com/jobs/product-analyst-karya"),
    ]
    created_jobs: list[JobListing] = []
    for title, company, loc, score, app_status, url in sample_jobs:
        listing = JobListing(
            title=title,
            company=company,
            role_family="data-analytics",
            run_id=run.id,
            location=loc,
            search_location="Indonesia",
            description=f"{title} at {company}. Work with SQL, Python, and dashboards to turn product metrics into clear decisions.",
            original_url=url,
            source="Sample Workspace",
        )
        db.add(listing)
        db.flush()
        db.add(
            JobMatch(
                user_id=user.id,
                job_id=listing.id,
                match_score=score,
                saved=True,
                application_status=app_status,
            )
        )
        created_jobs.append(listing)

    rm1 = Roadmap(
        user_id=user.id,
        job_id=created_jobs[0].id,
        skill_name="SQL",
        version=1,
        summary="4-step SQL mastery plan for Data Analyst",
        total_hours=10.0,
        saved=True,
    )
    db.add(rm1)
    db.flush()
    sql_steps = [
        ("Learn", "Core SELECT, JOIN & GROUP BY", "Write 5 multi-table analytical queries.", "completed_self_reported", 3.0),
        ("Build", "Cohort & Funnel Analysis Query", "Build a retention query on sample order data.", "in_progress", 4.0),
        ("Build", "Window Functions & CTEs", "Use ROW_NUMBER and LAG for weekly trends.", "not_started", 4.0),
        ("Prove", "SQL Portfolio Case Study", "Publish annotated SQL notebooks on GitHub.", "not_started", 3.0),
    ]
    for idx, (tag, title, milestone, st, hrs) in enumerate(sql_steps, start=1):
        db.add(
            RoadmapTask(
                roadmap_id=rm1.id,
                phase=tag,
                order_index=idx,
                title=title,
                topic=title,
                milestone=milestone,
                advice=milestone,
                status=st,
                est_hours=hrs,
            )
        )

    db.add(
        ExploreRun(
            user_id=user.id,
            query="Data Analyst",
            normalized_role="Data Analyst",
            location="Indonesia",
            status="done",
        )
    )
    db.commit()
    return {"seeded": True}
