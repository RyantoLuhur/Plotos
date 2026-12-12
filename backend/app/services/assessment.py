"""Database-facing orchestration for assessment, gaps and roadmap persistence."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.base import SessionLocal
from app.services import cost as cost_service
from app.db.models import (
    AnalysisRun,
    Course,
    CurriculumMapping,
    JobListing,
    JobMatch,
    JobRequirement,
    LearningLink,
    Roadmap,
    RoadmapTask,
    SkillGap,
    User,
    UserSkill,
    utcnow,
)
from app.services.coverage import (
    COVERED,
    NOT_FOUND,
    SCHEDULED,
    UNCLEAR,
    Coverage,
    year_number,
)
from app.services.links import find_learning_links, links_for, suggested_search
from app.services.match import demand_stats, valid_postings
from app.services.roadmap import (
    COMPLETED_EVIDENCE,
    COMPLETED_SELF,
    DONE_STATUSES,
    build_tasks,
    recalculate,
)
from app.services.run_start import result_fetched_at
from app.services.roadmap_validation import RESOURCE_MISSING
from app.services.search import normalise_requirements
from app.services.skills import canonical_skill, level_index, skill_key, target_level_for
from app.tools import (
    calculate_job_match,
    check_sample_size,
    classify_coverage as classify_coverage_mapping,
    compute_gap_priority,
    rank_job_matches,
    resolve_marking,
    update_progress,
    validate_job_posting,
)

ROLE_LABELS = {
    # Demo seeds only; role families are open labels, not a closed enum.
    "ai-ml": "Junior AI / ML Engineer",
    "data-analyst": "Junior Data Analyst",
    "software-engineer": "Junior Software Engineer",
    "marketing": "Marketing Intern",
    "ux-design": "Junior UX Designer",
    "healthcare": "Entry-level Healthcare Professional",
    "education": "Entry-level Educator",
}


def role_label_for(role_family: str, target_role: str | None = None) -> str:
    """Accept any user-defined role; fall back to a readable label."""
    if target_role and target_role.strip():
        return target_role.strip()
    if role_family in ROLE_LABELS:
        return ROLE_LABELS[role_family]
    return (role_family or "role").replace("-", " ").replace("_", " ").title()


# --------------------------------------------------------------------------- #
# Assessment run
# --------------------------------------------------------------------------- #
def apply_evidence_progress(user_id: str) -> list[str]:
    """Evidence-linked roadmap tasks count as confirmed skills on reassessment."""
    updated: list[str] = []
    with SessionLocal() as db:
        rows = db.execute(
            select(RoadmapTask, Roadmap)
            .join(Roadmap, RoadmapTask.roadmap_id == Roadmap.id)
            .where(Roadmap.user_id == user_id, RoadmapTask.status == COMPLETED_EVIDENCE)
        ).all()
        user_skills = db.scalars(
            select(UserSkill).where(
                UserSkill.user_id == user_id,
                UserSkill.level.is_not(None),
            )
        ).all()
        for task, roadmap in rows:
            skill_name = (roadmap.skill_name or task.title or "").strip()
            if not skill_name:
                continue
            key = skill_key(skill_name)
            target_level = task.target_level or "Intermediate"
            existing = next((s for s in user_skills if skill_key(s.skill_name) == key), None)
            if existing is None:
                existing = UserSkill(
                    user_id=user_id,
                    skill_name=canonical_skill(skill_name),
                    level=target_level,
                    evidence_type="Project evidence",
                    confidence="High",
                    confirmed=True,
                    evidence_note=f"Evidence-linked roadmap task ({task.evidence_link or 'project link'}).",
                )
                db.add(existing)
                user_skills.append(existing)
            else:
                if level_index(target_level) > level_index(existing.level):
                    existing.level = target_level
                existing.confidence = "High"
                existing.evidence_type = "Project evidence"
                existing.confirmed = True
                if task.evidence_link:
                    existing.evidence_note = f"Evidence-linked roadmap task ({task.evidence_link})."
            label = canonical_skill(skill_name)
            if label not in updated:
                updated.append(label)
        db.commit()
    return updated


def _prune_stale_jobs(db: Session, user_id: str, keep_run_id: str) -> int:
    """Keep only the latest run's job listings (plus any target/gap/roadmap job)."""
    user = db.get(User, user_id)
    protected = set(db.scalars(select(JobMatch.job_id).where(JobMatch.user_id == user_id, JobMatch.saved.is_(True))))
    if user and user.selected_job_id:
        protected.add(user.selected_job_id)
    for gap_job_id in db.scalars(
        select(SkillGap.job_id).where(SkillGap.user_id == user_id, SkillGap.job_id.is_not(None))
    ).all():
        if gap_job_id:
            protected.add(gap_job_id)
    for rm_job_id in db.scalars(
        select(Roadmap.job_id).where(Roadmap.user_id == user_id, Roadmap.job_id.is_not(None))
    ).all():
        if rm_job_id:
            protected.add(rm_job_id)

    stale_run_ids = db.scalars(
        select(AnalysisRun.id).where(AnalysisRun.user_id == user_id, AnalysisRun.id != keep_run_id)
    ).all()
    if not stale_run_ids:
        return 0

    stale_jobs = db.scalars(
        select(JobListing).where(JobListing.run_id.in_(stale_run_ids))
    ).all()
    to_delete = [job.id for job in stale_jobs if job.id not in protected]
    if not to_delete:
        return 0

    db.execute(delete(JobMatch).where(JobMatch.job_id.in_(to_delete)))
    db.execute(delete(JobRequirement).where(JobRequirement.job_id.in_(to_delete)))
    db.execute(delete(JobListing).where(JobListing.id.in_(to_delete)))
    db.commit()
    return len(to_delete)


_POSTING_COPY_FIELDS = (
    "company",
    "title",
    "role_family",
    "location",
    "search_location",
    "experience_level",
    "description",
    "original_url",
    "source",
    "date_found",
    "posting_date",
    "retrieval_status",
    "from_saved_run",
    "company_logo_url",
)

_REQUIREMENT_COPY_FIELDS = (
    "skill_name",
    "requirement_type",
    "text_original",
    "canonical_name",
    "kind",
    "level_hint",
    "evidence_quote",
)


