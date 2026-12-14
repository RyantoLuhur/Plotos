"""Rule-first validation for a single-skill, step-based roadmap draft.

The LLM may choose the teaching sequence, but Python checks that the draft
still describes exactly one skill, carries the right number of steps for the
level gap, has labelled positive hour estimates, does not invent statistics
or job titles, only shows URLs that the link search actually returned, uses
unique advice per step, and ends with one capstone "publish as proof" step.
"""

from __future__ import annotations

import re
from typing import Any

from app.services.skills import canonical_skill, level_index, skill_key

RESOURCE_MISSING = "No verified resource found"
ESTIMATE_SOURCES = {"llm_estimate", "template_estimate"}
# Broad, non-actionable terms that must not be offered as a roadmap skill.
GENERIC_SKILL_TERMS = {
    "research", "communication", "analysis", "analytical thinking",
    "management", "problem solving", "critical thinking", "leadership",
    "teamwork", "collaboration",
}
# Expected step counts per level span (target index - current index).
# None -> Intermediate (span 2) needs 6-8 steps; Beginner -> Intermediate
# (span 1) needs 3-4 steps.
_STEP_COUNTS = {
    1: (3, 4),
    2: (6, 8),
    3: (8, 10),
}
_MAX_STEPS = 12

_ROLE_WORDS = (
    "engineer|developer|analyst|scientist|manager|designer|specialist|"
    "consultant|architect|administrator|technician|coordinator|director"
)
_ROLE_AT_COMPANY = re.compile(
    rf"\b(?:{_ROLE_WORDS})\s+(?:at|@)\s+([A-Z][\w&.\-]*(?:\s+[A-Z][\w&.\-]*)*)"
)
_PERCENT = re.compile(r"(\d+(?:\.\d+)?)\s*%\s*(?:of|demand|postings|listings)", re.I)
_COUNT = re.compile(r"(\d[\d,]*)\s+(?:postings|listings)", re.I)


def _numbers_in(text: str) -> set[int]:
    return {int(value.replace(",", "")) for value in re.findall(r"\d[\d,]*", text)}


def _unsupported_numbers(text: str, gap: dict[str, Any]) -> list[str]:
    """Return invented percentages/counts quoted in ``text``."""
    issues: list[str] = []
    allowed_pct = (
        {round(float(gap["demand_pct"]))} if gap.get("demand_pct") is not None else set()
    )
    for raw in _PERCENT.findall(text or ""):
        if round(float(raw)) not in allowed_pct:
            issues.append(f"Unsupported demand percentage '{raw}%'.")
    citation_numbers = _numbers_in(str(gap.get("demand_citation") or ""))
    for raw in _COUNT.findall(text or ""):
        if int(raw.replace(",", "")) not in citation_numbers:
            issues.append(f"Unsupported posting count '{raw}'.")
    return issues


# Generic terms that must never be the roadmap topic.
_GENERIC_TERMS = GENERIC_SKILL_TERMS
# Goal -> capstone keywords (PRD v7.1 §7.6.4/7.6.5).
_GOAL_CAPSTONE_HINTS = {
    "pass_interview": {"interview", "explain", "solve", "defend", "case", "whiteboard", "question"},
    "portfolio": {"project", "repo", "repository", "public", "artefact", "artifact", "notebook", "write-up", "writeup", "demo"},
}
# Fields the roadmap schema may carry. focusNote must never add fields.
_DRAFT_FIELDS = {
    "skill", "gap_id", "job_id", "job_title", "company", "overview", "priority",
    "current_level", "target_level", "demand_pct", "demand_citation", "coverage",
    "gap_type", "fit_note", "estimate_source", "estimate_disclaimer", "confidence",
    "warnings", "model", "source", "saved", "existing_roadmap_id", "learner_context",
    "steps", "total_hours", "hours_per_week", "target_date", "phase_data",
}
_PAID_TIERS = {"paid", "paid only", "premium", "premium only", "subscription required"}


def _goal_capstone_ok(step: dict[str, Any], goal: str | None) -> bool:
    if not goal:
        return True
    hints = _GOAL_CAPSTONE_HINTS.get(goal)
    if not hints:
        return True
    text = " ".join(
        str(step.get(field) or "")
        for field in ("topic", "exercise", "title")
    ).lower()
    return any(hint in text for hint in hints)


