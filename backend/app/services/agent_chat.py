"""Career agent that answers from the assessment data Plotos already stores.

Design rules:
- The client sends only IDs and a message. Every fact is loaded server-side.
- The deterministic path is the default and always answers; the LLM only adds
  phrasing and is validated against the same allowlist.
- The agent never mutates data. Actions are UI intents the client executes.
"""

from __future__ import annotations

import json
import re
from typing import Any

from langchain_core.tools import StructuredTool
from sqlalchemy import select

from app.agents.llm import run_structured_agent
from app.db.base import SessionLocal
from app.db.models import AnalysisRun, JobListing, JobMatch, Roadmap, SkillGap, User
from app.schemas.agent import (
    AgentAction,
    AgentActionKind,
    AgentActionOut,
    AgentAskRequest,
    AgentAskResponse,
    AgentEvidence,
    AgentEvidenceOut,
    AgentTurnOut,
)
from app.services.assessment import requirement_evidence
from app.services.roadmap import DONE_STATUSES

SYSTEM_PROMPT = (
    "You are Otty, the career agent inside Plotos. You explain the user's "
    "assessment using only the supplied snapshot. Never invent scores, skills, "
    "jobs or evidence. Keep the reply under 700 characters, concrete and "
    "encouraging. Reply in the same language as the user's message. If the "
    "snapshot is missing data, say so plainly. Always propose one to three "
    "actions from: open_gaps, open_roadmap, explain_job, open_sharewall. Use "
    "open_roadmap only when a gap or roadmap skill exists. Return JSON only."
)

ACTION_LABELS: dict[str, str] = {
    "open_gaps": "Open skill gaps",
    "open_roadmap": "Open roadmap",
    "explain_job": "See why this job matches",
    "open_sharewall": "Share proof on the Wall",
}

_DONE = {status.lower() for status in DONE_STATUSES}


def _intent(message: str) -> str:
    text = message.lower()
    if re.search(r"\b(roadmap|rencana|plan|langkah|next step|next)\b", text):
        return "roadmap"
    if re.search(r"\b(gap|kurang|missing|weak)\b", text):
        return "gaps"
    if re.search(r"\b(kenapa|why|cocok|match|fit|alasan)\b", text):
        return "why"
    if re.search(r"\b(cv|resume|profil|profile)\b", text):
        return "profile"
    return "overview"


