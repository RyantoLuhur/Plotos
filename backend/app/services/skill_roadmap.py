"""On-demand roadmap for exactly one selected skill gap.

The Career Coach (LLM) chooses the teaching sequence as a single ordered list
of steps and supplies hour estimates. Python supplies every fact it must
respect (priority, demand, levels, coverage), validates the draft, labels the
estimates, sums the total and only writes to the database when the user
explicitly saves. There is no deterministic template fallback: the LLM output
is what the user sees.
"""

from __future__ import annotations

import json
import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.agents.prompts import CAREER_COACH
from app.agents.schemas import (
    SkillRoadmapLinkCandidate,
    SkillRoadmapOutput,
    SkillRoadmapStepOutput,
)
from app.core.config import get_settings
from app.db.base import SessionLocal
from app.db.models import AnalysisRun, JobListing, LearningLink, Roadmap, RoadmapTask, User
from app.schemas.roadmaps import SkillRoadmapDraft, SkillRoadmapSave
from app.services.links import find_learning_links, suggested_search
from app.services.roadmap import NOT_STARTED, recalculate
from app.services.roadmap_validation import (
    RESOURCE_MISSING,
    _expected_step_count,
    _is_generic_skill,
    validate_roadmap,
)
from app.services.skills import canonical_skill, level_index, skill_key

LLM_SOURCE = "llm_estimate"


def llm_available() -> bool:
    """Check optional LLM availability without importing LangChain offline."""
    if get_settings().llm_provider.strip().lower() in {"", "none", "off", "disabled"}:
        return False
    from app.agents.llm import llm_available as check_llm_available

    return check_llm_available()


def run_structured_agent(**kwargs: Any) -> Any:
    """Load the LangChain runner only when a configured roadmap needs it."""
    from app.agents.llm import run_structured_agent as run_agent

    return run_agent(**kwargs)


class RoadmapScopeError(ValueError):
    """The selected skill is not an actionable gap for this job."""


class RoadmapConflict(RuntimeError):
    """A saved roadmap already exists; the user must confirm replacement."""

    def __init__(self, roadmap_id: str) -> None:
        super().__init__("A saved roadmap already exists for this skill.")
        self.roadmap_id = roadmap_id


def _job_and_user(job_id: str) -> tuple[JobListing, User] | None:
    with SessionLocal() as db:
        job = db.get(JobListing, job_id)
        run = db.get(AnalysisRun, job.run_id) if job and job.run_id else None
        user = db.get(User, run.user_id) if run and run.user_id else None
        if job is None or user is None:
            return None
        return job, user


def _gap_for_skill(job_id: str, skill_name: str) -> tuple[dict[str, Any], dict[str, Any]] | None:
    from app.services import assessment  # local import avoids a cycle

    analysis = assessment.compute_gaps(job_id)
    if analysis is None:
        return None
    wanted = skill_key(skill_name)
    for gap in analysis["gaps"]:
        if skill_key(gap["skill"]) == wanted:
            return gap, analysis
    return None


def _learning_links(
    skill: str, level: str | None = None, topic: str | None = None, limit: int = 5
) -> list[dict[str, Any]]:
    return find_learning_links(skill, level=level, topic=topic, limit=limit)


def _link_payload(link: dict[str, Any]) -> dict[str, Any]:
    return {
        "title": str(link.get("title") or ""),
        "url": str(link.get("url") or ""),
        "provider": str(link.get("provider") or ""),
        "level": str(link.get("level") or ""),
        "cost": str(link.get("cost") or ""),
        "kind": str(link.get("kind") or ""),
        "source": str(link.get("source") or ""),
        "duration": str(link.get("duration") or ""),
        "last_checked": str(link.get("lastChecked") or link.get("last_checked") or ""),
        "checked": bool(link.get("checked", True)),
    }


