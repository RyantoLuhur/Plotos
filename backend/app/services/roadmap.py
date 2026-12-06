"""Roadmap construction and recalculation (deterministic, Python-owned totals)."""

from __future__ import annotations

from datetime import date
from typing import Any

from app.services.links import links_for, suggested_search
from app.services.skills import level_index, skill_key

NOT_STARTED = "not_started"
IN_PROGRESS = "in_progress"
COMPLETED_SELF = "completed_self_reported"
COMPLETED_EVIDENCE = "completed_evidence_linked"
DONE_STATUSES = {COMPLETED_SELF, COMPLETED_EVIDENCE}

MARKING_TO_STATUS = {
    "already_know": COMPLETED_SELF,
    "already_known": COMPLETED_SELF,
    "i_already_know": COMPLETED_SELF,
    "not_sure": IN_PROGRESS,
    "need_study": NOT_STARTED,
    "i_need_to_study": NOT_STARTED,
}

PREREQUISITES: dict[str, str] = {
    "fastapi": "Python",
    "docker": "Linux CLI",
    "cloud deployment basics": "Docker",
    "mlops": "Docker",
    "kubernetes": "Docker",
    "pytorch": "Python",
    "power bi": "SQL",
    "tableau": "SQL",
    "a/b testing": "Statistics",
}

PHASES = [
    (
        "prove",
        "Phase 1 · Prove what you studied",
        "Turn completed coursework into visible, linkable evidence.",
        "Publish one short write-up per proven skill.",
        "A README or notebook per skill, linked from your CV.",
    ),
    (
        "urgent",
        "Phase 2 · Close the urgent gaps",
        "Build the highest-demand missing skills first.",
        "Ship one small end-to-end deliverable.",
        "A working repo with a README that explains the trade-offs.",
    ),
    (
        "broad",
        "Phase 3 · Round out the profile",
        "Cover the remaining preferred and lower-demand requirements.",
        "Extend the portfolio with a second project.",
        "A portfolio page listing two evidence-backed projects.",
    ),
]

PHASE_BY_KEY = {key: (title, objective, project, milestone) for key, title, objective, project, milestone in PHASES}


def _est_hours(gap: dict[str, Any]) -> float:
    if gap.get("gap_type") == "prove":
        return 4.0
    span = max(level_index(gap.get("target_level")) - level_index(gap.get("current_level")), 1)
    return {1: 6.0, 2: 10.0}.get(span, 16.0)


def _phase_key(gap: dict[str, Any]) -> str:
    if gap.get("gap_type") == "prove":
        return "prove"
    return "urgent" if gap.get("priority") == "High" else "broad"


def _advice(gap: dict[str, Any]) -> str:
    citation = gap.get("demand_citation") or "this posting"
    coverage = gap.get("coverage")
    coverage_sentence = ""
    if coverage == "Scheduled for a later year":
        coverage_sentence = "Your curriculum already schedules this later, so keep it light for now."
    elif coverage == "Covered":
        coverage_sentence = "Coursework covered the topic, but your level is not evidenced yet."
    elif coverage == "Unclear":
        coverage_sentence = "The related course title is broad, so treat this as a self-study gap until the outline is checked."
    else:
        coverage_sentence = "Nothing in your confirmed profile or curriculum covers it yet."

    return (
        f"{gap['skill']} appears in {citation}. "
        f"You are at {gap.get('current_level') or 'None'} against a {gap.get('target_level')} target. "
        f"{coverage_sentence}"
    )


def _milestone(gap: dict[str, Any]) -> str:
    if gap.get("gap_type") == "prove":
        return f"A short write-up or notebook that shows {gap['skill']} in use, linked from your CV."
    return f"A small working deliverable that uses {gap['skill']}, with a README explaining the result."