def _load_snapshot(
    user_id: str, *, run_id: str, job_id: str | None
) -> dict[str, Any] | None:
    with SessionLocal() as db:
        run = db.get(AnalysisRun, run_id)
        if run is None or run.user_id != user_id:
            return None
        user = db.get(User, user_id)
        if user is None:
            return None

        match: JobMatch | None = None
        job: JobListing | None = None
        if job_id:
            match = db.scalars(
                select(JobMatch)
                .where(JobMatch.job_id == job_id, JobMatch.user_id == user_id)
                .order_by(JobMatch.ranked_at.desc())
            ).first()
            if match is None:
                return None
            job = db.get(JobListing, job_id)
        else:
            match = db.scalars(
                select(JobMatch)
                .join(JobListing, JobMatch.job_id == JobListing.id)
                .where(JobMatch.user_id == user_id, JobListing.run_id == run_id)
                .order_by(JobMatch.match_score.desc())
                .limit(1)
            ).first()
            job = db.get(JobListing, match.job_id) if match else None

        gaps: list[dict[str, Any]] = []
        roadmap: dict[str, Any] | None = None
        if job is not None:
            rows = db.scalars(
                select(SkillGap)
                .where(SkillGap.user_id == user_id, SkillGap.job_id == job.id)
                .order_by(SkillGap.priority.asc(), SkillGap.skill_name.asc())
            ).all()
            priority_order = {"High": 0, "Medium": 1, "Low": 2}
            rows = sorted(
                rows,
                key=lambda row: (
                    priority_order.get(row.priority or "Medium", 1),
                    row.skill_name.lower(),
                ),
            )
            gaps = [
                {
                    "skill": row.skill_name,
                    "priority": row.priority,
                    "reason": row.reason or "",
                    "gapType": row.gap_type,
                    "currentLevel": row.current_level,
                    "targetLevel": row.target_level,
                    "demandCitation": row.demand_citation or "",
                }
                for row in rows[:8]
            ]

            plan = db.scalars(
                select(Roadmap)
                .where(Roadmap.user_id == user_id, Roadmap.job_id == job.id)
                .order_by(Roadmap.updated_at.desc())
            ).first()
            if plan is not None:
                tasks = sorted(plan.tasks, key=lambda task: (task.order_index, task.id))
                done = [task for task in tasks if (task.status or "").lower() in _DONE]
                upcoming = [task for task in tasks if (task.status or "").lower() not in _DONE]
                roadmap = {
                    "id": plan.id,
                    "skillName": plan.skill_name,
                    "summary": plan.summary,
                    "saved": plan.saved,
                    "done": len(done),
                    "total": len(tasks),
                    "nextTask": (
                        {
                            "title": upcoming[0].title,
                            "objective": upcoming[0].objective,
                            "estHours": upcoming[0].est_hours,
                        }
                        if upcoming
                        else None
                    ),
                }

        profile_skills = [
            {
                "skill": skill.skill_name,
                "level": skill.level,
                "confidence": skill.confidence,
                "evidenceType": skill.evidence_type,
                "note": skill.evidence_note,
            }
            for skill in sorted(user.skills, key=lambda item: item.skill_name.lower())
        ][:40]

        evidence_rows = (
            requirement_evidence(db, job, match, user) if job is not None else []
        )

        result = dict(run.result or {})
        return {
            "profile": {
                "name": user.name,
                "targetRole": user.target_role,
                "locationPreference": user.location_preference,
                "studyStatus": user.study_status,
                "skills": profile_skills,
                "courses": [
                    {"name": course.name, "year": course.year}
                    for course in user.courses
                ][:20],
            },
            "run": {
                "roleLabel": result.get("roleLabel"),
                "searchedAt": result.get("searchedAt"),
                "validPostings": result.get("validPostings"),
                "coaching": result.get("coaching"),
            },
            "job": (
                {
                    "id": job.id,
                    "title": job.title,
                    "company": job.company,
                    "location": job.location,
                    "matchScore": match.match_score if match else 0,
                    "matched": list(match.matched if match else []),
                    "unconfirmed": list(match.unconfirmed if match else []),
                    "missing": list(match.missing if match else []),
                    "requirementEvidence": evidence_rows,
                }
                if job is not None
                else None
            ),
            "gaps": gaps,
            "roadmap": roadmap,
        }


def _top_gap_skill(snapshot: dict[str, Any]) -> str | None:
    gaps = snapshot.get("gaps") or []
    if gaps:
        return str(gaps[0]["skill"])
    roadmap = snapshot.get("roadmap") or {}
    if roadmap.get("skillName"):
        return str(roadmap["skillName"])
    job = snapshot.get("job") or {}
    missing = job.get("missing") or []
    return str(missing[0]) if missing else None


def _evidence_for(snapshot: dict[str, Any]) -> list[AgentEvidence]:
    evidence: list[AgentEvidence] = []
    job = snapshot.get("job") or None
    if job:
        total = len(job.get("matched") or []) + len(job.get("unconfirmed") or []) + len(
            job.get("missing") or []
        )
        evidence.append(
            AgentEvidence(
                claim=(
                    f"Match score {job.get('matchScore', 0)}% with "
                    f"{len(job.get('matched') or [])}/{total} requirements matched."
                ),
                source="job",
            )
        )
        for row in job.get("requirementEvidence") or []:
            if row.get("status") == "matched" and row.get("evidence_note"):
                evidence.append(
                    AgentEvidence(
                        claim=f"{row['skill']}: {row['evidence_note']}",
                        source="cv",
                    )
                )
                break

    gaps = snapshot.get("gaps") or []
    if gaps:
        top = gaps[0]
        reason = str(top.get("reason") or "").strip()
        evidence.append(
            AgentEvidence(
                claim=f"{top['skill']} is {top.get('priority', 'Medium')} priority"
                + (f": {reason}" if reason else "."),
                source="gaps",
            )
        )

    roadmap = snapshot.get("roadmap")
    if roadmap:
        evidence.append(
            AgentEvidence(
                claim=f"Roadmap progress {roadmap.get('done', 0)}/{roadmap.get('total', 0)} tasks done.",
                source="roadmap",
            )
        )
    return evidence[:5]