def _percentages_ok(text: str, gap: dict[str, Any]) -> bool:
    """Reject invented demand percentages such as '95% of postings'."""
    allowed: set[int] = set()
    if gap.get("demand_pct") is not None:
        allowed.add(round(float(gap["demand_pct"])))
    for raw in re.findall(r"(\d+(?:\.\d+)?)\s*%\s*(?:of|demand|postings|listings)", text.lower()):
        if round(float(raw)) not in allowed:
            return False
    for raw in re.findall(r"(\d[\d,]*)\s+(?:postings|listings)", text.lower()):
        count = int(raw.replace(",", ""))
        citation = str(gap.get("demand_citation") or "")
        citation_numbers = {int(value.replace(",", "")) for value in re.findall(r"\d[\d,]*", citation)}
        if count not in citation_numbers:
            return False
    return True


def _validate_output(output: SkillRoadmapOutput, gap: dict[str, Any]) -> list[str]:
    issues: list[str] = []
    if skill_key(output.skill) != skill_key(gap["skill"]):
        issues.append("The roadmap must target exactly the selected skill.")
    if _is_generic_skill(output.skill):
        issues.append(
            f"'{output.skill}' is too general for a roadmap. Pick a concrete skill "
            "(for example, turn 'research' into 'literature review' or 'experiment "
            "design', 'communication' into 'technical writing' or 'stakeholder "
            "management')."
        )
    min_steps, max_steps = _expected_step_count(gap)
    if not min_steps <= len(output.steps) <= max_steps:
        issues.append(
            f"A {gap.get('current_level') or 'None'} to {gap.get('target_level')} gap needs "
            f"{min_steps}-{max_steps} steps; this draft has {len(output.steps)}."
        )
    capstone_count = 0
    for index, step in enumerate(output.steps, start=1):
        name = step.title.strip() or f"step {index}"
        if not step.topic.strip():
            issues.append(f"Step '{name}' needs a specific topic.")
        if not step.exercise.strip():
            issues.append(f"Step '{name}' needs one exercise.")
        if not step.advice.strip():
            issues.append(f"Step '{name}' needs advice.")
        if step.est_hours <= 0:
            issues.append(f"Step '{name}' needs a positive hour estimate.")
        if not _percentages_ok(step.advice, gap):
            issues.append(f"Step '{name}' contains an unsupported demand percentage.")
        if step.is_capstone:
            capstone_count += 1
            if index != len(output.steps):
                issues.append(f"Step '{name}' — the capstone step must be the last step.")
    if capstone_count != 1:
        issues.append("The roadmap needs exactly one capstone step (publish proof).")
    return issues