def find_reusable_postings(
    db: Session,
    search_key: str,
    *,
    role_family: str,
    ttl_hours: int,
    exclude_run_id: str,
) -> AnalysisRun | None:
    """Return a recent completed run whose public postings can be copied.

    Any user's run qualifies: postings and requirements are public search data.
    Personal rows (matches, gaps, roadmaps) are never copied. The role family is
    checked too: it selects the fixture/fallback dataset, so two families can
    share a canonical role and still need different postings.
    """
    if ttl_hours <= 0 or not search_key:
        return None
    cutoff = datetime.now(timezone.utc) - timedelta(hours=ttl_hours)
    # ponytail: JSON scan inside the TTL window; add a search_key column + index
    # when analysis_runs grows past a few thousand rows.
    candidates = db.scalars(
        select(AnalysisRun)
        .where(
            AnalysisRun.status == "completed",
            AnalysisRun.kind == "full_assessment",
            AnalysisRun.id != exclude_run_id,
            AnalysisRun.completed_at.is_not(None),
        )
        .order_by(AnalysisRun.completed_at.desc())
        .limit(200)
    ).all()
    for run in candidates:
        result = run.result or {}
        if result.get("searchKey") != search_key:
            continue
        if result.get("roleFamily") != role_family:
            continue
        fetched_at = result_fetched_at(result, run)
        if fetched_at is None or fetched_at < cutoff:
            continue
        job_count = db.scalar(
            select(func.count(JobListing.id)).where(JobListing.run_id == run.id)
        )
        if not job_count:
            # Listings may have been pruned by the donor's own newer run.
            continue
        return run
    return None


def copy_run_listings(db: Session, source_run_id: str, target_run_id: str) -> int:
    """Copy postings and requirements into ``target_run_id``.

    ``JobMatch`` rows are deliberately not copied: a match depends on the user's
    skills, so every run recomputes it.
    """
    source_jobs = db.scalars(
        select(JobListing)
        .where(JobListing.run_id == source_run_id)
        .order_by(JobListing.id)
    ).all()
    copied = 0
    for job in source_jobs:
        details = job.details_json
        if isinstance(details, dict):
            details = {**details, "reusedFromRun": source_run_id}
        clone = JobListing(
            run_id=target_run_id,
            details_json=details,
            **{field: getattr(job, field) for field in _POSTING_COPY_FIELDS},
        )
        db.add(clone)
        db.flush()
        for requirement in job.requirements:
            db.add(
                JobRequirement(
                    job_id=clone.id,
                    **{
                        field: getattr(requirement, field)
                        for field in _REQUIREMENT_COPY_FIELDS
                    },
                )
            )
        copied += 1
    db.commit()
    return copied


