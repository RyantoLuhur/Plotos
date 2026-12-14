"""Deterministic scoring, demand statistics and gap priority."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Iterable

from app.services.coverage import COVERED, SCHEDULED, classify_coverage
from app.services.fairness import scoring_record
from app.services.skills import (
    level_factor,
    level_index,
    skill_key,
    target_level_for,
)

_YEARS_RE = re.compile(r"\b(\d+)\s*(?:\+|to|-|–)?\s*(\d+)?\s*(?:years?|yrs?)\b", re.I)


@dataclass
class MatchResult:
    score: int
    matched: list[str] = field(default_factory=list)
    unconfirmed: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)


def _experience_education_factor(
    experience_level: str | None,
    user_education: str | None,
    study_status: str | None,
    project_count: int = 0,
) -> float | None:
    """Evaluate stated experience/education requirements on a 0.0-1.0 scale.

    Returns ``None`` when no explicit experience/education signal is stated so
    postings without stated requirements keep their pure skill-coverage score.
    """
    text = (experience_level or "").strip().lower()
    if not text:
        return None

    factors: list[float] = []
    years_match = _YEARS_RE.search(text)
    if years_match:
        min_years = int(years_match.group(1))
        if min_years <= 1:
            factors.append(1.0)
        elif min_years == 2:
            factors.append(0.75 if (study_status == "graduated" or project_count > 0) else 0.55)
        else:
            factors.append(0.35 if study_status == "graduated" else 0.2)
    elif any(term in text for term in ("intern", "undergraduate", "student", "fresh graduate", "entry")):
        factors.append(1.0)

    edu = (user_education or "").strip().lower()
    if any(term in text for term in ("phd", "doctorate")):
        factors.append(1.0 if ("phd" in edu or "doctorate" in edu) else 0.3)
    elif any(term in text for term in ("master", "msc", "m.sc", "meng")):
        factors.append(1.0 if any(t in edu for t in ("master", "msc", "meng", "phd")) else 0.5)
    elif any(term in text for term in ("bachelor", "degree", "beng", "bsc", "bs ", "ba ")):
        if any(t in edu for t in ("bachelor", "beng", "bsc", "bs", "ba", "master", "phd")) or study_status in {"studying", "graduated"}:
            factors.append(1.0)
        else:
            factors.append(0.5)

    if not factors:
        return None
    return sum(factors) / len(factors)


def score_requirements(
    requirements: Iterable[Any],
    user_skills: Iterable[Any],
    courses: Iterable[Any] | None = None,
    study_year: str | None = None,
    *,
    experience_level: str | None = None,
    user_education: str | None = None,
    study_status: str | None = None,
    project_count: int = 0,
) -> MatchResult:
    """requirements: objects/dicts with skill_name + requirement_type; skills: DB UserSkill.

    Courses are not proof of a skill, but a matching course title means the
    requirement is covered by coursework rather than genuinely missing.
    Stated experience or education requirements contribute a 0.5 weight check
    when present on the posting.
    """
    by_key = {skill_key(getattr(skill, "skill_name", "")): skill for skill in user_skills}
    course_list = list(courses) if courses is not None else []

    total_weight = 0.0
    earned = 0.0
    result = MatchResult(score=0)

    for requirement in requirements:
        clean = scoring_record(requirement)
        skill_name = clean["skill"]
        req_type = clean["type"]
        weight = 1.0 if req_type == "required" else 0.5
        total_weight += weight

        skill = by_key.get(skill_key(skill_name))
        kind = clean["kind"]

        if kind in {"credential", "license"}:
            # Binary: the user either has the credential or does not.
            if skill is not None and level_index(skill.level) > 0:
                result.matched.append(skill_name)
                earned += weight
            else:
                result.missing.append(skill_name)
            continue

        if kind in {"experience", "language"}:
            target = level_index(clean["level_hint"]) if clean["level_hint"] else 0
            if skill is None:
                result.missing.append(skill_name)
            elif target and level_index(skill.level) < target:
                result.unconfirmed.append(skill_name)
                earned += weight * 0.4
            else:
                result.matched.append(skill_name)
                earned += weight * max(level_factor(skill.level), 0.4)
            continue

        if skill is None or level_index(skill.level) == 0:
            coverage = classify_coverage(skill_name, course_list, study_year) if course_list else None
            if coverage and coverage.status in {COVERED, SCHEDULED}:
                result.unconfirmed.append(skill_name)
                earned += weight * 0.4
            else:
                result.missing.append(skill_name)
            continue

        if skill.confidence == "Low":
            result.unconfirmed.append(skill_name)
            earned += weight * 0.4
        else:
            result.matched.append(skill_name)
            earned += weight * max(level_factor(skill.level), 0.4)

    exp_factor = _experience_education_factor(
        experience_level, user_education, study_status, project_count
    )
    if exp_factor is not None and total_weight > 0:
        total_weight += 0.5
        earned += 0.5 * exp_factor

    if total_weight:
        result.score = round((earned / total_weight) * 100)
    return result


def valid_postings(postings: Iterable[Any]) -> list[Any]:
    return [
        posting
        for posting in postings
        if getattr(posting, "retrieval_status", "Verified active") == "Verified active"
    ]


def demand_stats(requirements_by_posting: Iterable[list[Any]]) -> list[dict[str, Any]]:
    """Percentage of valid postings that mention each skill (Pandas-backed)."""
    from app.tools import analyze_skill_demand

    return analyze_skill_demand(requirements_by_posting)


def compute_gap_priority(
    demand_pct: float | None,
    requirement_type: str,
    current_level: str | None,
    target_level: str | None,
    *,
    is_prerequisite: bool = False,
) -> tuple[str, float, str]:
    """Returns (priority, score, reason). Priority = demand x weight x gap size."""
    req_kind = "preferred" if str(requirement_type).lower() == "preferred" else "required"
    weight = 1.0 if req_kind == "required" else 0.5
    target = target_level or target_level_for(req_kind)
    gap = max(level_index(target) - level_index(current_level), 1)
    prereq_boost = 0.12 if is_prerequisite else 0.0

    if demand_pct is None:
        base_score = weight * 0.3 * gap + prereq_boost
        if req_kind == "required":
            priority = "High" if gap >= 2 or is_prerequisite else "Medium"
        else:
            priority = "Medium" if is_prerequisite and gap >= 2 else "Low"
        prereq_note = " + prerequisite order adjustment" if is_prerequisite else ""
        reason = (
            f"no valid demand figure; prioritised from posting's {req_kind} flag "
            f"x {gap}-level gap ({current_level or 'None'} to {target}){prereq_note}"
        )
        return priority, base_score, reason

    demand = demand_pct / 100
    score = demand * weight * gap + prereq_boost

    if score >= 0.45:
        priority = "High"
    elif score >= 0.25:
        priority = "Medium"
    else:
        priority = "Low"

    prereq_note = " + 0.12 prerequisite adjustment" if is_prerequisite else ""
    reason = (
        f"{round(demand_pct)}% demand x {req_kind} weight x {gap}-level gap "
        f"({current_level or 'None'} to {target}){prereq_note} = {score:.2f}"
    )
    return priority, score, reason