def _draft_from_output(
    output: SkillRoadmapOutput,
    *,
    gap: dict[str, Any],
    job: JobListing,
    analysis: dict[str, Any],
    allowed_links: list[dict[str, Any]],
    model: str | None,
    existing_roadmap_id: str | None,
    hours_per_week: float | None = None,
    target_date: str | None = None,
) -> dict[str, Any]:
    allowed_by_url = {str(link.get("url")): link for link in allowed_links}
    current_key = skill_key(gap["skill"])
    other_gaps = {
        skill_key(item["skill"]): item
        for item in analysis.get("gaps", [])
        if skill_key(item["skill"]) != current_key and item.get("gap_id")
    }
    used_urls: set[str] = set()
    steps: list[dict[str, Any]] = []
    total = 0.0
    for order, step in enumerate(output.steps, start=1):
        links: list[dict[str, Any]] = []
        seen_urls: set[str] = set()
        for candidate in step.links:
            link = allowed_by_url.get(candidate.url)
            if link is None:
                continue  # never accept a URL the search did not provide
            url = str(link.get("url") or "")
            if not url or url in seen_urls or url in used_urls:
                continue
            seen_urls.add(url)
            used_urls.add(url)
            links.append(_link_payload(link))
            if len(links) == 5:
                break
        if len(links) < 5:
            # Prefer unused topic-specific Tavily results first.
            topic_links = _learning_links(
                gap["skill"],
                level=gap.get("target_level"),
                topic=step.topic or step.title,
                limit=5,
            )
            for link in topic_links:
                url = str(link.get("url") or "")
                if not url or url in seen_urls or url in used_urls:
                    continue
                seen_urls.add(url)
                used_urls.add(url)
                links.append(_link_payload(link))
                if len(links) == 5:
                    break
            # Only backfill from the shared skill pool when a step still has
            # fewer than 3 links, and still skip URLs already used earlier.
            if len(links) < 3:
                for link in allowed_links:
                    url = str(link.get("url") or "")
                    if not url or url in seen_urls or url in used_urls:
                        continue
                    seen_urls.add(url)
                    used_urls.add(url)
                    links.append(_link_payload(link))
                    if len(links) == 3:
                        break
        hours = round(float(step.est_hours), 1)
        total += hours
        linked = other_gaps.get(skill_key(step.title)) or other_gaps.get(
            skill_key(step.topic)
        )
        steps.append(
            {
                "title": step.title[:200],
                "gap_id": str(gap.get("gap_id") or ""),
                "prerequisite_gap_id": str(linked.get("gap_id") or "") if linked else "",
                "order_index": order,
                "tag": str(step.tag or "Learn"),
                "topic": step.topic,
                "exercise": step.exercise,
                "milestone": step.milestone,
                "advice": step.advice,
                "est_hours": hours,
                "est_duration": f"{hours:g} hours estimated",
                "estimate_source": LLM_SOURCE,
                "links": links,
                "resource_note": "" if links else RESOURCE_MISSING,
                "suggested_search": "" if links else suggested_search(step.title),
                "is_capstone": bool(step.is_capstone),
            }
        )
    total = round(total, 1)
    totals = recalculate(
        [
            {"status": NOT_STARTED, "estHours": step["est_hours"], "phase": step["title"]}
            for step in steps
        ],
        hours_per_week,
        target_date,
    )
    draft = {
        "skill": canonical_skill(gap["skill"]),
        "gap_id": str(gap.get("gap_id") or ""),
        "job_id": job.id,
        "job_title": job.title,
        "company": job.company,
        "current_level": gap.get("current_level") or "None",
        "target_level": gap.get("target_level") or "Beginner",
        "priority": gap.get("priority") or "Medium",
        "demand_pct": gap.get("demand_pct"),
        "demand_citation": gap.get("demand_citation") or "",
        "coverage": gap.get("coverage"),
        "gap_type": gap.get("gap_type") or "learn",
        "overview": output.overview,
        "steps": steps,
        "total_hours": total,
        "fit_note": totals["fitNote"],
        "estimate_source": LLM_SOURCE,
        "model": model,
        "source": "llm",
        "saved": False,
        "existing_roadmap_id": existing_roadmap_id,
    }
    return draft, used_urls