def run_assessment(run_id: str) -> dict[str, Any]:
    """Persist postings, requirements and matches for a run. Returns a summary."""
    with SessionLocal() as db:
        run = db.get(AnalysisRun, run_id)
        if run is None or run.user_id is None:
            raise ValueError("Run has no user")
        user = db.get(User, run.user_id)
        if user is None:
            raise ValueError("User not found")

        role_family = user.role_family or "ai-ml"
        settings = get_settings()
        search_location = (
            user.location_preference or settings.search_location or "worldwide"
        ).strip() or "worldwide"
        from app.services.search import (  # local import avoids a cycle
            DiscoveryResult,
            canonical_role_family,
            discover_postings,
        )
        from app.services.query_normalize import (
            canonicalize_search,
            profile_fingerprint,
            search_fingerprint,
        )
        from app.services import telemetry as telemetry_service

        role_family = canonical_role_family(role_family, user.target_role)

        # discover_postings is async; this function runs in a worker thread.
        import asyncio

        search_mode = str((run.result or {}).get("searchMode") or "standard").strip().lower()

        # Public postings and requirements are the same for every user with the
        # same canonical search, so a recent run can donate them. Matches are
        # still computed per user further down.
        label = (user.target_role or "").strip() or role_family
        canonical = canonicalize_search(label, search_location, search_mode=search_mode)
        search_key = search_fingerprint(canonical, search_mode)
        canonical_payload = canonical.model_dump(by_alias=True)
        donor = None
        # A reassess run exists to re-check the postings the user already saw, so
        # it must search fresh instead of inheriting an older snapshot.
        if run.kind != "reassess":
            donor = find_reusable_postings(
                db,
                search_key,
                role_family=role_family,
                ttl_hours=int(settings.assessment_postings_reuse_hours or 0),
                exclude_run_id=run.id,
            )
        if donor is not None and copy_run_listings(db, donor.id, run.id) == 0:
            donor = None

        with telemetry_service.collect("search") as search_telemetry:
            if donor is not None:
                donor_result = donor.result or {}
                discovery = DiscoveryResult(
                    postings=[],
                    provider=f"{donor_result.get('provider') or 'Search'} (reused)",
                    by_fixture=False,
                    searched_at=str(donor_result.get("searchedAt") or ""),
                    warnings=[
                        "Postings reused from a run searched on "
                        f"{donor_result.get('searchedAt') or 'an earlier date'}; "
                        "check posting dates before applying."
                    ],
                    query=str(donor_result.get("query") or label),
                    cached=True,
                    location=str(donor_result.get("searchLocation") or search_location),
                    partial=bool(donor_result.get("searchPartial")),
                    partial_reason=str(donor_result.get("searchPartialReason") or ""),
                    search_key=search_key,
                    canonical=canonical_payload,
                )
            else:
                discovery = asyncio.run(
                    discover_postings(
                        role_family,
                        search_location,
                        query_label=(user.target_role or "").strip() or None,
                        search_mode=search_mode,
                        user_id=user.id,
                    )
                )

        previous_urls: set[str] = set()
        if run.kind == "reassess":
            rows = db.execute(
                select(JobListing.original_url)
                .join(JobMatch, JobMatch.job_id == JobListing.id)
                .where(JobMatch.user_id == user.id)
            ).all()
            previous_urls = {row[0] for row in rows}

        stored: list[JobListing] = []
        for posting in discovery.postings:
            evidence_level = str(posting.get("evidenceLevel") or "full").strip().lower()
            if evidence_level == "minimal":
                continue
            validation = validate_job_posting(posting)
            if not discovery.by_fixture and validation["status"].startswith("Unverifiable"):
                url = str(posting.get("originalUrl") or posting.get("url") or "").strip()
                if url.lower().startswith(("http://", "https://")) and posting.get("title") and posting.get("company"):
                    validation = {
                        "valid": True,
                        "status": "Verified active",
                        "reasons": [],
                    }
            if discovery.by_fixture and not discovery.is_static_fixture:
                # Saved fallback links were not reopened in this run. Do not
                # present their old verification state as current.
                validation = {
                    **validation,
                    "valid": False,
                    "status": "Unverifiable / Saved fallback",
                    "reasons": [*validation.get("reasons", []), "Posting was not rechecked during this run."],
                }
            details_payload = {
                key: posting.get(key)
                for key in (
                    "employmentType",
                    "workMode",
                    "salaryRange",
                    "salaryInfo",
                    "postedAgo",
                    "jobHighlights",
                    "applyOptions",
                    "evidenceLevel",
                    "sourceEngine",
                    "companyRating",
                    "platformTags",
                    "retrievedAt",
                    "isOlder",
                )
                if posting.get(key) is not None and posting.get(key) != [] and posting.get(key) != ""
            }
            job = JobListing(
                run_id=run.id,
                company=str(posting.get("company") or "Unknown")[:200],
                title=str(posting.get("title") or "Untitled")[:200],
                role_family=role_family,
                location=str(posting.get("location") or "")[:160] or None,
                search_location=discovery.location[:160] or None,
                experience_level=str(posting.get("experienceLevel") or "")[:120] or None,
                description=str(posting.get("description") or "")[:4000] or None,
                original_url=str(posting.get("originalUrl") or "")[:700],
                source=str(posting.get("source") or "Live Web Search")[:160],
                date_found=str(posting.get("dateFound") or "")[:32] or None,
                posting_date=str(posting.get("postingDate") or "")[:32] or None,
                retrieval_status=validation["status"][:40],
                from_saved_run=discovery.by_fixture,
                company_logo_url=str(posting.get("companyLogoUrl") or "")[:700] or None,
                details_json=details_payload or None,
            )
            db.add(job)
            db.flush()
            for requirement in normalise_requirements(posting):
                db.add(
                    JobRequirement(
                        job_id=job.id,
                        skill_name=requirement["skill"],
                        requirement_type=requirement["type"],
                        text_original=requirement.get("text_original"),
                        canonical_name=requirement.get("canonical_name"),
                        kind=str(requirement.get("kind") or "skill"),
                        level_hint=requirement.get("level_hint"),
                        evidence_quote=requirement.get("evidence_quote"),
                    )
                )
            stored.append(job)
        db.commit()

        _prune_stale_jobs(db, user.id, run.id)

        jobs = db.scalars(
            select(JobListing).where(JobListing.run_id == run.id).order_by(JobListing.id)
        ).all()

        for job in jobs:
            if not job.requirements:
                db.add(
                    JobMatch(
                        user_id=user.id,
                        job_id=job.id,
                        match_score=0,
                        matched=[],
                        missing=[],
                        unconfirmed=[],
                    )
                )
                continue
            match = calculate_job_match(
                job.requirements,
                user.skills,
                user.courses,
                user.current_year,
                experience_level=job.experience_level,
                user_education=user.education,
                study_status=user.study_status,
                project_count=len(user.projects),
            )
            db.add(
                JobMatch(
                    user_id=user.id,
                    job_id=job.id,
                    match_score=match.score,
                    matched=match.matched,
                    missing=match.missing,
                    unconfirmed=match.unconfirmed,
                )
            )
        db.commit()

        valid = valid_postings(jobs)
        demand = demand_stats([job.requirements for job in valid])
        # Every statistic carries its sample N, source, period and scope so the
        # Validator (and the UI) can audit it without trusting the LLM.
        demand = [
            {
                **row,
                "roleFamily": role_family,
                "n": len(valid),
                "totalListings": len(valid),
                "source": discovery.provider,
                "period": discovery.searched_at,
                "searchDate": discovery.searched_at,
                "scope": discovery.location,
                "note": "based on the postings found in this search",
            }
            for row in demand
        ]
        unverifiable = [job for job in jobs if job.retrieval_status != "Verified active"]
        missing_urls = [job for job in jobs if not job.original_url]
        new_postings = [
            {
                "id": job.id,
                "title": job.title,
                "company": job.company,
                "url": job.original_url,
            }
            for job in jobs
            if run.kind == "reassess" and job.original_url not in previous_urls
        ]

        warnings = list(discovery.warnings)
        if discovery.partial:
            warnings.append(
                discovery.partial_reason
                or "Search reached its time budget; some postings were only partially enriched."
            )
        sample = check_sample_size(len(valid))
        if sample["isLow"]:
            warnings.append(sample["warning"])
        if unverifiable:
            warnings.append(
                f"{len(unverifiable)} posting(s) are expired or unverifiable and are excluded from demand."
            )

        confidence = sample["confidence"]
        if not jobs:
            confidence = "Low"

        search_calls = 0 if (discovery.by_fixture or discovery.cached) else 1
        budget = cost_service.budget_status()
        cost = {
            **budget,
            "runSearchCalls": search_calls,
            "searchProvider": discovery.provider,
            "runSearchCostUsd": round(search_calls * settings.search_cost_per_call_usd, 6),
        }

        result = {
            "jobCount": len(jobs),
            "validPostings": len(valid),
            "unverifiable": len(unverifiable),
            "provider": discovery.provider,
            "byFixture": discovery.by_fixture,
            "cached": discovery.cached,
            "query": discovery.query,
            "searchLocation": discovery.location,
            "searchedAt": discovery.searched_at,
            "roleFamily": role_family,
            "roleLabel": role_label_for(role_family, user.target_role),
            "locationPreference": search_location,
            "cost": cost,
            "sample": {
                "total": len(valid),
                "n": len(valid),
                "provider": discovery.provider,
                "source": discovery.provider,
                "searched_at": discovery.searched_at,
                "period": discovery.searched_at,
                "scope": discovery.location,
                "role_label": role_label_for(role_family, user.target_role),
            },
            "demand": demand,
            "validator": {
                "confidence": confidence,
                "threshold": 30,
                "warnings": warnings,
                "missingUrls": len(missing_urls),
            },
            "newPostings": new_postings,
            "searchTelemetry": discovery.telemetry or {},
            "telemetry": {"search": search_telemetry.to_dict()},
            "searchPartial": discovery.partial,
            "searchPartialReason": discovery.partial_reason,
            "searchMode": search_mode,
            # Freshness anchor for reuse: propagated from the donor so repeated
            # reuse never slides the window forward.
            "dataFetchedAt": (
                result_fetched_at(donor.result or {}, donor) or utcnow()
            ).isoformat()
            if donor is not None
            else utcnow().isoformat(),
            "reusedPostings": donor is not None,
            "reusedPostingsFrom": donor.id if donor is not None else None,
            # Public search identity (canonical role/location/mode) plus a hash of
            # the personal profile. Together they let a repeat search reuse a
            # completed run without ever mixing two users' matches.
            "searchKey": discovery.search_key or search_key,
            "searchCanonical": discovery.canonical or canonical_payload,
            "profileFingerprint": profile_fingerprint(user),
        }

        run.result = result
        run.status = "running"
        db.commit()
        return result


def purge_run_listings(run_id: str) -> int:
    """Remove a run's postings and matches so a validator retry is idempotent."""
    with SessionLocal() as db:
        jobs = db.scalars(select(JobListing).where(JobListing.run_id == run_id)).all()
        job_ids = [job.id for job in jobs]
        if not job_ids:
            return 0
        requirement_ids = [
            requirement.id
            for requirement in db.scalars(
                select(JobRequirement).where(JobRequirement.job_id.in_(job_ids))
            ).all()
        ]
        if requirement_ids:
            db.execute(
                delete(CurriculumMapping).where(
                    CurriculumMapping.requirement_id.in_(requirement_ids)
                )
            )
            db.execute(delete(JobRequirement).where(JobRequirement.id.in_(requirement_ids)))
        db.execute(delete(JobMatch).where(JobMatch.job_id.in_(job_ids)))
        db.execute(delete(JobListing).where(JobListing.id.in_(job_ids)))
        db.commit()
        return len(job_ids)