def _task(
    *,
    phase_key: str,
    order_index: int,
    title: str,
    gap: dict[str, Any] | None,
    is_prerequisite: bool = False,
) -> dict[str, Any]:
    phase_title, _objective, _project, _phase_milestone = PHASE_BY_KEY[phase_key]
    skill = title
    hours = 4.0 if is_prerequisite else _est_hours(gap or {})
    links = links_for(skill)
    payload: dict[str, Any] = {
        "phase": phase_title,
        "orderIndex": order_index,
        "title": skill,
        "gapId": (gap or {}).get("gap_id"),
        "taskType": "prerequisite" if is_prerequisite else "target_skill",
        "isPrerequisite": is_prerequisite,
        "status": NOT_STARTED,
        "currentLevel": (gap or {}).get("current_level") or "None",
        "targetLevel": (gap or {}).get("target_level") or "Beginner",
        "priority": (gap or {}).get("priority") or "Medium",
        "curriculumStatus": (gap or {}).get("coverage"),
        "objective": (
            f"Get {skill} to a working level for {gap.get('job_title', 'the target role')}."
            if gap
            else f"Fill the prerequisite for the skills that depend on {skill}."
        ),
        "milestone": _milestone(gap) if gap else f"A minimal {skill} setup you can explain in an interview.",
        "advice": _advice(gap) if gap else f"{skill} is a prerequisite for a higher-priority gap, so it comes first.",
        "estDuration": f"{hours:g} hours",
        "estHours": hours,
        "links": links,
        "suggestedSearch": "" if links else suggested_search(skill),
    }
    return payload


def build_tasks(
    gaps: list[dict[str, Any]], job_title: str, known_skills: set[str]
) -> list[dict[str, Any]]:
    actionable = list(gaps)
    actionable.sort(
        key=lambda gap: (
            {"High": 0, "Medium": 1, "Low": 2}.get(gap.get("priority", "Medium"), 1),
            -int(gap.get("demand_pct") or 0),
            gap["skill"],
        )
    )

    tasks: list[dict[str, Any]] = []
    seen: set[str] = set()
    order = 0

    def add(title: str, gap: dict[str, Any] | None, phase_key: str, prerequisite: bool) -> None:
        nonlocal order
        key = skill_key(title)
        if key in seen:
            return
        seen.add(key)
        order += 1
        task = _task(
            phase_key=phase_key,
            order_index=order,
            title=title,
            gap=gap,
            is_prerequisite=prerequisite,
        )
        if prerequisite:
            # If the prerequisite is itself a selected gap, point at that gap
            # instead of silently inserting it as an unlinked task.
            match = next(
                (item for item in actionable if skill_key(item["skill"]) == key), None
            )
            task["prerequisiteGapId"] = match.get("gap_id") if match else None
        tasks.append(task)

    for gap in actionable:
        gap = {**gap, "job_title": job_title}
        phase_key = _phase_key(gap)
        prerequisite = PREREQUISITES.get(skill_key(gap["skill"]))
        if prerequisite and skill_key(prerequisite) not in known_skills and skill_key(prerequisite) not in seen:
            add(prerequisite, None, phase_key, True)
        add(gap["skill"], gap, phase_key, False)

    # Keep phase order stable: prove, urgent, broad.
    phase_rank = {PHASE_BY_KEY[key][0]: index for index, key in enumerate(["prove", "urgent", "broad"])}
    tasks.sort(key=lambda task: (phase_rank.get(task["phase"], 9), task["orderIndex"]))
    for index, task in enumerate(tasks, start=1):
        task["orderIndex"] = index
    return tasks


def recalculate(
    tasks: list[dict[str, Any]],
    hours_per_week: float | None = None,
    target_date: str | None = None,
) -> dict[str, Any]:
    active = [task for task in tasks if task.get("status") not in DONE_STATUSES]
    total_hours = round(sum(float(task.get("estHours") or 0) for task in active), 1)
    phases = sorted({task["phase"] for task in active})
    summary = (
        f"{len(active)} active task{'s' if len(active) != 1 else ''} · "
        f"{total_hours:g} estimated hours · {len(phases)} phase{'s' if len(phases) != 1 else ''}"
    )

    fit_note = ""
    over_budget = False
    capacity: float | None = None
    if hours_per_week and target_date:
        try:
            deadline = date.fromisoformat(target_date)
            weeks = max((deadline - date.today()).days / 7, 0)
            capacity = round(weeks * hours_per_week, 1)
            if total_hours > capacity:
                over_budget = True
                fit_note = (
                    f"Too long for the target date: {total_hours:g} hours needed vs "
                    f"{capacity:g} available. Start with the first steps and postpone the rest."
                )
            else:
                fit_note = f"Fits the target date: {total_hours:g} hours needed, {capacity:g} available."
        except ValueError:
            fit_note = "Target date is not a valid ISO date, so no time-fit claim is made."

    return {
        "totalHours": total_hours,
        "activeTasks": len(active),
        "summary": summary,
        "fitNote": fit_note,
        "overBudget": over_budget,
        "capacity": capacity,
    }