def _llm_output(
    *,
    gap: dict[str, Any],
    job: JobListing,
    allowed_links: list[dict[str, Any]],
    hours_per_week: float | None,
    target_date: str | None,
) -> tuple[SkillRoadmapOutput | None, list[str]]:
    """Run the Coach with one validator retry; return output and its warnings."""
    if not llm_available():
        return None, ["No LLM key/model is configured; the roadmap cannot be generated."]
    prompt = json.dumps(
        {
            "selectedSkill": {
                "skill": gap["skill"],
                "currentLevel": gap.get("current_level"),
                "targetLevel": gap.get("target_level"),
                "priority": gap.get("priority"),
                "demandPct": gap.get("demand_pct"),
                "demandCitation": gap.get("demand_citation"),
                "coverage": gap.get("coverage"),
                "gapType": gap.get("gap_type"),
            },
            "job": {"title": job.title, "company": job.company, "location": job.location},
            "hoursPerWeek": hours_per_week,
            "targetDate": target_date,
            "allowedLinks": [
                {"title": link.get("title"), "url": link.get("url"), "provider": link.get("provider")}
                for link in allowed_links
            ],
            "rules": [
                "Exactly one skill: the selectedSkill above.",
                "Return a single sequential list of steps, not phases.",
                "Match the step count to the level gap: None to Intermediate is 6-8 steps; "
                "Beginner to Intermediate is 3-4 steps.",
                "Every step needs a tag (Learn/Build/Prove), a specific topic, one exercise, "
                "an hour estimate and unique advice.",
                "Exactly one step is the capstone (tag Prove, is_capstone true) and it must be "
                "the last step; its milestone is publishing proof of the skill.",
                "Copy priority and demand facts exactly; do not invent job titles, statistics or URLs.",
                "Use only allowedLinks URLs, at most one per step; leave links empty when none fit.",
                "Do not rank or label links; Python already filtered them for relevance.",
                "Never use a generic skill name (research, communication, analysis, management, "
                "leadership) as a topic.",
            ],
        },
        default=str,
    )[:12000]
    issues: list[str] = []
    for attempt in range(2):
        output = run_structured_agent(
            schema=SkillRoadmapOutput,
            system_prompt=CAREER_COACH,
            user_prompt=prompt,
        )
        if output is None:
            issues.append(f"Coach attempt {attempt + 1} returned no usable roadmap.")
            continue
        problems = _validate_output(output, gap)
        if not problems:
            return output, issues
        issues.extend(problems)
    return None, issues


def _existing_roadmap_id(
    db: Session, user_id: str, job_id: str, skill: str
) -> str | None:
    rows = db.scalars(
        select(Roadmap)
        .where(
            Roadmap.user_id == user_id,
            Roadmap.job_id == job_id,
            Roadmap.saved.is_(True),
        )
        .order_by(Roadmap.version.desc())
    ).all()
    wanted = skill_key(skill)
    for row in rows:
        if row.skill_name and skill_key(row.skill_name) == wanted:
            return row.id
    return None


def generate_draft(
    job_id: str,
    skill_name: str,
    hours_per_week: float | None = None,
    target_date: str | None = None,
) -> dict[str, Any] | None:
    """Generate a draft without writing the database. LLM output only."""
    found = _gap_for_skill(job_id, skill_name)
    if found is None:
        return None
    gap, analysis = found

    if _is_generic_skill(skill_name):
        raise RoadmapScopeError(
            f"'{skill_name}' is too general for a roadmap. Pick a concrete skill "
            "(for example, turn 'research' into 'literature review' or 'experiment "
            "design', 'communication' into 'technical writing' or 'stakeholder "
            "management'), or break it into concrete skills first."
        )

    context = _job_and_user(job_id)
    if context is None:
        return None
    job, user = context

    allowed_links = _learning_links(
        gap["skill"], level=gap.get("target_level"), limit=5
    )
    output, llm_issues = _llm_output(
        gap=gap,
        job=job,
        allowed_links=allowed_links,
        hours_per_week=hours_per_week,
        target_date=target_date,
    )
    if output is None:
        raise RoadmapScopeError("Could not generate the roadmap: " + " ".join(llm_issues))

    model = get_settings().llm_model

    with SessionLocal() as db:
        existing = _existing_roadmap_id(db, user.id, job.id, gap["skill"])

    draft, used_urls = _draft_from_output(
        output,
        gap=gap,
        job=job,
        analysis=analysis,
        allowed_links=allowed_links,
        model=model,
        existing_roadmap_id=existing,
        hours_per_week=hours_per_week,
        target_date=target_date,
    )
    allowed_urls = used_urls or {str(link.get("url") or "") for link in allowed_links}
    report = validate_roadmap(
        draft,
        gap=gap,
        job_title=job.title,
        company=job.company,
        allowed_urls=allowed_urls,
    )
    if report["blocking"]:
        raise RoadmapScopeError(
            "Coach output failed roadmap validation: " + " ".join(report["blocking"][:3])
        )

    draft["confidence"] = report["confidence"]
    draft["warnings"] = list(dict.fromkeys([*llm_issues, *report["warnings"]]))
    return draft