def _finalize_actions(
    raw_actions: list[AgentActionOut],
    *,
    job_id: str | None,
    fallback_skill: str | None,
) -> list[AgentAction]:
    allowed: list[AgentAction] = []
    seen: set[str] = set()
    for raw in raw_actions:
        kind: AgentActionKind = raw.kind
        if kind in seen:
            continue
        if kind in {"open_gaps", "explain_job", "open_roadmap"} and not job_id:
            continue
        skill = None
        if kind == "open_roadmap":
            skill = (raw.skill or fallback_skill or "").strip() or None
            if not skill:
                continue
        seen.add(kind)
        allowed.append(
            AgentAction(
                kind=kind,
                job_id=job_id if kind != "open_sharewall" else None,
                skill=skill,
                label=ACTION_LABELS[kind],
            )
        )
        if len(allowed) >= 3:
            break
    return allowed


def _default_actions(
    intent: str, *, job_id: str | None, skill: str | None
) -> list[AgentActionOut]:
    if intent == "gaps":
        return [
            AgentActionOut(kind="open_gaps", job_id=job_id),
            AgentActionOut(kind="open_roadmap", job_id=job_id, skill=skill),
        ]
    if intent == "roadmap":
        return [
            AgentActionOut(kind="open_roadmap", job_id=job_id, skill=skill),
            AgentActionOut(kind="open_gaps", job_id=job_id),
        ]
    if intent == "profile":
        return [
            AgentActionOut(kind="open_gaps", job_id=job_id),
            AgentActionOut(kind="open_roadmap", job_id=job_id, skill=skill),
        ]
    return [
        AgentActionOut(kind="explain_job", job_id=job_id),
        AgentActionOut(kind="open_gaps", job_id=job_id),
    ]


def _deterministic_reply(snapshot: dict[str, Any], intent: str) -> str:
    profile = snapshot.get("profile") or {}
    name = str(profile.get("name") or "there").split()[0]
    job = snapshot.get("job")
    gaps = snapshot.get("gaps") or []
    roadmap = snapshot.get("roadmap")
    top_skill = _top_gap_skill(snapshot)

    if job is None:
        role = (snapshot.get("run") or {}).get("roleLabel") or "your target role"
        return (
            f"Hi {name}. I couldn't find a ranked job in this run yet, so I can't "
            f"explain a match. Run the assessment for {role} first, then ask me "
            "again and I'll walk through the gaps and roadmap."
        )

    matched = job.get("matched") or []
    missing = job.get("missing") or []
    total = len(matched) + len(job.get("unconfirmed") or []) + len(missing)
    score = job.get("matchScore", 0)
    job_line = (
        f"{job['title']} at {job['company']} is a {score}% profile match "
        f"({len(matched)}/{total} requirements matched)."
    )
    missing_line = (
        f" Still missing: {', '.join(missing[:3])}." if missing else " Every listed requirement is covered."
    )
    gap_line = ""
    if gaps:
        top = gaps[0]
        reason = str(top.get("reason") or "").strip()
        gap_line = f" Priority gap: {top['skill']} ({top.get('priority', 'Medium')})"
        gap_line += f" — {reason}" if reason else "."
    roadmap_line = ""
    if roadmap:
        next_task = roadmap.get("nextTask")
        roadmap_line = (
            f" Your {roadmap.get('skillName') or 'roadmap'} plan is "
            f"{roadmap.get('done', 0)}/{roadmap.get('total', 0)} done."
            + (f" Next: {next_task['title']}." if next_task else " Everything is complete.")
        )
    elif top_skill:
        roadmap_line = f" No roadmap exists for this job yet; {top_skill} is the natural first target."

    if intent == "profile":
        skills = profile.get("skills") or []
        head = (
            f"Hi {name}. I've read your profile: {len(skills)} skills and "
            f"{len(profile.get('courses') or [])} courses on record."
        )
        return head + job_line + gap_line + roadmap_line
    if intent == "gaps":
        return f"Hi {name}. {job_line}{gap_line}{missing_line} Open the gaps page to see why each one matters."
    if intent == "roadmap":
        return f"Hi {name}. {roadmap_line or job_line}{gap_line} Open the roadmap to continue with evidence."
    if intent == "why":
        return f"Hi {name}. {job_line}{missing_line}{gap_line}"
    return f"Hi {name}. {job_line}{gap_line}{roadmap_line}"


