"""Pydantic output contracts for each LLM agent.

Numeric fields are deliberately absent: agents may quote numbers that Python
computed, but they cannot return a score, percentage or duration that the
system will trust.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class SkillNote(BaseModel):
    skill: str
    evidence_type: str = "CV mention"
    confidence: Literal["Low", "Medium", "High"] = "Low"
    rationale: str = ""


class CurriculumNote(BaseModel):
    requirement: str
    course_name: str | None = None
    year: str | None = None
    status: Literal[
        "Covered",
        "Scheduled for a later year",
        "Unclear",
        "Not found in the provided curriculum",
    ] = "Unclear"
    rationale: str = ""


class ProfileAnalysisOutput(BaseModel):
    """Profile Analyst: CV-only or CV + curriculum."""

    mode: Literal["cv_only", "cv_curriculum"]
    summary: str
    skills: list[SkillNote] = Field(default_factory=list)
    curriculum_notes: list[CurriculumNote] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class MarketObservation(BaseModel):
    topic: str
    detail: str
    evidence: str = ""


class MarketIntelligenceOutput(BaseModel):
    """Market Intelligence: analysis only; numbers stay in Python."""

    summary: str
    observations: list[MarketObservation] = Field(default_factory=list)
    risks: list[str] = Field(default_factory=list)
    source_notes: list[str] = Field(default_factory=list)


class CoachStep(BaseModel):
    focus: str
    action: str
    why: str = ""
    evidence: str = ""


class CareerCoachOutput(BaseModel):
    """Career Coach: roadmap advice grounded in Python-computed gaps."""

    headline: str
    advice: list[CoachStep] = Field(default_factory=list)
    next_project: str = ""
    warnings: list[str] = Field(default_factory=list)


class SkillRoadmapLinkCandidate(BaseModel):
    title: str = ""
    url: str = ""


class SkillRoadmapStepOutput(BaseModel):
    """One step in a single-skill, sequential roadmap. Hours are LLM estimates."""

    title: str
    tag: str = "Learn"  # "Learn", "Build" or "Prove"
    topic: str = ""
    exercise: str = ""
    milestone: str = ""
    advice: str = ""
    est_hours: float = Field(gt=0, le=200)
    links: list[SkillRoadmapLinkCandidate] = Field(default_factory=list)
    is_capstone: bool = False


class SkillRoadmapOutput(BaseModel):
    """Career Coach: one selected skill, sequential steps, LLM hour estimates.

    This is the one place where the LLM may propose hour estimates. Python
    labels them, sums them, validates them and never treats them as measured.
    Steps are ordered; the last step must be the capstone "publish proof"
    step. The step count adapts to the level gap.
    """

    skill: str
    overview: str = ""
    steps: list[SkillRoadmapStepOutput] = Field(default_factory=list)


class RoadmapRationaleOutput(BaseModel):
    """Structured, user-facing explanation of why a roadmap is shaped this way."""

    summary: str = Field(default="")
    whyThisPlan: str = Field(default="")
    doFirst: list[str] = Field(default_factory=list)
    postpone: list[str] = Field(default_factory=list)


class SimilarRoadmapCheck(BaseModel):
    """LLM decision: does a saved roadmap cover substantially the same course?"""

    similar: bool = False
    roadmap_id: str = ""
    reason: str = Field(default="", max_length=240)


class EvidenceValidationOutput(BaseModel):
    """LLM opinion for ambiguous validator cases only."""

    decision: Literal["pass", "retry", "warn"] = "warn"
    confidence: Literal["Low", "Medium", "High"] = "Low"
    issues: list[str] = Field(default_factory=list)
    notes: str = ""