def get_saved(job_id: str, skill_name: str) -> dict[str, Any] | None:
    context = _job_and_user(job_id)
    if context is None:
        return None
    job, user = context
    with SessionLocal() as db:
        roadmap_id = _existing_roadmap_id(db, user.id, job.id, skill_name)
    if roadmap_id is None:
        return None
    from app.services import assessment

    return assessment.get_roadmap(roadmap_id)


def _task_rows(draft: SkillRoadmapDraft, allowed_urls: set[str]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for order, step in enumerate(draft.steps, start=1):
        links = [
            link.model_dump()
            for link in step.links
            if link.url in allowed_urls
        ][:5]
        rows.append(
            {
                "phase": step.title,
                "order_index": order,
                "title": step.title,
                "gap_id": step.gap_id or None,
                "prerequisite_gap_id": step.prerequisite_gap_id or None,
                "topic": step.topic,
                "exercise": step.exercise,
                "milestone": step.milestone,
                "advice": step.advice,
                "est_hours": round(float(step.est_hours), 1),
                "est_duration": f"{float(step.est_hours):g} hours estimated",
                "estimate_source": step.estimate_source or draft.estimate_source,
                "tag": step.tag,
                "is_capstone": step.is_capstone,
                "links": links,
                "resource_note": "" if links else RESOURCE_MISSING,
                "suggested_search": "" if links else suggested_search(step.title),
            }
        )
    return rows


def save_draft(job_id: str, payload: SkillRoadmapSave) -> dict[str, Any] | None:
    """Persist the user-approved draft; replace only when explicitly confirmed."""
    context = _job_and_user(job_id)
    if context is None:
        return None
    job, user = context
    found = _gap_for_skill(job_id, payload.skill_name)
    if found is None:
        return None
    gap, analysis = found
    if _is_generic_skill(payload.skill_name):
        raise RoadmapScopeError(
            f"'{payload.skill_name}' is too general for a roadmap. Pick a concrete skill."
        )
    draft = payload.draft
    if skill_key(draft.skill) != skill_key(gap["skill"]) or skill_key(payload.skill_name) != skill_key(gap["skill"]):
        raise RoadmapScopeError("The saved roadmap must target exactly the selected skill.")
    min_steps, max_steps = _expected_step_count(gap)
    if not min_steps <= len(draft.steps) <= max_steps:
        raise RoadmapScopeError(
            f"This gap needs {min_steps}-{max_steps} steps; the draft has {len(draft.steps)}."
        )
    if any(step.est_hours <= 0 for step in draft.steps):
        raise RoadmapScopeError("Every step needs a positive hour estimate.")

    allowed_urls = {
        str(link.get("url"))
        for link in _learning_links(gap["skill"], level=gap.get("target_level"), limit=5)
    }
    for step in draft.steps:
        allowed_urls.update(str(link.url) for link in step.links)
    for step in draft.steps:
        step_urls = {str(link.url) for link in step.links}
        if step_urls and not step_urls <= allowed_urls:
            allowed_urls.update(
                str(link.get("url"))
                for link in _learning_links(
                    gap["skill"],
                    level=gap.get("target_level"),
                    topic=step.topic or step.title,
                    limit=5,
                )
            )
    report = validate_roadmap(
        draft.model_dump(),
        gap=gap,
        job_title=job.title,
        company=job.company,
        allowed_urls=allowed_urls,
    )
    if report["blocking"]:
        raise RoadmapScopeError(
            "The draft failed roadmap validation: " + " ".join(report["blocking"][:3])
        )

    tasks = _task_rows(draft, allowed_urls)
    estimate_source = (
        draft.estimate_source
        if draft.estimate_source in {LLM_SOURCE, "template_estimate"}
        else LLM_SOURCE
    )
    valid_gap_ids = {str(item.get("gap_id")) for item in analysis.get("gaps", []) if item.get("gap_id")}
    for task in tasks:
        task["gap_id"] = gap.get("gap_id")
        task["estimate_source"] = estimate_source
        if task["prerequisite_gap_id"] not in valid_gap_ids:
            task["prerequisite_gap_id"] = None
    total_hours = round(sum(task["est_hours"] for task in tasks), 1)
    totals = recalculate(
        [{"status": NOT_STARTED, "estHours": task["est_hours"], "phase": task["phase"]} for task in tasks],
        payload.hours_per_week,
        payload.target_date,
    )

    with SessionLocal() as db:
        existing_id = _existing_roadmap_id(db, user.id, job.id, gap["skill"])
        if existing_id and not payload.replace:
            raise RoadmapConflict(existing_id)
        latest = db.scalars(
            select(Roadmap)
            .where(Roadmap.user_id == user.id, Roadmap.job_id == job.id)
            .order_by(Roadmap.version.desc())
        ).first()
        version = (latest.version + 1) if latest else 1
        previous_summary = ""
        if existing_id:
            old = db.get(Roadmap, existing_id)
            if old is not None:
                old.saved = False
                previous_summary = old.summary
                db.flush()

        change_note = totals["fitNote"]
        if previous_summary:
            change_note = (
                f"{change_note} Replaces the previous saved version: {previous_summary}"
            ).strip()

        roadmap = Roadmap(
            user_id=user.id,
            job_id=job.id,
            skill_name=canonical_skill(gap["skill"]),
            gap_id=gap.get("gap_id"),
            version=version,
            summary=(
                f"{canonical_skill(gap['skill'])} roadmap · {len(tasks)} steps · "
                f"{total_hours:g} estimated hours"
            ),
            change_note=change_note,
            total_hours=total_hours,
            hours_per_week=payload.hours_per_week,
            target_date=payload.target_date,
            saved=True,
            model=draft.model,
            estimate_source=estimate_source,
            phase_data=[step.model_dump(mode="json") for step in draft.steps],
        )
        db.add(roadmap)
        db.flush()

        for task in tasks:
            row = RoadmapTask(
                roadmap_id=roadmap.id,
                gap_id=task.get("gap_id") or gap.get("gap_id"),
                prerequisite_gap_id=task.get("prerequisite_gap_id"),
                phase=task["phase"],
                order_index=task["order_index"],
                title=task["title"],
                topic=task["topic"],
                exercise=task["exercise"],
                task_type="target_skill",
                is_prerequisite=False,
                status=NOT_STARTED,
                current_level=gap.get("current_level") or "None",
                target_level=gap.get("target_level") or "Beginner",
                priority=gap.get("priority") or "Medium",
                curriculum_status=gap.get("coverage"),
                objective=task.get("tag") or "",
                milestone=task["milestone"],
                advice=task["advice"],
                est_duration=task["est_duration"],
                est_hours=task["est_hours"],
                estimate_source=task["estimate_source"],
            )
            db.add(row)
            db.flush()
            for link in task["links"]:
                db.add(
                    LearningLink(
                        task_id=row.id,
                        title=str(link["title"]),
                        url=str(link["url"]),
                        provider=str(link.get("provider") or ""),
                        level=str(link.get("level") or ""),
                        cost=str(link.get("cost") or ""),
                        tier=None,
                        kind=str(link.get("kind") or ""),
                        source=str(link.get("source") or ""),
                        duration=str(link.get("duration") or ""),
                        last_checked=str(link.get("last_checked") or ""),
                        checked=bool(link.get("checked", True)),
                    )
                )
        try:
            db.commit()
        except IntegrityError as exc:
            db.rollback()
            existing_id = _existing_roadmap_id(db, user.id, job.id, gap["skill"])
            if existing_id:
                raise RoadmapConflict(existing_id) from exc
            raise
        return {"roadmap_id": roadmap.id, "version": roadmap.version, "saved": True}