def retry_run_assessment(run_id: str) -> dict[str, Any]:
    """One validator-triggered retry: purge the run's postings, then reassess."""
    purge_run_listings(run_id)
    return run_assessment(run_id)


def map_curriculum_for_run(run_id: str) -> dict[str, Any]:
    """Profile Analyst (curriculum mode): map every run requirement to a course.

    Pure Python via ``classify_coverage``; the LLM may only add rationale, never
    a status or confidence value.
    """
    with SessionLocal() as db:
        run = db.get(AnalysisRun, run_id)
        user = db.get(User, run.user_id) if run and run.user_id else None
        if run is None or user is None:
            return {"mode": "cv_only", "mapped": 0, "statuses": {}}

        courses = [
            {"id": course.id, "courseName": course.name, "year": course.year}
            for course in user.courses
        ]
        if not courses:
            return {"mode": "cv_only", "mapped": 0, "statuses": {}}

        mode = "curriculum_only" if not user.skills else "cv_curriculum"
        # Defer LLM curriculum-to-course mapping until the user selects a specific
        # job to analyze in Step 4 (compute_gaps). This avoids burning LLM tokens
        # mapping every job in the search batch.
        return {"mode": mode, "mapped": 0, "deferred": True, "statuses": {}}


def coaching_snapshot(run_id: str) -> dict[str, Any]:
    """Career Coach input: top-ranked job, Python-computed gaps and tasks."""
    jobs, _result = ranked_jobs(run_id)
    if not jobs:
        return {"headline": "No ranked jobs are available yet.", "tasks": [], "job": None}

    top = jobs[0]
    analysis = compute_gaps(top["id"], run_llm_curriculum=False)
    if analysis is None:
        return {"headline": "Gaps are not available yet.", "tasks": [], "job": top}

    with SessionLocal() as db:
        run = db.get(AnalysisRun, run_id)
        user = db.get(User, run.user_id) if run and run.user_id else None
        known = {
            skill_key(skill.skill_name)
            for skill in (user.skills if user else [])
            if level_index(skill.level) > 0
        }
    tasks = build_tasks(analysis["gaps"], top["title"], known)
    for task in tasks:
        task["links"] = [
            {"title": link["title"], "url": link["url"], "provider": link["provider"]}
            for link in task.get("links", [])
        ]
    return {
        "headline": (
            f"{top['title']} at {top['company']} — match score {top['match_score']}."
        ),
        "matchScore": top["match_score"],
        "job": {
            "id": top["id"],
            "title": top["title"],
            "company": top["company"],
        },
        "gaps": analysis["gaps"][:8],
        "tasks": tasks[:8],
        "warnings": analysis.get("validator", {}).get("warnings", []),
    }



# --------------------------------------------------------------------------- #
# Jobs
# --------------------------------------------------------------------------- #
def ranked_jobs(run_id: str) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    with SessionLocal() as db:
        run = db.get(AnalysisRun, run_id)
        if run is None or run.user_id is None:
            return [], None
        user = db.get(User, run.user_id)
        curriculum_only = bool(user and not user.skills and user.courses)
        rows = db.execute(
            select(JobMatch, JobListing)
            .join(JobListing, JobMatch.job_id == JobListing.id)
            .where(JobMatch.user_id == run.user_id, JobListing.run_id == run_id)
        ).all()

        mapping_by_req: dict[str, str] = {}
        covered_skill_keys: set[str] = set()
        scheduled_skill_keys: set[str] = set()
        if curriculum_only:
            req_rows = db.execute(
                select(JobRequirement.id, JobRequirement.skill_name, CurriculumMapping.coverage_status)
                .join(JobListing, JobRequirement.job_id == JobListing.id)
                .outerjoin(CurriculumMapping, CurriculumMapping.requirement_id == JobRequirement.id)
                .where(JobListing.run_id == run_id)
            ).all()
            for req_id, skill_name, cov_status in req_rows:
                if cov_status:
                    mapping_by_req[req_id] = cov_status
                    key = (skill_name or "").strip().lower()
                    if cov_status == COVERED:
                        covered_skill_keys.add(key)
                    else:
                        scheduled_skill_keys.add(key)

        items: list[dict[str, Any]] = []
        for match, job in rows:
            match_score = match.match_score
            matched_skills = list(match.matched or [])
            unconfirmed_skills = list(match.unconfirmed or [])
            missing_skills = list(match.missing or [])

            if curriculum_only:
                covered: list[str] = []
                scheduled: list[str] = []
                missing: list[str] = []
                for req in job.requirements:
                    cov = mapping_by_req.get(req.id)
                    if cov == COVERED:
                        covered.append(req.skill_name)
                    elif cov in {SCHEDULED, UNCLEAR}:
                        scheduled.append(req.skill_name)
                    else:
                        missing.append(req.skill_name)
                total = len(covered) + len(scheduled) + len(missing)
                match_score = (
                    round(((len(covered) + 0.5 * len(scheduled)) / total) * 100)
                    if total > 0
                    else 0
                )
                matched_skills = covered
                unconfirmed_skills = scheduled
                missing_skills = missing

            details = dict(job.details_json or {})
            items.append(
                {
                    "id": job.id,
                    "title": job.title,
                    "company": job.company,
                    "role_family": job.role_family,
                    "location": job.location or "",
                    "search_location": job.search_location or "",
                    "experience_note": job.experience_level or "",
                    "source": job.source,
                    "date_found": job.date_found or "",
                    "posting_date": job.posting_date or "",
                    "description": (job.description or "")[:4000],
                    "original_url": job.original_url,
                    "validation_status": job.retrieval_status,
                    "from_saved_run": job.from_saved_run,
                    "match_score": match_score,
                    "matched_skills": matched_skills,
                    "unconfirmed_skills": unconfirmed_skills,
                    "missing_skills": missing_skills,
                    "run_id": run_id,
                    "company_logo_url": job.company_logo_url,
                    "employment_type": details.get("employmentType"),
                    "work_mode": details.get("workMode"),
                    "salary_range": details.get("salaryRange"),
                    "posted_ago": details.get("postedAgo"),
                    "job_highlights": details.get("jobHighlights") or [],
                    "apply_options": details.get("applyOptions") or [],
                    "evidence_level": details.get("evidenceLevel") or "full",
                    "source_engine": details.get("sourceEngine"),
                    "company_rating": details.get("companyRating"),
                    "platform_tags": details.get("platformTags") or [],
                    "salary_info": details.get("salaryInfo"),
                    "retrieved_at": details.get("retrievedAt"),
                    "is_older": bool(details.get("isOlder", False)),
                }
            )
        items = list(rank_job_matches(items))

        result_payload: dict[str, Any] = dict(run.result or {})
        if curriculum_only:
            result_payload["curriculumOnly"] = True
            updated_demand = []
            for stat in result_payload.get("demand") or []:
                if not isinstance(stat, dict):
                    continue
                skill_key = str(stat.get("skill") or "").strip().lower()
                if skill_key in covered_skill_keys:
                    status_label = "matched"
                elif skill_key in scheduled_skill_keys:
                    status_label = "unconfirmed"
                else:
                    status_label = "missing"
                updated_demand.append({**stat, "status": status_label})
            if updated_demand:
                result_payload["demand"] = updated_demand

        return items, result_payload