def _make_tools(snapshot: dict[str, Any]) -> list[StructuredTool]:
    def get_profile() -> dict[str, Any]:
        """Return the user's profile, skills and courses."""
        return snapshot.get("profile") or {}

    def get_job() -> dict[str, Any]:
        """Return the selected job, its match and requirement evidence."""
        return snapshot.get("job") or {}

    def get_gaps() -> list[dict[str, Any]]:
        """Return the user's skill gaps for the selected job, highest priority first."""
        return snapshot.get("gaps") or []

    def get_roadmap() -> dict[str, Any]:
        """Return the latest roadmap, progress and next task for the selected job."""
        return snapshot.get("roadmap") or {}

    return [
        StructuredTool.from_function(
            func=get_profile,
            name="get_profile",
            description="Read the user's skills, courses and target role.",
        ),
        StructuredTool.from_function(
            func=get_job,
            name="get_job",
            description="Read the selected job, match score and requirement evidence.",
        ),
        StructuredTool.from_function(
            func=get_gaps,
            name="get_gaps",
            description="Read prioritised skill gaps for the selected job.",
        ),
        StructuredTool.from_function(
            func=get_roadmap,
            name="get_roadmap",
            description="Read roadmap progress and the next unfinished task.",
        ),
    ]


def _llm_turn(
    snapshot: dict[str, Any], payload: AgentAskRequest
) -> AgentTurnOut | None:
    prompt = json.dumps(
        {
            "message": payload.message,
            "history": [item.model_dump() for item in payload.history],
            "snapshot": snapshot,
        },
        default=str,
    )[:14000]
    return run_structured_agent(
        schema=AgentTurnOut,
        system_prompt=SYSTEM_PROMPT,
        user_prompt=prompt,
        tools=_make_tools(snapshot),
        max_tool_rounds=2,
        task="coaching",
    )


def answer_agent(user_id: str, payload: AgentAskRequest) -> AgentAskResponse | None:
    snapshot = _load_snapshot(
        user_id,
        run_id=payload.context.run_id,
        job_id=payload.context.job_id,
    )
    if snapshot is None:
        return None

    job = snapshot.get("job") or {}
    job_id = job.get("id") if job else None
    fallback_skill = payload.context.skill or _top_gap_skill(snapshot)
    intent = _intent(payload.message)

    deterministic = AgentAskResponse(
        reply=_deterministic_reply(snapshot, intent),
        actions=_finalize_actions(
            _default_actions(intent, job_id=job_id, skill=fallback_skill),
            job_id=job_id,
            fallback_skill=fallback_skill,
        ),
        evidence=_evidence_for(snapshot),
        used_llm=False,
        mode="deterministic",
    )

    llm_turn = _llm_turn(snapshot, payload)
    if llm_turn is None or not llm_turn.reply.strip():
        return deterministic

    actions = _finalize_actions(
        llm_turn.actions, job_id=job_id, fallback_skill=fallback_skill
    )
    if not actions:
        actions = deterministic.actions

    evidence = [
        AgentEvidence(claim=item.claim, source=item.source)
        for item in llm_turn.evidence
    ][:5] or deterministic.evidence

    return AgentAskResponse(
        reply=llm_turn.reply.strip()[:1200],
        actions=actions,
        evidence=evidence,
        used_llm=True,
        mode="llm",
    )
