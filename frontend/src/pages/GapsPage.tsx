import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import { WorkspaceStepper } from "../components/WorkspaceStepper";
import {
  StatusBadge,
  TONE_SOLID,
  TONE_STYLE,
  labelForGapType,
  toneForGapType,
} from "../components/StatusBadge";
import {
  GAP_ROWS,
  type CoverageConfidence,
  type CoverageStatus,
  type GapRow,
  type GapType,
  type RequirementWeight,
} from "../data/previewData";
import {
  deriveSkillConfidence,
  getMarketSnapshot,
  LOW_SAMPLE_THRESHOLD,
  type BackendGapsResponse,
  type CourseItem,
  type JobPostingItem,
  type MarketSkillStat,
  type ReassessSummary,
  type SkillItem,
  type StudyYear,
} from "../types/assessment";

interface GapsPageProps {
  job: JobPostingItem | null;
  confirmedSkills: SkillItem[];
  courses: CourseItem[];
  studyYear: StudyYear;
  targetRole?: string;
  hasCurriculum: boolean;
  liveMode?: boolean;
  onNavigateStep: (step: 1 | 2 | 3 | 4 | 5) => void;
  onOpenRoadmap?: (jobId: string, skill: string) => void;
  onReassess?: () => void;
  reassessBusy?: boolean;
  reassessSummary?: ReassessSummary | null;
  onConfirmSkill?: (skillName: string) => void;
  onBackHome: () => void;
}

type Priority = "High" | "Medium" | "Low";
type GapCategory = "technical" | "soft" | "credential";

interface AnalyzedGap {
  skill: string;
  current: string;
  target: string;
  gapSize: number;
  priority: Priority;
  gapType: GapType;
  requirementWeight: RequirementWeight;
  requirementKind: string;
  category: GapCategory;
  demandCitation: string;
  demandPct?: number;
  priorityReason: string;
  coverage?: CoverageStatus;
  coverageConfidence?: CoverageConfidence;
  mappingReason?: string;
  courseNote?: string;
  source: "missing" | "unconfirmed";
}