def requirement_evidence(
    db: Session,
    job: JobListing,
    match: JobMatch | None,
    user: User | None,
) -> list[dict[str, Any]]:
    """Requirement-level explanation backed by stored CV evidence.

    Deterministic: every row names a requirement, its match status, and the
    user-skill evidence (if any). Missing rows are never given invented proof.
    """
    if user is None:
        return []

    # Curriculum-only users have no profile skills; the ranked-jobs card already
    # treats course-covered requirements as matched, so the evidence drawer must
    # use the same rule instead of reporting them as missing.
    curriculum_only = bool(not user.skills and user.courses)

    skill_by_key = {skill_key(skill.skill_name): skill for skill in user.skills}
    matched = {skill_key(name) for name in (match.matched if match else [])}
    unconfirmed = {skill_key(name) for name in (match.unconfirmed if match else [])}
    missing = {skill_key(name) for name in (match.missing if match else [])}

    rows: list[dict[str, Any]] = []
    for requirement in job.requirements:
        key = skill_key(requirement.skill_name)
        covered = next(
            (row for row in requirement.mappings if row.coverage_status == COVERED),
            None,
        )
        if curriculum_only and covered is not None:
            course = covered.course
            rows.append(
                {
                    "skill": requirement.skill_name,
                    "requirement_type": requirement.requirement_type or "required",
                    "status": "matched",
                    "user_level": None,
                    "evidence_type": "Curriculum",
                    "evidence_note": (
                        f"{course.name} ({course.year}) covers this requirement."
                        if course is not None
                        else (covered.evidence_excerpt or "")
                    ),
                    "confidence": covered.confidence,
                }
            )
            continue
        if key in matched:
            status = "matched"
        elif key in unconfirmed:
            status = "unconfirmed"
        elif key in missing:
            status = "missing"
        else:
            status = "unconfirmed"
        evidence = skill_by_key.get(key)
        rows.append(
            {
                "skill": requirement.skill_name,
                "requirement_type": requirement.requirement_type or "required",
                "status": status,
                "user_level": evidence.level if evidence else None,
                "evidence_type": evidence.evidence_type if evidence else None,
                "evidence_note": evidence.evidence_note if evidence else None,
                "confidence": evidence.confidence if evidence else None,
            }
        )

    order = {"missing": 0, "unconfirmed": 1, "matched": 2}
    rows.sort(key=lambda row: (order.get(row["status"], 3), row["skill"].lower()))
    return rows


def get_job(job_id: str) -> dict[str, Any] | None:
    with SessionLocal() as db:
        job = db.get(JobListing, job_id)
        if job is None:
            return None
        match = db.scalars(
            select(JobMatch)
            .where(JobMatch.job_id == job_id)
            .order_by(JobMatch.ranked_at.desc())
        ).first()
        user = db.get(User, match.user_id) if match else None
        if user is None and job.run_id:
            run = db.get(AnalysisRun, job.run_id)
            user = db.get(User, run.user_id) if run and run.user_id else None
        details = dict(job.details_json or {})
        return {
            "id": job.id,
            "title": job.title,
            "company": job.company,
            "role_family": job.role_family,
            "location": job.location or "",
            "search_location": job.search_location or "",
            "experience_note": job.experience_level or "",
            "source": job.source,
            "date_found": job.date_found or "",
            "posting_date": job.posting_date or "",
            "description": (job.description or "")[:4000],
            "original_url": job.original_url,
            "validation_status": job.retrieval_status,
            "from_saved_run": job.from_saved_run,
            "match_score": match.match_score if match else 0,
            "matched_skills": match.matched if match else [],
            "unconfirmed_skills": match.unconfirmed if match else [],
            "missing_skills": match.missing if match else [],
            "run_id": job.run_id,
            "company_logo_url": job.company_logo_url,
            "employment_type": details.get("employmentType"),
            "work_mode": details.get("workMode"),
            "salary_range": details.get("salaryRange"),
            "posted_ago": details.get("postedAgo"),
            "job_highlights": details.get("jobHighlights") or [],
            "apply_options": details.get("applyOptions") or [],
            "evidence_level": details.get("evidenceLevel") or "full",
            "source_engine": details.get("sourceEngine"),
            "company_rating": details.get("companyRating"),
            "platform_tags": details.get("platformTags") or [],
            "salary_info": details.get("salaryInfo"),
            "retrieved_at": details.get("retrievedAt"),
            "is_older": bool(details.get("isOlder", False)),
            "requirements": [
                {"skill": requirement.skill_name, "type": requirement.requirement_type}
                for requirement in job.requirements
            ],
            "requirement_evidence": requirement_evidence(db, job, match, user),
        }


def set_target_job(user_id: str, job_id: str) -> None:
    with SessionLocal() as db:
        user = db.get(User, user_id)
        if user is None:
            raise ValueError("User not found")
        if not db.scalar(select(JobMatch.id).where(JobMatch.job_id == job_id, JobMatch.user_id == user_id)):
            raise ValueError("Job not found")
        user.selected_job_id = job_id
        db.commit()