def _link_is_paid(link: dict[str, Any]) -> bool:
    if link.get("tier"):
        return True
    cost = str(link.get("cost") or "").strip().lower()
    return cost in _PAID_TIERS


def _expected_step_count(gap: dict[str, Any]) -> tuple[int, int]:
    current = level_index(gap.get("current_level") or "None")
    target = level_index(gap.get("target_level") or "Beginner")
    span = max(target - current, 1)
    return _STEP_COUNTS.get(span, (3, _MAX_STEPS))


def _is_generic_skill(skill: str) -> bool:
    return skill_key(skill.lower()) in {skill_key(term) for term in GENERIC_SKILL_TERMS}


def _normalise_advice(advice: str) -> str:
    return re.sub(r"\s+", " ", str(advice or "").strip().lower())


def _check_labels(
    label: str,
    hours: Any,
    estimate_source: str,
    *,
    blocking: list[str],
) -> None:
    if hours is None or float(hours) <= 0:
        blocking.append(f"{label} needs a positive hour estimate.")
    if estimate_source not in ESTIMATE_SOURCES:
        blocking.append(
            f"{label} hours must be labelled llm_estimate or template_estimate."
        )


def validate_roadmap(
    draft: dict[str, Any],
    *,
    gap: dict[str, Any],
    job_title: str,
    company: str,
    allowed_urls: set[str] | None = None,
    learner_context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Validate one draft. ``blocking`` issues require the LLM to be fixed."""
    blocking: list[str] = []
    warnings: list[str] = []
    goal = (learner_context or {}).get("goal")
    free_only = bool((learner_context or {}).get("freeOnly", False))
    focus_note = str((learner_context or {}).get("focusNote") or "")

    # A focus note is data only: when present it must never add fields to the schema.
    if focus_note:
        for key in draft:
            if key not in _DRAFT_FIELDS:
                blocking.append(f"The roadmap returned an unexpected field '{key}'.")

    expected = canonical_skill(str(gap.get("skill") or ""))
    actual = canonical_skill(str(draft.get("skill") or ""))
    if not actual or skill_key(actual) != skill_key(expected):
        blocking.append("The roadmap must target exactly the selected skill.")
    if _is_generic_skill(str(draft.get("skill") or "")):
        blocking.append(
            f"'{draft.get('skill')}' is too general for a roadmap. Pick a concrete "
            "skill (for example, turn 'research' into 'literature review' or "
            "'experiment design', 'communication' into 'technical writing' or "
            "'stakeholder management')."
        )
    if draft.get("job_title") and draft["job_title"] != job_title:
        blocking.append("The draft states a job title that does not match the selected job.")
    if draft.get("company") and draft["company"] != company:
        blocking.append("The draft states a company that does not match the selected job.")
    if draft.get("priority") and draft["priority"] != gap.get("priority"):
        blocking.append("The draft changed the gap priority computed by Python.")
    if draft.get("current_level") and draft["current_level"] != (
        gap.get("current_level") or "None"
    ):
        blocking.append("The draft changed the current skill level computed by Python.")
    if draft.get("target_level") and draft["target_level"] != gap.get("target_level"):
        blocking.append("The draft changed the target skill level computed by Python.")
    if draft.get("demand_pct") is not None:
        expected_pct = gap.get("demand_pct")
        if expected_pct is None or round(float(draft["demand_pct"])) != round(
            float(expected_pct)
        ):
            blocking.append("The draft changed the demand statistic computed by Python.")
    if draft.get("estimate_source") not in ESTIMATE_SOURCES:
        blocking.append("The roadmap hours must be labelled llm_estimate or template_estimate.")

    steps = list(draft.get("steps") or [])
    min_steps, max_steps = _expected_step_count(gap)
    if not min_steps <= len(steps) <= max_steps:
        blocking.append(
            f"A {gap.get('current_level') or 'None'} to {gap.get('target_level')} gap needs "
            f"{min_steps}-{max_steps} steps; this draft has {len(steps)}."
        )
    if len(steps) > _MAX_STEPS:
        blocking.append(f"A roadmap may have at most {_MAX_STEPS} steps.")

    allowed_urls = allowed_urls or set()
    task_count = 0
    seen_advice: set[str] = set()
    capstone_seen = False
    for index, step in enumerate(steps, start=1):
        step_name = str(step.get("title") or f"step {index}")
        is_capstone = bool(step.get("is_capstone"))
        if is_capstone:
            if capstone_seen:
                blocking.append(f"Step '{step_name}': only one capstone step is allowed.")
            capstone_seen = True
            if index != len(steps):
                blocking.append(f"Step '{step_name}': the capstone step must be the last step.")
            # The prompt asks for the topic to be the publishing proof and the
            # milestone to be the published evidence ("repo link", "demo URL"),
            # so either field (or the title) may carry the wording.
            capstone_text = " ".join(
                str(step.get(field) or "") for field in ("milestone", "topic", "title")
            ).lower()
            if "publish" not in capstone_text and "proof" not in capstone_text:
                blocking.append(f"Step '{step_name}': the capstone milestone must be publishing proof.")
            if not _goal_capstone_ok(step, goal):
                blocking.append(
                    f"Step '{step_name}': the capstone does not match the learner goal '{goal}'."
                )
        if not str(step.get("tag") or "").strip():
            blocking.append(f"Step '{step_name}' needs a tag (Learn, Build or Prove).")
        if not str(step.get("topic") or "").strip():
            blocking.append(f"Step '{step_name}' needs a specific topic.")
        if not str(step.get("exercise") or "").strip():
            blocking.append(f"Step '{step_name}' needs one exercise.")
        if not str(step.get("advice") or "").strip():
            blocking.append(f"Step '{step_name}' needs advice.")
        _check_labels(
            f"Step '{step_name}'",
            step.get("est_hours"),
            draft.get("estimate_source") or "",
            blocking=blocking,
        )
        advice_key = _normalise_advice(step.get("advice"))
        if advice_key:
            if advice_key in seen_advice:
                blocking.append(f"Step '{step_name}' repeats advice used by an earlier step.")
            seen_advice.add(advice_key)
        links = list(step.get("links") or [])
        for link in links:
            url = str(link.get("url") or "")
            if url not in allowed_urls:
                blocking.append(
                    f"Step '{step_name}' shows a URL that the search did not return."
                )
            if not url.lower().startswith(("http://", "https://")):
                blocking.append(f"Step '{step_name}' has a broken link URL.")
            if not link.get("checked"):
                blocking.append(f"Step '{step_name}' has a link that failed check_link.")
            if free_only and _link_is_paid(link):
                blocking.append(
                    f"Step '{step_name}' has a paid link while freeOnly is on."
                )
        if not links and not str(step.get("resource_note") or "").strip():
            warnings.append(
                f"Step '{step_name}' has {RESOURCE_MISSING}; a suggested search phrase is shown."
            )
        for field in ("title", "topic", "exercise", "milestone", "advice"):
            for issue in _unsupported_numbers(str(step.get(field) or ""), gap):
                blocking.append(f"Step '{step_name}': {issue}")
        task_count += 1

    if task_count == 0:
        blocking.append("The roadmap has no steps.")
    if not capstone_seen:
        blocking.append("The roadmap needs exactly one capstone step (publish proof) as the last step.")

    for issue in _unsupported_numbers(str(draft.get("overview") or ""), gap):
        blocking.append(f"Overview: {issue}")

    text = " ".join(
        str(draft.get(field) or "")
        for field in ("overview", "job_title", "company")
    ) + " " + " ".join(
        str(value)
        for step in steps
        for value in (
            step.get("topic"),
            step.get("exercise"),
            step.get("milestone"),
            step.get("advice"),
        )
    )
    for captured in _ROLE_AT_COMPANY.findall(text):
        if company and company.lower() not in captured.lower():
            warnings.append(
                f"A different job title at '{captured}' is mentioned; verify it is not invented."
            )

    # focusNote is untrusted data; echoing it as instructions never blocks a valid
    # roadmap (it must not change the validation outcome), but we surface it.
    if focus_note and focus_note.lower() in text.lower():
        warnings.append(
            "The learner focus note appears verbatim in the roadmap; confirm it is used as data, not an instruction."
        )

    confidence = "Low" if blocking else ("Medium" if warnings else "High")
    return {
        "confidence": confidence,
        "issues": list(dict.fromkeys([*blocking, *warnings])),
        "blocking": list(dict.fromkeys(blocking)),
        "warnings": list(dict.fromkeys(warnings)),
        "taskCount": task_count,
        "valid": not blocking,
    }