const CREDENTIAL_RE =
  /\b(bachelor'?s?|master'?s?|ph\.?d\.?|doctorate|diploma|degree|undergraduate|graduate|gpa|cpa|cfa|acca|ca\b|bar\s+exam|pe\s+licen[cs]e|licen[cs]e[ds]?|certification|certified|years?\s+(of\s+)?experience|internship\s+experience|work\s+experience|prior\s+experience|relevant\s+experience|willingness\s+to\s+(work|travel|relocate)|driver'?s?\s+licen[cs]e|security\s+clearance|work\s+authorization)\b/i;

const SOFT_SKILL_RE =
  /\b(communication|teamwork|collaboration|leadership|interpersonal|presentation|stakeholder|problem[\s-]solving|analytical\s+(skills?|thinking)|critical\s+thinking|time\s+management|adaptability|self[\s-]motivated|attention\s+to\s+detail|detail[\s-]oriented|negotiation|mentoring|coaching|coordination|customer\s+service|client\s+relations|work\s+ethic|organizational\s+skills?|multitasking|fast[\s-]paced|english|mandarin|bahasa|japanese|korean|german|french|spanish|bilingual|multilingual|language\s+proficiency)\b/i;

function classifyGapCategory(skill: string, kind?: string): GapCategory {
  const k = (kind ?? "").trim().toLowerCase();
  if (k === "credential" || k === "license" || k === "experience") return "credential";
  if (k === "soft_skill" || k === "language") return "soft";
  if (CREDENTIAL_RE.test(skill)) return "credential";
  if (SOFT_SKILL_RE.test(skill)) return "soft";
  return "technical";
}

function labelForRequirementCategory(kind: string, category: GapCategory): string {
  const k = kind.trim().toLowerCase();
  if (category === "credential") {
    if (k === "license" || /\b(cpa|cfa|acca|licen[cs]e|bar\s+exam)\b/i.test(kind)) return "License";
    if (k === "experience") return "Experience";
    return "Credential";
  }
  if (k === "language") return "Language";
  return "Soft skill";
}

const PRIORITY_RANK: Record<Priority, number> = { High: 0, Medium: 1, Low: 2 };
const LEVELS = ["None", "Beginner", "Intermediate", "Advanced"] as const;

const norm = (value: string) => value.trim().toLowerCase();

function matchGapRow(skill: string): GapRow | undefined {
  const s = norm(skill);
  return GAP_ROWS.find((row) => {
    const r = norm(row.skill);
    return r === s || r.includes(s) || s.includes(r) || r.split(" ")[0] === s.split(" ")[0];
  });
}

function demandFor(stats: MarketSkillStat[], skill: string) {
  const s = norm(skill);
  return stats.find(
    (stat) =>
      norm(stat.skill).includes(s) ||
      s.includes(norm(stat.skill).split(" ")[0]) ||
      norm(stat.skill).split(" / ")[0] === s,
  );
}

function yearNumber(year: string) {
  const value = Number.parseInt(year.replace(/\D/g, ""), 10);
  return Number.isNaN(value) ? 0 : value;
}

const COURSE_STOPWORDS = new Set([
  "and", "the", "for", "with", "from", "into", "using", "use", "skills", "skill",
  "methods", "method", "software", "tools", "tool", "language", "analysis",
  "engineering", "standards", "standard", "regulations", "proficiency", "diploma",
  "data", "process", "system", "systems", "management", "design", "development",
  "improvement", "basic", "basics", "fundamentals",
]);

function hasWholeWord(title: string, word: string) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\b`, "i").test(title);
}

function courseForSkill(courses: CourseItem[], skill: string): CourseItem | undefined {
  const s = norm(skill);
  let curated: string[] | null = null;

  if (s.includes("sql")) curated = ["sql", "database"];
  else if (s.includes("fastapi")) curated = ["fastapi", "mlops", "deployment", "api", "serving"];
  else if (s.includes("docker")) curated = ["docker", "container", "mlops", "devops", "deployment"];
  else if (s.includes("cloud")) curated = ["cloud", "aws", "azure", "gcp"];
  else if (s.includes("power bi")) curated = ["power bi", "business intelligence", "visualization"];
  else if (s.includes("a/b")) curated = ["a/b", "experiment", "statistics"];
  else if (s.includes("pytorch")) curated = ["pytorch", "deep learning"];

  if (curated) {
    return courses.find((course) => {
      const title = norm(course.courseName);
      return curated!.some((keyword) => hasWholeWord(title, keyword));
    });
  }

  const words = s.split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !COURSE_STOPWORDS.has(w));
  if (words.length === 0) return undefined;
  const minHits = words.length === 1 ? 1 : 2;
  return courses.find((course) => {
    const title = norm(course.courseName);
    if (title.includes(s)) return true;
    const hits = words.filter((w) => hasWholeWord(title, w)).length;
    return hits >= minHits;
  });
}

function levelIndex(value: string) {
  const v = norm(value);
  for (let i = LEVELS.length - 1; i >= 0; i -= 1) {
    if (v.includes(norm(LEVELS[i]))) return i;
  }
  return 0;
}

function hostnameOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "source posting";
  }
}

function LevelProgress({
  current,
  target,
  gapSize,
  tone,
}: {
  current: string;
  target: string;
  gapSize: number;
  tone: "positive" | "warning" | "danger" | "neutral" | "brand";
}) {
  const currentIdx = levelIndex(current);
  const targetIdx = Math.max(levelIndex(target), currentIdx + 1);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span style={{ color: "var(--color-graphite)" }}>
          Current: <strong style={{ color: "var(--color-ink)" }}>{current}</strong>
        </span>
        <span className="tabular-nums" style={{ color: "var(--color-pewter)" }}>
          Gap: {gapSize} {gapSize === 1 ? "level" : "levels"}
        </span>
        <span style={{ color: "var(--color-graphite)" }}>
          Target: <strong style={{ color: "var(--color-ink)" }}>{target}</strong>
        </span>
      </div>
      <div
        className="flex items-center gap-1"
        role="img"
        aria-label={`Current level ${current}, target level ${target}`}
      >
        {LEVELS.map((level, index) => {
          const isCurrent = index <= currentIdx;
          const isTarget = index > currentIdx && index <= targetIdx;
          return (
            <span
              key={level}
              className="h-1.5 flex-1 rounded-full"
              style={{
                backgroundColor: isCurrent
                  ? TONE_SOLID[tone]
                  : isTarget
                    ? TONE_STYLE[tone].border
                    : "var(--color-fog)",
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

export function GapsPage({
  job,
  confirmedSkills,
  courses,
  studyYear,
  targetRole,
  hasCurriculum,
  liveMode = false,
  onNavigateStep,
  onOpenRoadmap,
  onReassess,
  reassessBusy = false,
  reassessSummary = null,
  onConfirmSkill,
  onBackHome,
}: GapsPageProps) {
  const [backendAnalysis, setBackendAnalysis] = useState<BackendGapsResponse | null>(null);
  const [gapsLoading, setGapsLoading] = useState(() => Boolean(liveMode && job?.id));
  const [gapsError, setGapsError] = useState("");

  useEffect(() => {
    if (!liveMode || !job?.id) {
      setBackendAnalysis(null);
      setGapsLoading(false);
      return;
    }
    let cancelled = false;
    setBackendAnalysis(null);
    setGapsLoading(true);
    setGapsError("");
    void api<BackendGapsResponse>(`/jobs/${encodeURIComponent(job.id)}/gaps`)
      .then((res) => {
        if (!cancelled) setBackendAnalysis(res);
      })
      .catch((reason: Error) => {
        if (!cancelled) setGapsError(reason.message);
      })
      .finally(() => {
        if (!cancelled) setGapsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [liveMode, job?.id]);

  const isAwaitingBackendGaps = Boolean(
    liveMode && job?.id && (gapsLoading || (!backendAnalysis && !gapsError)),
  );

  const market = job ? getMarketSnapshot(job.roleFamily) : null;
  const sampleTotal = backendAnalysis?.sample?.n ?? market?.totalListings ?? 0;
  const sampleSource = backendAnalysis?.sample?.source ?? backendAnalysis?.sample?.provider ?? market?.source ?? "Live search";
  const samplePeriod = backendAnalysis?.sample?.period ?? backendAnalysis?.sample?.searchedAt ?? market?.period ?? "";
  const sampleScope = backendAnalysis?.sample?.scope ?? job?.searchLocation ?? "";
  const isLowSample = sampleTotal < LOW_SAMPLE_THRESHOLD;
  const validatorConfidence = backendAnalysis?.validator?.confidence ?? (isLowSample ? "Low" : "High");

  const analysis = useMemo(() => {
    if (liveMode && backendAnalysis) {
      const mapped: AnalyzedGap[] = backendAnalysis.gaps.map((g) => {
        const requirementKind = (g.requirementKind ?? "skill").trim().toLowerCase();
        const category = classifyGapCategory(g.skill, requirementKind);
        return {
          skill: g.skill,
          current: g.currentLevel,
          target: g.targetLevel,
          gapSize: g.gapSize ?? Math.max(levelIndex(g.targetLevel) - levelIndex(g.currentLevel), 1),
          priority: g.priority,
          gapType: g.gapType,
          requirementWeight: (g.requirementType === "Preferred" ? "Preferred" : "Required") as RequirementWeight,
          requirementKind,
          category,
          demandCitation: g.demandCitation,
          demandPct: g.demandPct ?? undefined,
          priorityReason: g.priorityReason ?? "",
          coverage: (g.coverage ?? undefined) as CoverageStatus | undefined,
          coverageConfidence: (g.coverageConfidence ?? undefined) as CoverageConfidence | undefined,
          mappingReason: g.coverageReason ?? undefined,
          courseNote: g.courseName ? `${g.courseName}${g.courseYear ? ` (${g.courseYear})` : ""}` : undefined,
          source: g.gapType === "prove" ? "unconfirmed" : "missing",
        };
      });
      const technical = mapped.filter((g) => g.category === "technical");
      return {
        prove: technical.filter((g) => g.gapType === "prove"),
        learn: technical.filter(
          (g) => g.gapType === "learn" || g.gapType === "unclear" || g.gapType === "scheduled",
        ),
        scheduledCount: technical.filter((g) => g.gapType === "scheduled").length,
        soft: mapped.filter((g) => g.category === "soft"),
        credentials: mapped.filter((g) => g.category === "credential"),
      };
    }

    if (!job || !market) {
      return {
        prove: [] as AnalyzedGap[],
        learn: [] as AnalyzedGap[],
        scheduledCount: 0,
        soft: [] as AnalyzedGap[],
        credentials: [] as AnalyzedGap[],
      };
    }

    const isNowConfirmed = (skill: string) => {
      const found = confirmedSkills.find((s) => norm(s.name) === norm(skill));
      return found ? deriveSkillConfidence(found) !== "Low" : false;
    };

    const analyze = (skill: string, source: "missing" | "unconfirmed"): AnalyzedGap => {
      const row = matchGapRow(skill);
      const demand = demandFor(market.stats, skill);

      let priority: Priority;
      if (row) {
        priority = row.priority;
      } else if (source === "unconfirmed") {
        priority = "Medium";
      } else if (demand) {
        priority = demand.demandPct >= 50 ? "High" : demand.demandPct >= 30 ? "Medium" : "Low";
      } else {
        priority = "Medium";
      }

      // Without a curriculum there is nothing to schedule against, so a "taught later"
      // row from the preview data must not leak into a CV-only analysis.
      const baseGapType: GapType = hasCurriculum
        ? (row?.gapType ??
          (source === "unconfirmed"
            ? "prove"
            : demand?.status === "scheduled"
              ? "scheduled"
              : "learn"))
        : source === "unconfirmed"
          ? "prove"
          : "learn";

      const requirementWeight: RequirementWeight = row?.requirementWeight ?? "Required";
      // Prefer the live snapshot for the selected role so a Data Analyst target does not
      // quote AI/ML demand figures.
      const demandCitation = demand
        ? `${demand.demandPct}% of ${market.totalListings} illustrative ${market.roleLabel} postings (static sample, ${market.period})`
        : (row?.demandCitation ?? "flagged from this posting");

      const current = row?.current ?? (source === "unconfirmed" ? "CV only" : "Not evidenced");
      const target = row?.target ?? "Working proficiency";

      const matchedCourse = hasCurriculum ? courseForSkill(courses, skill) : undefined;
      const courseIsLater = matchedCourse
        ? yearNumber(matchedCourse.year ?? "") > yearNumber(studyYear)
        : false;
      const skillKey = norm(skill).split(/[^a-z0-9]+/).filter(Boolean)[0] ?? norm(skill);
      const titleNamesSkill = matchedCourse
        ? norm(matchedCourse.courseName).includes(skillKey)
        : false;

      let gapType = baseGapType;
      let coverage: CoverageStatus | undefined;
      let coverageConfidence: CoverageConfidence | undefined;
      let mappingReason: string | undefined;
      let courseNote: string | undefined;

      if (hasCurriculum) {
        if (!matchedCourse) {
          coverage = "Not found in the provided curriculum";
          coverageConfidence = "Low";
          gapType =
            baseGapType === "prove" || baseGapType === "scheduled" ? "learn" : baseGapType;
          mappingReason = `No course title matched “${skill}” in the provided curriculum. This means not found in this upload, not that the university does not teach it.`;
          courseNote = "No course title matched.";
        } else {
          courseNote = `${matchedCourse.courseName} (${matchedCourse.year})`;

          if (baseGapType === "learn" && !titleNamesSkill) {
            coverage = "Unclear";
            coverageConfidence = "Low";
            gapType = "learn";
            mappingReason = `Title match only: “${matchedCourse.courseName}” (${matchedCourse.year}) is related, but the title does not name ${skill}. Marked unclear, not “not found”.`;
          } else if (courseIsLater) {
            coverage = "Scheduled for a later year";
            coverageConfidence = "Medium";
            gapType = "scheduled";
            mappingReason = `Title match only: “${matchedCourse.courseName}” (${matchedCourse.year}). It comes after your current year, so it is not an urgent gap.`;
          } else if (baseGapType === "prove") {
            coverage = "Unclear";
            coverageConfidence = "Medium";
            gapType = "prove";
            mappingReason = `Title match only: “${matchedCourse.courseName}” (${matchedCourse.year}). A course title alone does not establish coverage or mastery. Review its learning outcomes and your evidence.`;
          } else if (baseGapType === "unclear") {
            coverage = "Unclear";
            coverageConfidence = "Low";
            gapType = "unclear";
            mappingReason = `Title match only: “${matchedCourse.courseName}” (${matchedCourse.year}). The title is broad and the upload has no syllabus detail, so coverage cannot be confirmed.`;
          } else {
            coverage = "Unclear";
            coverageConfidence = "Low";
            gapType = "learn";
            mappingReason = `Title match only: “${matchedCourse.courseName}” (${matchedCourse.year}). The title suggests the topic, but it does not name ${skill}, so exposure is not guaranteed.`;
          }
        }
      }

      const category = classifyGapCategory(skill);

      return {
        skill,
        current,
        target,
        gapSize: Math.max(levelIndex(target) - levelIndex(current), 1),
        priority,
        gapType,
        requirementWeight,
        requirementKind: category === "credential" ? "credential" : category === "soft" ? "soft_skill" : "skill",
        category,
        demandCitation,
        demandPct: demand?.demandPct,
        priorityReason: `${demand ? `${demand.demandPct}% demand` : "posting requirement"} × ${requirementWeight.toLowerCase()} × ${target} gap`,
        coverage,
        coverageConfidence,
        mappingReason,
        courseNote,
        source,
      };
    };

    const gaps: AnalyzedGap[] = [];
    job.missingSkills.forEach((skill) => gaps.push(analyze(skill, "missing")));
    job.unconfirmedSkills.forEach((skill) => {
      if (!isNowConfirmed(skill)) gaps.push(analyze(skill, "unconfirmed"));
    });

    gaps.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);

    const technical = gaps.filter((g) => g.category === "technical");
    return {
      prove: technical.filter((g) => g.gapType === "prove"),
      learn: technical.filter(
        (g) => g.gapType === "learn" || g.gapType === "unclear" || g.gapType === "scheduled",
      ),
      scheduledCount: technical.filter((g) => g.gapType === "scheduled").length,
      soft: gaps.filter((g) => g.category === "soft"),
      credentials: gaps.filter((g) => g.category === "credential"),
    };
  }, [liveMode, backendAnalysis, job, market, hasCurriculum, confirmedSkills, courses, studyYear]);

  const totalGaps = analysis.prove.length + analysis.learn.length;

  const evidenced = useMemo(() => {
    if (liveMode && backendAnalysis?.evidenced) {
      return backendAnalysis.evidenced.map((item) => ({
        skill: item.skill,
        note: item.note?.trim() || "Confirmed in your profile.",
        level: item.level,
        confidence: item.confidence,
        evidenceType: item.evidenceType,
      }));
    }
    if (!job) return [];
    return job.matchedSkills.map((skill) => {
      const found = confirmedSkills.find((s) => norm(s.name) === norm(skill));
      return {
        skill,
        note: found?.evidenceNote?.trim() || "Confirmed in your profile.",
        level: found?.level,
        confidence: found ? deriveSkillConfidence(found) : "Low",
        evidenceType: found?.evidenceType,
      };
    });
  }, [liveMode, backendAnalysis, job, confirmedSkills]);

  /* ---------------- Empty state ---------------- */
  if (!job || (!market && !backendAnalysis)) {
    return (
      <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-warm-fog)" }}>
        <WorkspaceStepper currentStep={4} onNavigateStep={onNavigateStep} onBackHome={onBackHome} />
        <main className="flex-1 py-16">
          <div className="max-w-[640px] mx-auto px-5 sm:px-8">
            <div
              className="rounded-[12px] p-8 text-center space-y-3 border"
              style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
            >
              <h1 className="text-2xl font-semibold" style={{ color: "var(--color-ink)", letterSpacing: "-0.02em" }}>
                Pick a job first.
              </h1>
              <p className="text-sm" style={{ color: "var(--color-graphite)" }}>
                Gap analysis runs against one posting from Step 03.
              </p>
              <button
                type="button"
                onClick={() => onNavigateStep(3)}
                className="btn-glass-primary px-5 py-2.5 text-sm font-semibold rounded-[12px] cursor-pointer"
              >
                Go to Ranked Jobs
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const renderGapCard = (gap: AnalyzedGap) => {
    const isScheduledLater = gap.gapType === "scheduled";
    const displayGapType: GapType = isScheduledLater ? "learn" : gap.gapType;
    const tone = toneForGapType(displayGapType);
    const showCourseNote =
      gap.courseNote &&
      (!gap.mappingReason || !gap.mappingReason.toLowerCase().includes(gap.courseNote.replace(/\.$/, "").toLowerCase()));

    return (
      <article
        key={`${gap.source}-${gap.skill}`}
        className="flex flex-col justify-between rounded-[12px] border p-4 sm:p-5 gap-3.5 transition-colors"
        style={{
          backgroundColor: "var(--color-paper)",
          borderColor: "var(--color-mist)",
        }}
      >
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-sm sm:text-base font-semibold leading-snug" style={{ color: "var(--color-ink)" }}>
              {gap.skill}
            </h3>
            <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
              {hasCurriculum && isScheduledLater && (
                <StatusBadge tone="neutral">Coming in curriculum</StatusBadge>
              )}
              <StatusBadge tone={tone}>
                {labelForGapType(displayGapType)}
              </StatusBadge>
            </div>
          </div>

          <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
            {gap.priority} priority · {gap.requirementWeight} · {gap.demandCitation}
          </p>

          <LevelProgress current={gap.current} target={gap.target} gapSize={gap.gapSize} tone={tone} />

          {hasCurriculum && gap.coverage && (
            <p className="text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
              <span className="font-semibold" style={{ color: "var(--color-ink)" }}>
                {gap.coverage}
              </span>
              {showCourseNote ? ` · ${gap.courseNote}` : ""}
              {gap.mappingReason ? ` · ${gap.mappingReason}` : ""}
            </p>
          )}
        </div>

        <div
          className="pt-3 border-t flex flex-wrap items-center justify-between gap-2"
          style={{ borderColor: "var(--color-fog)" }}
        >
          <div className="flex flex-wrap items-center gap-2">
            {gap.gapType === "prove" && (
              <>
                <button
                  type="button"
                  onClick={() => onConfirmSkill?.(gap.skill)}
                  className="text-xs font-semibold px-3 py-1.5 rounded-[10px] border cursor-pointer transition-colors"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                >
                  Confirm level
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateStep(2)}
                  className="text-xs font-medium px-2 py-1.5 rounded-[10px] cursor-pointer hover:underline underline-offset-2"
                  style={{ color: "var(--color-graphite)" }}
                >
                  Link project
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() =>
              job && onOpenRoadmap ? onOpenRoadmap(job.id, gap.skill) : onNavigateStep(5)
            }
            className="ml-auto text-xs font-semibold px-3 py-1.5 rounded-[10px] border cursor-pointer transition-colors"
            style={{
              backgroundColor: "var(--color-paper)",
              borderColor: "var(--color-mist)",
              color: "var(--color-ember)",
            }}
          >
            Roadmap →
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-warm-fog)" }}>
      <WorkspaceStepper currentStep={4} onNavigateStep={onNavigateStep} onBackHome={onBackHome} />

      <main className="flex-1 pt-10 pb-14 sm:pt-14 sm:pb-16">
        <div className="max-w-[1160px] mx-auto px-5 sm:px-8 space-y-8">
          {/* Header */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
                Step 04 · Career Gap Analysis
              </p>
              <h1
                className="text-3xl sm:text-4xl font-semibold leading-[1.05]"
                style={{ color: "var(--color-ink)", letterSpacing: "-0.03em" }}
              >
                Career Gap Analysis
              </h1>
              <p className="text-sm leading-relaxed max-w-[68ch]" style={{ color: "var(--color-graphite)" }}>
                <strong style={{ color: "var(--color-ink)" }}>{job.title}</strong> at{" "}
                <strong style={{ color: "var(--color-ink)" }}>{job.company}</strong>
                {targetRole?.trim() ? ` · ${targetRole}` : ""}
              </p>
            </div>
            {liveMode && onReassess && (
              <button
                type="button"
                disabled={reassessBusy}
                onClick={onReassess}
                className="rounded-[10px] border px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                  color: "var(--color-ink)",
                }}
              >
                {reassessBusy ? "Reassessing…" : "Reassess"}
              </button>
            )}
          </div>

          {gapsError && (
            <div className="rounded-[12px] border px-4 py-3 text-xs" style={{ backgroundColor: "var(--color-danger-50)", borderColor: "var(--color-danger-100)", color: "var(--color-danger)" }}>
              {gapsError}
            </div>
          )}
          {reassessSummary && (
            <div className="rounded-[12px] border px-4 py-3 text-xs space-y-1" style={{ backgroundColor: "var(--color-positive-50)", borderColor: "var(--color-positive-100)", color: "var(--color-positive)" }}>
              <p className="font-semibold">Reassessment summary</p>
              <p>{reassessSummary.summary}</p>
            </div>
          )}

          {/* Two-column workspace: Skeleton while categorizing with backend/LLM, otherwise gap lists + sticky rail */}
          {isAwaitingBackendGaps ? (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-8 items-start" aria-busy="true" aria-label="Analyzing and categorizing skill gaps">
              <div className="min-w-0 space-y-6">
                <div
                  className="rounded-[12px] border bg-[var(--color-paper)] px-4 py-3 text-xs flex items-center gap-2.5"
                  style={{ borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}
                >
                  <span className="h-2 w-2 rounded-full animate-pulse" style={{ backgroundColor: "var(--color-ember)" }} />
                  <span>Categorizing requirements &amp; analyzing skill gaps…</span>
                </div>
                {[0, 1].map((sectionIdx) => (
                  <div key={sectionIdx} className="space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <div className="h-5 w-40 rounded-md animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                      <div className="h-3.5 w-56 rounded-md animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                    </div>
                    {[0, 1].map((cardIdx) => (
                      <div
                        key={cardIdx}
                        className="rounded-[12px] border p-5 space-y-3"
                        style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div className="space-y-2 flex-1">
                            <div className="flex items-center gap-2">
                              <div className="h-5 w-36 rounded-md animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                              <div className="h-5 w-20 rounded-full animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                            </div>
                            <div className="h-3.5 w-3/4 rounded-md animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                          </div>
                          <div className="h-8 w-28 rounded-[8px] animate-pulse shrink-0" style={{ backgroundColor: "var(--color-fog)" }} />
                        </div>
                        <div className="h-2 w-full rounded-full animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              <aside className="space-y-4">
                <div
                  className="rounded-[14px] border p-5 space-y-4"
                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="space-y-2">
                      <div className="h-3 w-20 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                      <div className="h-8 w-16 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                    </div>
                    <div className="space-y-2 flex flex-col items-end">
                      <div className="h-3 w-16 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                      <div className="h-6 w-10 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                    </div>
                  </div>
                  <div className="pt-3 border-t space-y-2.5" style={{ borderColor: "var(--color-fog)" }}>
                    {[0, 1, 2].map((rowIdx) => (
                      <div key={rowIdx} className="flex items-center justify-between">
                        <div className="h-3.5 w-28 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                        <div className="h-3.5 w-6 rounded animate-pulse" style={{ backgroundColor: "var(--color-fog)" }} />
                      </div>
                    ))}
                  </div>
                </div>
              </aside>
            </div>
          ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-8 items-start">
            {/* Left column: Actionable gap lists */}
            <div className="min-w-0 space-y-8">
              {/* Needs proof */}
              {analysis.prove.length > 0 && (
                <section className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>
                      Needs proof ({analysis.prove.length})
                    </h2>
                    <span className="text-xs" style={{ color: "var(--color-graphite)" }}>
                      Listed on CV or coursework, missing project evidence
                    </span>
                  </div>
                  <div className="space-y-3">
                    {analysis.prove.map(renderGapCard)}
                  </div>
                </section>
              )}

              {/* Needs learning */}
              {analysis.learn.length > 0 && (
                <section className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>
                      Needs learning ({analysis.learn.length})
                    </h2>
                    <span className="text-xs" style={{ color: "var(--color-graphite)" }}>
                      Technical & self-learnable skills not yet covered in your profile
                    </span>
                  </div>
                  <div className="space-y-3">
                    {analysis.learn.map(renderGapCard)}
                  </div>
                </section>
              )}

              {/* Empty technical gaps note when only soft/credential requirements remain */}
              {analysis.prove.length === 0 &&
                analysis.learn.length === 0 &&
                (analysis.soft.length > 0 || analysis.credentials.length > 0) && (
                  <div
                    className="rounded-[12px] border p-5 text-sm"
                    style={{
                      backgroundColor: "var(--color-paper)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-graphite)",
                    }}
                  >
                    <p className="font-semibold" style={{ color: "var(--color-ink)" }}>
                      No self-learnable technical gaps flagged for this posting.
                    </p>
                    <p className="mt-1 text-xs">
                      Review the soft-skill expectations and formal credentials below to verify your fit.
                    </p>
                  </div>
                )}

              {/* Soft skills & workplace traits (separated from technical learning gaps) */}
              {analysis.soft.length > 0 && (
                <section className="space-y-3 pt-2 border-t" style={{ borderColor: "var(--color-mist)" }}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>
                      Soft skills & workplace traits ({analysis.soft.length})
                    </h2>
                    <span className="text-xs" style={{ color: "var(--color-graphite)" }}>
                      Demonstrated through teamwork, projects, and interviews rather than a technical roadmap
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {analysis.soft.map((gap) => (
                      <article
                        key={`soft-${gap.source}-${gap.skill}`}
                        className="rounded-[12px] border p-4 space-y-2"
                        style={{
                          backgroundColor: "var(--color-paper)",
                          borderColor: "var(--color-mist)",
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold leading-snug" style={{ color: "var(--color-ink)" }}>
                            {gap.skill}
                          </h3>
                          <StatusBadge tone="neutral" className="shrink-0">
                            {labelForRequirementCategory(gap.requirementKind, "soft")}
                          </StatusBadge>
                        </div>
                        <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                          {gap.requirementWeight} · {gap.demandCitation}
                        </p>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              {/* Formal credentials, licenses & experience (not self-learnable via roadmap) */}
              {analysis.credentials.length > 0 && (
                <section className="space-y-3 pt-2 border-t" style={{ borderColor: "var(--color-mist)" }}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>
                      Credentials, licenses & experience ({analysis.credentials.length})
                    </h2>
                    <span className="text-xs" style={{ color: "var(--color-graphite)" }}>
                      Formal degree, certification, or work prerequisites outside self-study roadmaps
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {analysis.credentials.map((gap) => (
                      <article
                        key={`cred-${gap.source}-${gap.skill}`}
                        className="rounded-[12px] border p-4 space-y-2"
                        style={{
                          backgroundColor: "var(--color-paper)",
                          borderColor: "var(--color-mist)",
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold leading-snug" style={{ color: "var(--color-ink)" }}>
                            {gap.skill}
                          </h3>
                          <StatusBadge tone="neutral" className="shrink-0">
                            {labelForRequirementCategory(gap.requirementKind, "credential")}
                          </StatusBadge>
                        </div>
                        <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                          {gap.requirementWeight} · {gap.demandCitation}
                        </p>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              {/* Action bar */}
              <div className="pt-2 flex flex-wrap items-center justify-start gap-4">
                <button
                  type="button"
                  onClick={() => onNavigateStep(3)}
                  className="px-4 py-2.5 text-sm font-medium rounded-[12px] border transition-colors cursor-pointer"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                >
                  ← Back to Ranked Jobs
                </button>
              </div>
            </div>

            {/* Right column: Sticky context & evidence rail */}
            <aside className="lg:sticky lg:top-6 space-y-4">
              {/* Summary card */}
              <section
                className="rounded-[12px] p-5 border space-y-4"
                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-pewter)" }}>
                      Profile match
                    </p>
                    <p className="text-3xl font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>
                      {job.matchScore}%
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-pewter)" }}>
                      To review
                    </p>
                    <p className="text-xl font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>
                      {totalGaps}
                    </p>
                  </div>
                </div>

                <div className="pt-3 border-t space-y-2 text-xs font-medium" style={{ borderColor: "var(--color-fog)" }}>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2" style={{ color: "var(--color-warning)" }}>
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--color-warning)" }} />
                      Needs proof
                    </span>
                    <span className="tabular-nums" style={{ color: "var(--color-ink)" }}>
                      {analysis.prove.length}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2" style={{ color: "var(--color-danger)" }}>
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--color-danger)" }} />
                      Needs learning
                    </span>
                    <span className="tabular-nums" style={{ color: "var(--color-ink)" }}>
                      {analysis.learn.length}
                    </span>
                  </div>
                  {analysis.scheduledCount > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2" style={{ color: "var(--color-graphite)" }}>
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--color-steel)" }} />
                        Coming in curriculum
                      </span>
                      <span className="tabular-nums" style={{ color: "var(--color-ink)" }}>
                        {analysis.scheduledCount}
                      </span>
                    </div>
                  )}
                  {analysis.soft.length > 0 && (
                    <div className="flex items-center justify-between pt-1.5 border-t" style={{ borderColor: "var(--color-fog)" }}>
                      <span className="inline-flex items-center gap-2" style={{ color: "var(--color-graphite)" }}>
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--color-pewter)" }} />
                        Soft skills
                      </span>
                      <span className="tabular-nums" style={{ color: "var(--color-ink)" }}>
                        {analysis.soft.length}
                      </span>
                    </div>
                  )}
                  {analysis.credentials.length > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2" style={{ color: "var(--color-graphite)" }}>
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--color-pewter)" }} />
                        Credentials & exp.
                      </span>
                      <span className="tabular-nums" style={{ color: "var(--color-ink)" }}>
                        {analysis.credentials.length}
                      </span>
                    </div>
                  )}
                </div>

                <div
                  className="pt-3 border-t flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  style={{ borderColor: "var(--color-fog)", color: "var(--color-pewter)" }}
                >
                  <span className="tabular-nums">
                    N = {sampleTotal} listings{sampleScope ? ` · ${sampleScope}` : ""}
                  </span>
                  <span>{liveMode ? hostnameOf(job.originalUrl) : "Static sample"}</span>
                </div>
              </section>

              {/* Progressive disclosure: Counted in your match */}
              {evidenced.length > 0 && (
                <details
                  className="rounded-[12px] p-4 border"
                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                >
                  <summary
                    className="flex items-center justify-between gap-2 text-xs font-semibold cursor-pointer select-none"
                    style={{ color: "var(--color-ink)" }}
                  >
                    <span>Counted in your match ({evidenced.length})</span>
                    <span className="font-normal" style={{ color: "var(--color-positive)" }}>
                      Verified
                    </span>
                  </summary>
                  <ul className="mt-3 space-y-2">
                    {evidenced.map((item) => (
                      <li key={item.skill} className="flex items-start gap-2 text-xs">
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 14 14"
                          fill="none"
                          aria-hidden="true"
                          className="mt-0.5 shrink-0"
                          style={{ color: "var(--color-positive)" }}
                        >
                          <circle cx="7" cy="7" r="6" stroke="currentColor" strokeWidth="1.4" />
                          <path
                            d="m4.4 7.1 1.7 1.7 3.5-3.6"
                            stroke="currentColor"
                            strokeWidth="1.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                        <span style={{ color: "var(--color-graphite)" }}>
                          <strong style={{ color: "var(--color-ink)" }}>{item.skill}</strong>
                          {item.level ? ` · ${item.level}` : ""}
                          {item.evidenceType ? ` · ${item.evidenceType}` : ""}
                          {item.note ? ` · ${item.note}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {/* Progressive disclosure: method + evidence */}
              <details
                className="rounded-[12px] p-4 border"
                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
              >
                <summary
                  className="text-xs font-semibold cursor-pointer select-none"
                  style={{ color: "var(--color-ink)" }}
                >
                  How priority and evidence work
                </summary>
                <div className="mt-3 space-y-2.5 text-xs" style={{ color: "var(--color-graphite)" }}>
                  <div className="space-y-0.5">
                    <p className="font-semibold" style={{ color: "var(--color-ink)" }}>Priority</p>
                    <p>
                      Demand × requirement weight × gap size, adjusted for prerequisites.
                    </p>
                  </div>
                  <div className="space-y-0.5">
                    <p className="font-semibold" style={{ color: "var(--color-ink)" }}>Evidence</p>
                    <p>
                      Scored against {confirmedSkills.length} reviewed skills. N = {sampleTotal}{" "}
                      listings · {sampleSource}{samplePeriod ? `, ${samplePeriod}` : ""} · Confidence {validatorConfidence}
                      {isLowSample ? " (low sample)" : ""}.
                    </p>
                  </div>
                </div>
              </details>
            </aside>
          </div>
          )}
        </div>
      </main>
    </div>
  );
}