# --------------------------------------------------------------------------- #
# Gaps and curriculum mappings
# --------------------------------------------------------------------------- #
def _demand_lookup(demand: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {skill_key(row["skill"]): row for row in demand}


_PREREQUISITE_FOR: dict[str, set[str]] = {
    "python": {"pytorch", "scikit-learn", "tensorflow", "fastapi", "mlops"},
    "sql": {"power bi", "tableau"},
    "statistics": {"a/b testing", "scikit-learn"},
    "linux cli": {"docker", "kubernetes"},
    "docker": {"kubernetes", "mlops"},
    "user research": {"wireframing", "prototyping", "usability testing"},
    "google analytics": {"seo", "a/b testing"},
}


def compute_gaps(job_id: str, *, run_llm_curriculum: bool = True) -> dict[str, Any] | None:
    with SessionLocal() as db:
        job = db.get(JobListing, job_id)
        if job is None or job.run_id is None:
            return None
        run = db.get(AnalysisRun, job.run_id)
        user = db.get(User, run.user_id) if run and run.user_id else None
        if run is None or user is None:
            return None

        result = run.result or {}
        demand = _demand_lookup(result.get("demand", []))
        sample_total = int(result.get("validPostings") or 0)
        role_label = str(result.get("roleLabel") or role_label_for(job.role_family))
        provider = str(result.get("provider") or "saved run")
        searched_at = str(result.get("searchedAt") or "")
        search_location = str(
            result.get("searchLocation") or result.get("locationPreference") or ""
        )

        courses = list(user.courses)
        courses_mapping = [
            {"id": course.id, "courseName": course.name, "year": course.year}
            for course in courses
        ]
        study_year = user.current_year
        skill_by_key = {skill_key(skill.skill_name): skill for skill in user.skills}
        match = db.scalars(select(JobMatch).where(JobMatch.job_id == job_id)).first()
        matched = set(match.matched if match else [])
        unconfirmed = set(match.unconfirmed if match else [])
        # Same rule as ranked_jobs(): for a user with courses but no parsed
        # skills, a course-covered requirement is shown as matched, so it must
        # not reappear as a "needs learning" gap. Read the persisted mapping
        # rows (not a freshly classified guess) so both views agree.
        curriculum_only = bool(not user.skills and user.courses)
        covered_skill_keys = (
            {
                skill_key(requirement.skill_name)
                for requirement in job.requirements
                for mapping in requirement.mappings
                if mapping.coverage_status == COVERED
            }
            if curriculum_only
            else set()
        )

        gap_skill_keys = {
            skill_key(req.skill_name)
            for req in job.requirements
            if req.skill_name not in matched
            and not (
                (us := skill_by_key.get(skill_key(req.skill_name)))
                and level_index(us.level) > 0
                and us.confidence != "Low"
            )
        }

        llm_settings = get_settings()
        llm_enabled = llm_settings.llm_provider != "none" and bool(llm_settings.llm_api_key)
        if run_llm_curriculum and courses_mapping and llm_enabled and job.requirements and not any(req.mappings for req in job.requirements):
            from app.services.llm_coverage import map_requirements_to_courses

            llm_mappings = map_requirements_to_courses(
                [
                    {
                        "id": req.id,
                        "skill": req.skill_name,
                        "canonical_name": req.canonical_name or req.skill_name,
                    }
                    for req in job.requirements
                ],
                courses_mapping,
            )
            for req in job.requirements:
                proposal = llm_mappings.get(req.id)
                if not proposal:
                    continue
                course = next((c for c in courses_mapping if c["id"] == proposal["course_id"]), None)
                if not course:
                    continue
                later = bool(study_year) and (year_number(course.get("year")) > year_number(study_year))
                mapping_row = CurriculumMapping(
                    course_id=course["id"],
                    requirement_id=req.id,
                    coverage_status=SCHEDULED if later else COVERED,
                    confidence=proposal["confidence"],
                    evidence_excerpt=proposal["rationale"],
                )
                db.add(mapping_row)
                req.mappings.append(mapping_row)
            db.commit()

        gaps: list[dict[str, Any]] = []
        for requirement in job.requirements:
            skill = requirement.skill_name
            if skill in matched:
                continue
            user_skill = skill_by_key.get(skill_key(skill))
            if user_skill and level_index(user_skill.level) > 0 and user_skill.confidence != "Low":
                continue

            current_level = user_skill.level if user_skill else "None"
            target_level = target_level_for(requirement.requirement_type)
            gap_size = max(level_index(target_level) - level_index(current_level), 1)
            demand_row = demand.get(skill_key(skill))
            demand_pct = demand_row["demandPct"] if demand_row else None
            dependents = _PREREQUISITE_FOR.get(skill_key(skill), set())
            is_prereq = bool(dependents & (gap_skill_keys - {skill_key(skill)}))

            saved_mapping = requirement.mappings[0] if requirement.mappings else None
            llm_settings = get_settings()
            llm_enabled = llm_settings.llm_provider != "none" and bool(llm_settings.llm_api_key)
            if saved_mapping is not None:
                mapped_course = next((c for c in courses_mapping if c["id"] == saved_mapping.course_id), None)
                coverage = Coverage(
                    status=saved_mapping.coverage_status,
                    confidence=saved_mapping.confidence,
                    course_id=saved_mapping.course_id,
                    course_name=mapped_course["courseName"] if mapped_course else None,
                    year=mapped_course.get("year") if mapped_course else None,
                    reason=saved_mapping.evidence_excerpt,
                )
            elif courses_mapping and not llm_enabled:
                coverage = classify_coverage_mapping(
                    {"skill": skill, "courses": courses_mapping}, study_year
                )
            elif courses_mapping:
                coverage = Coverage(
                    status=NOT_FOUND,
                    confidence="Low",
                    reason="No course in the uploaded curriculum covers this requirement.",
                )
            else:
                coverage = None
            if skill_key(skill) in covered_skill_keys:
                continue
            if skill in unconfirmed:
                # Same amber "needs proof" state the ranked-jobs card shows.
                gap_type = "prove"
            elif user_skill and user_skill.confidence == "Low":
                gap_type = "prove"
            elif coverage and coverage.status == COVERED:
                # The curriculum already teaches it, so the gap is evidence, not
                # learning. Keep the same amber "needs proof" language as the
                # ranked-jobs card instead of a red "needs learning" badge.
                gap_type = "prove"
            elif coverage and coverage.status == SCHEDULED:
                gap_type = "scheduled"
            elif coverage and coverage.status == UNCLEAR:
                gap_type = "unclear"
            elif coverage and coverage.status == NOT_FOUND:
                gap_type = "learn"
            else:
                gap_type = "learn"

            priority, score, reason = compute_gap_priority(
                demand_pct,
                requirement.requirement_type,
                current_level,
                target_level,
                is_prerequisite=is_prereq,
            )
            if gap_type == "prove" and priority == "Low":
                priority = "Medium"

            scope_label = search_location or "worldwide"
            citation = (
                f"appears in {round(demand_pct)}% of {sample_total} {role_label} postings "
                f"({provider}, {scope_label}, {searched_at})"
                if demand_pct is not None
                else f"{requirement.requirement_type} requirement in this posting"
            )

            gaps.append(
                {
                    "skill": skill,
                    "current_level": current_level,
                    "target_level": target_level,
                    "gap_size": gap_size,
                    "priority": priority,
                    "priority_score": round(score, 3),
                    "priority_reason": reason,
                    "gap_type": gap_type,
                    "requirement_type": requirement.requirement_type,
                    "requirement_kind": (requirement.kind or "skill").strip().lower(),
                    "demand_pct": demand_pct,
                    "demand_citation": citation,
                    "coverage": coverage.status if coverage else None,
                    "coverage_confidence": coverage.confidence if coverage else None,
                    "coverage_reason": coverage.reason if coverage else None,
                    "course_name": coverage.course_name if coverage else None,
                    "course_year": coverage.year if coverage else None,
                    "course_id": coverage.course_id if coverage else None,
                    "requirement_id": requirement.id,
                    "job_title": job.title,
                }
            )

        order = {"High": 0, "Medium": 1, "Low": 2}
        gaps.sort(key=lambda gap: (order.get(gap["priority"], 1), -(gap["demand_pct"] or 0)))

        # Upsert persisted gaps for this user/job so their ids stay stable across
        # recomputes (drafts and saved roadmaps reference them).
        existing_gaps = {
            skill_key(row.skill_name): row
            for row in db.scalars(
                select(SkillGap).where(
                    SkillGap.user_id == user.id, SkillGap.job_id == job.id
                )
            ).all()
        }
        handled: set[str] = set()
        for gap in gaps:
            key = skill_key(gap["skill"])
            gap_row = existing_gaps.get(key)
            if gap_row is None:
                gap_row = SkillGap(user_id=user.id, job_id=job.id)
                db.add(gap_row)
            gap_row.skill_name = gap["skill"]
            gap_row.current_level = gap["current_level"]
            gap_row.target_level = gap["target_level"]
            gap_row.priority = gap["priority"]
            gap_row.reason = gap["priority_reason"]
            gap_row.gap_type = gap["gap_type"]
            gap_row.demand_citation = gap["demand_citation"]
            db.flush()
            gap["gap_id"] = gap_row.id
            handled.add(key)
        for key, stale in existing_gaps.items():
            if key not in handled:
                db.delete(stale)

        requirement_ids = [requirement.id for requirement in job.requirements]
        if requirement_ids:
            db.execute(
                delete(CurriculumMapping).where(
                    CurriculumMapping.requirement_id.in_(requirement_ids)
                )
            )
        for gap in gaps:
            if not gap["coverage"] or not gap["course_id"]:
                continue
            db.add(
                CurriculumMapping(
                    course_id=gap["course_id"],
                    requirement_id=gap["requirement_id"],
                    coverage_status=gap["coverage"],
                    confidence=gap["coverage_confidence"] or "Low",
                    evidence_excerpt=gap["coverage_reason"],
                )
            )
        db.commit()

        evidenced = [
            {
                "skill": skill_name,
                "level": skill_by_key[skill_key(skill_name)].level,
                "evidence_type": skill_by_key[skill_key(skill_name)].evidence_type,
                "confidence": skill_by_key[skill_key(skill_name)].confidence,
                "note": skill_by_key[skill_key(skill_name)].evidence_note,
            }
            for skill_name in matched
            if skill_key(skill_name) in skill_by_key
        ]

        counts = {"prove": 0, "learn": 0, "scheduled": 0, "unclear": 0}
        for gap in gaps:
            counts[gap["gap_type"]] = counts.get(gap["gap_type"], 0) + 1

        return {
            "job_id": job.id,
            "job_title": job.title,
            "company": job.company,
            "match_score": match.match_score if match else 0,
            "gaps": gaps,
            "counts": counts,
            "evidenced": evidenced,
            "validator": result.get("validator", {}),
            "sample": {
                "total": sample_total,
                "n": sample_total,
                "provider": provider,
                "source": provider,
                "searched_at": searched_at,
                "period": searched_at,
                "scope": search_location,
                "role_label": role_label,
            },
        }


# --------------------------------------------------------------------------- #
# Roadmap persistence
# --------------------------------------------------------------------------- #
def create_roadmap(
    job_id: str,
    hours_per_week: float | None,
    target_date: str | None,
) -> dict[str, Any] | None:
    analysis = compute_gaps(job_id)
    if analysis is None:
        return None

    with SessionLocal() as db:
        job = db.get(JobListing, job_id)
        run = db.get(AnalysisRun, job.run_id) if job and job.run_id else None
        user = db.get(User, run.user_id) if run and run.user_id else None
        if job is None or user is None:
            return None

        known = {
            skill_key(skill.skill_name)
            for skill in user.skills
            if level_index(skill.level) > 0
        }
        tasks = build_tasks(analysis["gaps"], job.title, known)
        totals = recalculate(tasks, hours_per_week, target_date)

        latest = db.scalars(
            select(Roadmap)
            .where(Roadmap.user_id == user.id, Roadmap.job_id == job.id)
            .order_by(Roadmap.version.desc())
        ).first()
        roadmap = Roadmap(
            user_id=user.id,
            job_id=job.id,
            version=(latest.version + 1) if latest else 1,
            summary=totals["summary"],
            total_hours=totals["totalHours"],
            hours_per_week=hours_per_week,
            target_date=target_date,
            change_note=totals["fitNote"],
            saved=True,
            estimate_source="template_estimate",
        )
        db.add(roadmap)
        db.flush()

        for task in tasks:
            row = RoadmapTask(
                roadmap_id=roadmap.id,
                gap_id=task.get("gapId"),
                prerequisite_gap_id=task.get("prerequisiteGapId"),
                phase=task["phase"],
                order_index=task["orderIndex"],
                title=task["title"],
                task_type=task["taskType"],
                is_prerequisite=task["isPrerequisite"],
                status=task["status"],
                current_level=task["currentLevel"],
                target_level=task["targetLevel"],
                priority=task["priority"],
                curriculum_status=task["curriculumStatus"],
                objective=task["objective"],
                milestone=task["milestone"],
                advice=task["advice"],
                est_duration=task["estDuration"],
                est_hours=task["estHours"],
                estimate_source="template_estimate",
            )
            db.add(row)
            db.flush()
            for link in task["links"]:
                db.add(
                    LearningLink(
                        task_id=row.id,
                        title=str(link["title"]),
                        url=str(link["url"]),
                        provider=str(link["provider"]),
                        level=str(link["level"]),
                        cost=str(link["cost"]),
                        tier=int(link["tier"]) if link.get("tier") is not None else None,
                        kind=str(link["kind"]),
                        last_checked=str(link["lastChecked"]),
                        checked=bool(link["checked"]),
                    )
                )
        db.commit()
        return {"roadmap_id": roadmap.id, "version": roadmap.version}


def get_roadmap(roadmap_id: str) -> dict[str, Any] | None:
    with SessionLocal() as db:
        roadmap = db.get(Roadmap, roadmap_id)
        if roadmap is None:
            return None
        job = db.get(JobListing, roadmap.job_id)
        tasks = sorted(roadmap.tasks, key=lambda task: (task.order_index, task.id))
        return {
            "id": roadmap.id,
            "user_id": roadmap.user_id,
            "job_id": roadmap.job_id,
            "job_title": job.title if job else "",
            "company": job.company if job else "",
            "skill_name": roadmap.skill_name,
            "gap_id": roadmap.gap_id,
            "version": roadmap.version,
            "summary": roadmap.summary,
            "change_note": roadmap.change_note,
            "total_hours": roadmap.total_hours,
            "hours_per_week": roadmap.hours_per_week,
            "target_date": roadmap.target_date,
            "saved": roadmap.saved,
            "model": roadmap.model,
            "estimate_source": roadmap.estimate_source,
            # Older plans stored phases here. Their persisted tasks remain readable.
            "steps": [step for step in (roadmap.phase_data or [])
                      if isinstance(step, dict) and "est_hours" in step and "title" in step],
            "created_at": roadmap.created_at,
            "capstone_review": roadmap.capstone_review_json,
            "learner_context": roadmap.learner_context_json,
            "tasks": [
                {
                    "id": task.id,
                    "gap_id": task.gap_id,
                    "prerequisite_gap_id": task.prerequisite_gap_id,
                    "phase": task.phase,
                    "order_index": task.order_index,
                    "title": task.title,
                    "topic": task.topic,
                    "exercise": task.exercise,
                    "task_type": task.task_type,
                    "is_prerequisite": task.is_prerequisite,
                    "status": task.status,
                    "current_level": task.current_level,
                    "target_level": task.target_level,
                    "priority": task.priority,
                    "curriculum_status": task.curriculum_status,
                    "objective": task.objective,
                    "milestone": task.milestone,
                    "advice": task.advice,
                    "est_duration": task.est_duration,
                    "est_hours": task.est_hours,
                    "estimate_source": task.estimate_source,
                    "evidence_link": task.evidence_link,
                    "note": task.note,
                    "find_more_used": task.find_more_used,
                    "resource_note": "" if task.links else RESOURCE_MISSING,
                    "links": [
                        {
                            "id": link.id,
                            "title": link.title,
                            "url": link.url,
                            "provider": link.provider,
                            "level": link.level,
                            "cost": link.cost,
                            "kind": link.kind,
                            "source": link.source,
                            "duration": link.duration,
                            "last_checked": link.last_checked,
                            "checked": link.checked,
                        }
                        for link in sorted(task.links, key=lambda link: link.id)
                    ],
                    "suggested_search": "" if task.links else suggested_search(task.title),
                }
                for task in tasks
            ],
        }


def update_task(
    roadmap_id: str,
    task_id: str,
    marking: str | None,
    status: str | None,
    note: str | None,
    evidence_link: str | None,
) -> dict[str, Any] | None:
    with SessionLocal() as db:
        roadmap = db.get(Roadmap, roadmap_id)
        task = db.get(RoadmapTask, task_id)
        if roadmap is None or task is None or task.roadmap_id != roadmap_id:
            return None

        before = roadmap.total_hours or 0
        before_active = len([t for t in roadmap.tasks if t.status not in DONE_STATUSES])

        if marking is not None:
            task.status = resolve_marking(marking)
        if status is not None:
            if status not in {
                "not_started",
                "in_progress",
                "completed_self_reported",
                COMPLETED_EVIDENCE,
            }:
                raise ValueError(f"Unknown status: {status}")
            task.status = status
        if note is not None:
            task.note = note[:2000]
        if evidence_link is not None:
            cleaned_link = evidence_link[:700].strip() or None
            task.evidence_link = cleaned_link
            if status is None and marking is None:
                if cleaned_link:
                    task.status = COMPLETED_EVIDENCE
                elif task.status == COMPLETED_EVIDENCE:
                    task.status = COMPLETED_SELF

        rows = [
            {
                "id": row.id,
                "status": row.status,
                "estHours": row.est_hours,
                "phase": row.phase,
            }
            for row in roadmap.tasks
        ]
        totals = update_progress(
            rows,
            hours_per_week=roadmap.hours_per_week,
            target_date=roadmap.target_date,
        )
        roadmap.summary = totals["summary"]
        roadmap.total_hours = totals["totalHours"]
        after_active = totals["activeTasks"]

        reason = marking or status or "updated"
        roadmap.change_note = (
            f"Task “{task.title}” set to {task.status} ({reason}). "
            f"Active tasks {before_active} → {after_active}; "
            f"estimated hours {before:g} → {totals['totalHours']:g}."
        )
        db.commit()

        return {
            "change_note": roadmap.change_note,
            "summary": roadmap.summary,
            "total_hours": roadmap.total_hours,
            "task": get_roadmap_task(db, task),
        }


def get_roadmap_task(db: Session, task: RoadmapTask) -> dict[str, Any]:
    return {
        "id": task.id,
        "gap_id": task.gap_id,
        "prerequisite_gap_id": task.prerequisite_gap_id,
        "phase": task.phase,
        "order_index": task.order_index,
        "title": task.title,
        "topic": task.topic,
        "exercise": task.exercise,
        "task_type": task.task_type,
        "is_prerequisite": task.is_prerequisite,
        "status": task.status,
        "current_level": task.current_level,
        "target_level": task.target_level,
        "priority": task.priority,
        "curriculum_status": task.curriculum_status,
        "objective": task.objective,
        "milestone": task.milestone,
        "advice": task.advice,
        "est_duration": task.est_duration,
        "est_hours": task.est_hours,
        "estimate_source": task.estimate_source,
        "evidence_link": task.evidence_link,
        "note": task.note,
        "find_more_used": task.find_more_used,
        "resource_note": "" if task.links else RESOURCE_MISSING,
        "links": [
            {
                "id": link.id,
                "title": link.title,
                "url": link.url,
                "provider": link.provider,
                "level": link.level,
                "cost": link.cost,
                "kind": link.kind,
                "source": link.source,
                "duration": link.duration,
                "last_checked": link.last_checked,
                "checked": link.checked,
            }
            for link in task.links
        ],
        "suggested_search": "" if task.links else suggested_search(task.title),
    }


def find_more_links(roadmap_id: str, task_id: str) -> dict[str, Any] | None:
    with SessionLocal() as db:
        roadmap = db.get(Roadmap, roadmap_id)
        task = db.get(RoadmapTask, task_id)
        if roadmap is None or task is None or task.roadmap_id != roadmap_id:
            return None
        if task.find_more_used:
            raise ValueError("Find more can only be used once per task.")

        alternates = find_learning_links(
            roadmap.skill_name or task.title, topic=task.title, limit=5
        )
        task.find_more_used = True

        added: list[LearningLink] = []
        for link in alternates:
            exists = any(existing.url == link["url"] for existing in task.links)
            if exists:
                continue
            row = LearningLink(
                task_id=task.id,
                title=str(link["title"]),
                url=str(link["url"]),
                provider=str(link["provider"]),
                level=str(link["level"]),
                cost=str(link["cost"]),
                tier=None,
                kind=str(link["kind"]),
                source=str(link.get("source") or ""),
                duration=str(link.get("duration") or ""),
                last_checked=str(link["lastChecked"]),
                checked=bool(link["checked"]),
            )
            db.add(row)
            added.append(row)
        db.commit()

        return {
            "links": [
                {
                    "id": row.id,
                    "title": row.title,
                    "url": row.url,
                    "provider": row.provider,
                    "level": row.level,
                    "cost": row.cost,
                    "kind": row.kind,
                    "source": row.source,
                    "duration": row.duration,
                    "last_checked": row.last_checked,
                    "checked": row.checked,
                }
                for row in added
            ],
            "find_more_used": True,
            "resource_note": "" if added else RESOURCE_MISSING,
            "suggested_search": "" if added else suggested_search(task.title),
        }
