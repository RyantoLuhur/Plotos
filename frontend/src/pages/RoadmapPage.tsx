import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, streamSse, type ApiError } from "../api/client";
import { CapstoneReviewModal, type CapstoneReviewResponse } from "../components/CapstoneReviewModal";
import { DuolingoSkillTree } from "../components/DuolingoSkillTree";
import { RoadmapIntakeSheet } from "../components/RoadmapIntakeSheet";
import { StatusBadge } from "../components/StatusBadge";
import { TabLoadingSkeleton } from "../components/TabLoadingSkeleton";
import { WorkspaceStepper } from "../components/WorkspaceStepper";
import { safeHttpUrl } from "../utils/url";
import {
  INITIAL_RANKED_JOBS,
  type JobPostingItem,
  type LearnerContext,
  type LearnerPreferences,
  type RoadmapLink,
  type RoadmapStepItem,
  type SkillRoadmapState,
} from "../types/assessment";

interface RoadmapPageProps {
  jobId: string;
  skillName: string;
  liveMode: boolean;
  libraryRoadmapId?: string;
  roadmapRunId?: string;
  onRoadmapRun?: (info: { runId: string; jobId: string; skill: string; jobTitle?: string }) => void;
  onBusyChange?: (busy: boolean) => void;
  onExploreCampus?: () => void;
  jobTitleHint?: string;
  companyHint?: string;
  jobs?: JobPostingItem[];
  onNavigateStep: (step: 1 | 2 | 3 | 4 | 5) => void;
  onBackToGaps: () => void;
  onBackHome: () => void;
  onReassess?: () => void;
  reassessBusy?: boolean;
}

const DONE_STATUSES = new Set(["completed_evidence_linked", "completed_self_reported"]);

function tagColor(tag: string): string {
  switch (String(tag).toLowerCase()) {
    case "learn":
      return "var(--color-carbon)";
    case "build":
      return "var(--color-ember)";
    case "prove":
      return "var(--color-positive)";
    default:
      return "var(--color-graphite)";
  }
}

// Run results are stored as an opaque dict, so older roadmap runs still carry
// snake_case drafts. Read both shapes; the browser should never guess a level
// or an hour count from a missing key.
function pick(raw: Record<string, unknown>, camel: string, snake: string): unknown {
  return raw[camel] ?? raw[snake];
}

function mapLink(raw: Record<string, unknown>, fallbackId: string): RoadmapLink {
  return {
    id: String(raw.id ?? fallbackId),
    title: String(raw.title ?? "Learning resource"),
    url: String(raw.url ?? ""),
    provider: raw.provider ? String(raw.provider) : null,
    level: raw.level ? String(raw.level) : null,
    cost: raw.cost ? String(raw.cost) : null,
    kind: raw.kind ? String(raw.kind) : null,
    source: raw.source ? String(raw.source) : null,
    duration: raw.duration ? String(raw.duration) : null,
    lastChecked: pick(raw, "lastChecked", "last_checked")
      ? String(pick(raw, "lastChecked", "last_checked"))
      : null,
    checked: Boolean(raw.checked ?? true),
  };
}

function mapDraftToState(raw: Record<string, unknown>): SkillRoadmapState {
  const rawSteps = (raw.steps as Record<string, unknown>[] | undefined) ?? [];
  const steps: RoadmapStepItem[] = rawSteps.map((step, idx) => {
    const links = ((step.links as Record<string, unknown>[] | undefined) ?? []).map((l, lIdx) =>
      mapLink(l, `draft-${idx}-${lIdx}`),
    );
    const estHours = Number(pick(step, "estHours", "est_hours") ?? 0);
    return {
      id: `draft-${idx}`,
      gapId: String(pick(step, "gapId", "gap_id") ?? pick(raw, "gapId", "gap_id") ?? ""),
      prerequisiteGapId: String(pick(step, "prerequisiteGapId", "prerequisite_gap_id") ?? ""),
      orderIndex: idx,
      phase: String(step.title ?? `Step ${idx + 1}`),
      tag: String(step.tag ?? "Learn"),
      title: String(step.title ?? `Step ${idx + 1}`),
      topic: String(step.topic ?? step.title ?? ""),
      exercise: String(step.exercise ?? ""),
      milestone: String(step.milestone ?? ""),
      taskType: idx === 0 ? "prerequisite" : "target_skill",
      isPrerequisite: idx === 0,
      status: "not_started",
      currentLevel: String(pick(raw, "currentLevel", "current_level") ?? "None"),
      targetLevel: String(pick(raw, "targetLevel", "target_level") ?? "Beginner"),
      priority: String(raw.priority ?? "Medium"),
      curriculumStatus: raw.coverage ? String(raw.coverage) : null,
      objective: String(step.tag ?? ""),
      advice: String(step.advice ?? step.exercise ?? ""),
      estDuration: String(
        pick(step, "estDuration", "est_duration") ?? `${estHours} hours`,
      ),
      estHours,
      estimateSource: String(
        pick(step, "estimateSource", "estimate_source") ??
          pick(raw, "estimateSource", "estimate_source") ??
          "template_estimate",
      ),
      evidenceLink: null,
      note: "",
      findMoreUsed: false,
      resourceNote: String(pick(step, "resourceNote", "resource_note") ?? ""),
      suggestedSearch: String(pick(step, "suggestedSearch", "suggested_search") ?? ""),
      isCapstone: Boolean(pick(step, "isCapstone", "is_capstone")),
      links,
    };
  });

  return {
    id: "draft",
    saved: false,
    jobId: String(pick(raw, "jobId", "job_id") ?? ""),
    jobTitle: String(pick(raw, "jobTitle", "job_title") ?? ""),
    company: String(raw.company ?? ""),
    skillName: String(raw.skill ?? ""),
    currentLevel: String(pick(raw, "currentLevel", "current_level") ?? "None"),
    targetLevel: String(pick(raw, "targetLevel", "target_level") ?? "Beginner"),
    priority: String(raw.priority ?? "Medium"),
    demandCitation: String(pick(raw, "demandCitation", "demand_citation") ?? ""),
    coverage: raw.coverage ? String(raw.coverage) : null,
    summary: String(raw.overview ?? ""),
    fitNote: String(pick(raw, "fitNote", "fit_note") ?? ""),
    totalHours: Number(pick(raw, "totalHours", "total_hours") ?? steps.reduce((s, t) => s + t.estHours, 0)),
    estimateSource: String(pick(raw, "estimateSource", "estimate_source") ?? "template_estimate"),
    source: String(raw.source ?? "template"),
    confidence: String(raw.confidence ?? "Medium"),
    warnings: Array.isArray(raw.warnings) ? raw.warnings.map(String) : [],
    steps,
    capstoneReview: (raw.capstoneReview as Record<string, unknown> | null | undefined) ?? null,
    learnerContext: (raw.learnerContext as LearnerContext | null | undefined) ?? null,
    rawDraft: raw,
  };
}

function mapSavedToState(raw: Record<string, unknown>): SkillRoadmapState {
  const draftSteps = (raw.steps as Record<string, unknown>[] | undefined) ?? [];
  const tasks = (raw.tasks as Record<string, unknown>[] | undefined) ?? [];
  const steps: RoadmapStepItem[] = tasks.map((task, idx) => {
    const draft = draftSteps[idx];
    const step: Record<string, unknown> = { ...draft, ...task, exercise: task.exercise || draft?.exercise };
    return {
      id: String(task.id),
      gapId: step.gapId ? String(step.gapId) : null,
      prerequisiteGapId: step.prerequisiteGapId ? String(step.prerequisiteGapId) : null,
      orderIndex: Number(step.orderIndex ?? idx),
      phase: String(step.phase ?? step.title ?? "Roadmap"),
      tag: String(step.tag || step.objective || "Learn"),
      title: String(step.title ?? ""),
      topic: String(step.topic ?? ""),
      exercise: String(step.exercise ?? ""),
      milestone: String(step.milestone ?? ""),
      taskType: String(step.taskType ?? "target_skill"),
      isPrerequisite: Boolean(step.isPrerequisite),
      status: String(step.status ?? "not_started"),
      currentLevel: step.currentLevel ? String(step.currentLevel) : null,
      targetLevel: step.targetLevel ? String(step.targetLevel) : null,
      priority: step.priority ? String(step.priority) : null,
      curriculumStatus: step.curriculumStatus ? String(step.curriculumStatus) : null,
      objective: String(step.objective ?? step.tag ?? ""),
      advice: String(step.advice ?? ""),
      estDuration: step.estDuration ? String(step.estDuration) : null,
      estHours: Number(step.estHours ?? 0),
      estimateSource: String(step.estimateSource ?? raw.estimateSource ?? "llm_estimate"),
      evidenceLink: step.evidenceLink ? String(step.evidenceLink) : null,
      note: String(step.note ?? ""),
      findMoreUsed: Boolean(step.findMoreUsed),
      resourceNote: String(step.resourceNote ?? ""),
      suggestedSearch: String(step.suggestedSearch ?? ""),
      isCapstone: Boolean(step.isCapstone),
      links: ((step.links as Record<string, unknown>[] | undefined) ?? []).map((l, lIdx) =>
        mapLink(l, `${idx}-${lIdx}`),
      ),
    };
  });

  const firstStep = steps[0];
  return {
    id: String(raw.id ?? ""),
    saved: true,
    version: Number(raw.version ?? 1),
    jobId: String(raw.jobId ?? ""),
    jobTitle: String(raw.jobTitle ?? ""),
    company: String(raw.company ?? ""),
    skillName: String(raw.skillName ?? ""),
    currentLevel: firstStep?.currentLevel ?? "None",
    targetLevel: firstStep?.targetLevel ?? "Beginner",
    priority: firstStep?.priority ?? "Medium",
    demandCitation: "",
    coverage: firstStep?.curriculumStatus ?? null,
    summary: String(raw.summary ?? ""),
    changeNote: String(raw.changeNote ?? ""),
    totalHours: Number(raw.totalHours ?? 0),
    hoursPerWeek: raw.hoursPerWeek != null ? Number(raw.hoursPerWeek) : null,
    targetDate: raw.targetDate ? String(raw.targetDate) : null,
    estimateSource: String(raw.estimateSource ?? "llm_estimate"),
    source: raw.model ? "llm" : "template",
    steps,
    capstoneReview: (raw.capstoneReview as Record<string, unknown> | null | undefined) ?? null,
    learnerContext: (raw.learnerContext as LearnerContext | null | undefined) ?? null,
    rawDraft: raw,
  };
}

function buildDemoDraft(jobId: string, skillName: string, jobTitle?: string, company?: string): SkillRoadmapState {
  // Offline samples must not claim that fabricated or unrelated URLs were checked.
  const baseLinks: RoadmapLink[] = [];

  const steps: RoadmapStepItem[] = [
    {
      id: `${jobId}-${skillName}-step-1`,
      phase: `${skillName} fundamentals`,
      tag: "Learn",
      title: `${skillName} core foundations`,
      topic: `Core concepts, terminology, and local setup for ${skillName}`,
      exercise: `Set up a clean workspace and run 3 starter examples.`,
      milestone: `You can explain the core ${skillName} ideas in your own words.`,
      taskType: "prerequisite",
      isPrerequisite: true,
      status: "not_started",
      currentLevel: "None",
      targetLevel: "Intermediate",
      priority: "High",
      objective: "Learn",
      advice: `Start with fundamentals before jumping to frameworks. This underpins the rest of your ${skillName} path for ${company || "your target role"}.`,
      estHours: 4,
      estimateSource: "template_estimate",
      isCapstone: false,
      links: baseLinks.slice(0, 2),
    },
    {
      id: `${jobId}-${skillName}-step-2`,
      phase: `Applied patterns`,
      tag: "Learn",
      title: `${skillName} workflows & patterns`,
      topic: `Production patterns, configuration, and debugging in ${skillName}`,
      exercise: `Trace common failure modes and document 3 key design choices.`,
      milestone: `You can diagnose and fix typical ${skillName} issues independently.`,
      taskType: "target_skill",
      isPrerequisite: false,
      status: "not_started",
      currentLevel: "None",
      targetLevel: "Intermediate",
      priority: "High",
      objective: "Learn",
      advice: `Focus on the workflows hiring teams test in ${jobTitle || "entry-level"} technical interviews.`,
      estHours: 4,
      estimateSource: "template_estimate",
      isCapstone: false,
      links: baseLinks.slice(0, 2),
    },
    {
      id: `${jobId}-${skillName}-step-3`,
      phase: `Applied ${skillName}`,
      tag: "Build",
      title: `Build a ${skillName} mini-project`,
      topic: `Hands-on feature build with sanity checks and clean structure`,
      exercise: `Build a small feature using ${skillName} and write 2 sanity checks.`,
      milestone: `A working ${skillName} deliverable you can explain out loud.`,
      taskType: "target_skill",
      isPrerequisite: false,
      status: "not_started",
      currentLevel: "None",
      targetLevel: "Intermediate",
      priority: "High",
      objective: "Build",
      advice: `Practical code beats passive tutorials. Keep scope small enough to finish in one weekend.`,
      estHours: 6,
      estimateSource: "template_estimate",
      isCapstone: false,
      links: baseLinks.slice(0, 2),
    },
    {
      id: `${jobId}-${skillName}-step-4`,
      phase: `Publish ${skillName} proof`,
      tag: "Prove",
      title: `Publish ${skillName} capstone proof`,
      topic: `Package your work with a clear README and measurable result`,
      exercise: `Push your project to GitHub and attach the link as proof.`,
      milestone: `Public repo with README linked as evidence for ${skillName}.`,
      taskType: "target_skill",
      isPrerequisite: false,
      status: "not_started",
      currentLevel: "None",
      targetLevel: "Intermediate",
      priority: "High",
      objective: "Prove",
      advice: `Linking a real project turns self-reported progress into evidence-linked readiness for ${company || "this role"}.`,
      estHours: 5,
      estimateSource: "template_estimate",
      isCapstone: true,
      links: baseLinks.slice(0, 1),
    },
  ];

  return {
    id: `demo-${jobId}-${skillName}`,
    saved: false,
    jobId,
    jobTitle: jobTitle || "Target Role",
    company: company || "Demo Company",
    skillName,
    currentLevel: "None",
    targetLevel: "Intermediate",
    priority: "High",
    demandCitation: "Demo sample estimate",
    summary: `Interactive skill tree for ${skillName} targeting ${company || "your selected role"}.`,
    fitNote: "Demo mode: hour figures are template estimates, not measured time.",
    totalHours: 19,
    estimateSource: "template_estimate",
    source: "template",
    steps,
  };
}

export function RoadmapPage({
  jobId,
  skillName,
  liveMode,
  libraryRoadmapId,
  roadmapRunId,
  onRoadmapRun,
  onBusyChange,
  onExploreCampus,
  jobTitleHint,
  companyHint,
  jobs,
  onNavigateStep,
  onBackToGaps,
  onBackHome,
  onReassess,
  reassessBusy = false,
}: RoadmapPageProps) {
  const companyJobs = useMemo(
    () => (jobs && jobs.length > 0 ? jobs : INITIAL_RANKED_JOBS),
    [jobs],
  );
  const [activeJobId, setActiveJobId] = useState<string>(() => {
    if (jobId && companyJobs.some((j) => j.id === jobId)) return jobId;
    return companyJobs[0]?.id ?? "";
  });

  const activeCompanyJob = useMemo(
    () => companyJobs.find((j) => j.id === activeJobId) ?? companyJobs[0] ?? null,
    [companyJobs, activeJobId],
  );

  const skillCategoriesForJob = useMemo(() => {
    if (!activeCompanyJob) return [];
    const missing = activeCompanyJob.missingSkills.map((name) => ({ name, kind: "Missing" as const }));
    const unconfirmed = activeCompanyJob.unconfirmedSkills.map((name) => ({ name, kind: "Needs proof" as const }));
    const combined = [...missing, ...unconfirmed];
    if (skillName && activeCompanyJob.id === jobId && !combined.some((c) => c.name === skillName)) {
      combined.unshift({ name: skillName, kind: "Missing" as const });
    }
    return combined.length > 0 ? combined : [{ name: skillName || "Core Skill", kind: "Missing" as const }];
  }, [activeCompanyJob, jobId, skillName]);

  const [activeSkillName, setActiveSkillName] = useState<string>(() => {
    if (skillName) return skillName;
    const firstJob = companyJobs.find((j) => j.id === jobId) ?? companyJobs[0];
    return firstJob?.missingSkills[0] ?? firstJob?.unconfirmedSkills[0] ?? "FastAPI";
  });

  useEffect(() => {
    if (jobId && companyJobs.some((j) => j.id === jobId)) {
      setActiveJobId(jobId);
    }
  }, [jobId, companyJobs]);

  useEffect(() => {
    if (skillName) {
      setActiveSkillName(skillName);
    }
  }, [skillName]);

  const [demoRoadmaps, setDemoRoadmaps] = useState<Record<string, SkillRoadmapState>>({});
  const demoRoadmapsRef = useRef(demoRoadmaps);
  demoRoadmapsRef.current = demoRoadmaps;

  const activeKey = `${activeJobId}::${activeSkillName}`;
  const effectiveJobTitle = activeCompanyJob?.title || jobTitleHint || "Selected role";
  const effectiveCompany = activeCompanyJob?.company || companyHint || "Target company";

  const [roadmap, setRoadmap] = useState<SkillRoadmapState | null>(null);
  const [savedBackup, setSavedBackup] = useState<SkillRoadmapState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [genPhase, setGenPhase] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [viewMode, setViewMode] = useState<"list" | "map">("map");
  const [showCompleted, setShowCompleted] = useState(false);
  const [showPaceForm, setShowPaceForm] = useState(false);
  const [showCapstoneReview, setShowCapstoneReview] = useState(false);
  const [hoursPerWeek, setHoursPerWeek] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [intakeInitial, setIntakeInitial] = useState<LearnerContext | null>(null);
  const [preferences, setPreferences] = useState<LearnerPreferences | null>(null);
  const [showRationaleMore, setShowRationaleMore] = useState(false);
  const [similarConflict, setSimilarConflict] = useState<{
    roadmap: { roadmapId: string; skill: string; jobTitle: string; company: string };
    reason: string;
  } | null>(null);
  const lastContextRef = useRef<LearnerContext | null>(null);

  useEffect(() => {
    if (!liveMode) return;
    const userId = localStorage.getItem("plotos:userId");
    if (!userId) return;
    let cancelled = false;
    void api<{ learnerPreferences?: LearnerPreferences }>(`/users/${userId}/library`)
      .then((result) => {
        if (!cancelled) setPreferences(result.learnerPreferences ?? null);
      })
      .catch(() => {
        // Preferences are optional; the intake still works with its defaults.
      });
    return () => {
      cancelled = true;
    };
  }, [liveMode]);

  const activeTask = useMemo(
    () => roadmap?.steps.find((t) => t.id === activeTaskId) ?? null,
    [roadmap, activeTaskId],
  );

  const rememberPreferences = useCallback((context: LearnerContext | null) => {
    if (!context) return;
    const userId = localStorage.getItem("plotos:userId");
    if (!liveMode || !userId) return;
    if (!context.learningStyle?.length && context.freeOnly === undefined) return;
    void api(`/users/${userId}/learner-preferences`, {
      method: "PUT",
      body: JSON.stringify({
        learningStyle: context.learningStyle ?? [],
        freeOnly: context.freeOnly ?? true,
      }),
    }).catch(() => {
      // Remembering preferences is best-effort and never blocks generation.
    });
  }, [liveMode]);

  const requestDraft = useCallback(
    async (context: LearnerContext | null) => {
      const body: Record<string, unknown> = { skillName: activeSkillName };
      if (context) {
        body.learnerContext = context;
        if (context.hoursPerWeek != null) body.hoursPerWeek = context.hoursPerWeek;
        if (context.targetDate) body.targetDate = context.targetDate;
      }
      // Preferred path: start a background run and stream real phases. The
      // blocking endpoint stays as a fallback for older deployments.
      try {
        const run = await api<{ id: string }>(
          `/jobs/${encodeURIComponent(activeJobId)}/roadmap/start`,
          { method: "POST", body: JSON.stringify(body) },
        );
        if (run?.id) {
          setGenPhase("Menyiapkan roadmap…");
          onRoadmapRun?.({
            runId: run.id,
            jobId: activeJobId,
            skill: activeSkillName,
            jobTitle: effectiveJobTitle,
          });
          return await new Promise<Record<string, unknown>>((resolve, reject) => {
            let stop: (() => void) | null = null;
            const fail = (reason: Error) => {
              stop?.();
              setGenPhase("");
              reject(reason);
            };
            stop = streamSse(
              `/runs/${encodeURIComponent(run.id)}/events`,
              (event) => {
                try {
                  const payload = JSON.parse(event.data) as { message?: string };
                  if (payload?.message) setGenPhase(payload.message);
                } catch {
                  // Ignore malformed frames; progress text is cosmetic.
                }
              },
              () => {
                stop?.();
                void (async () => {
                  try {
                    const detail = await api<{
                      status?: string;
                      error?: string;
                      result?: { draft?: Record<string, unknown> };
                    }>(`/runs/${encodeURIComponent(run.id)}`);
                    const draft = detail?.result?.draft;
                    if (draft) {
                      resolve(draft);
                    } else {
                      reject(new Error(detail?.error || "Roadmap generation finished without a draft."));
                    }
                  } catch (reason) {
                    reject(reason as Error);
                  } finally {
                    setGenPhase("");
                  }
                })();
              },
              fail,
            );
          });
        }
      } catch (reason) {
        const apiErr = reason as ApiError;
        setGenPhase("");
        // 404/405 means this backend does not expose the background route.
        if (apiErr.status !== 404 && apiErr.status !== 405) throw reason;
      }
      return api<Record<string, unknown>>(
        `/jobs/${encodeURIComponent(activeJobId)}/roadmap`,
        { method: "POST", body: JSON.stringify(body) },
      );
    },
    [activeJobId, activeSkillName, effectiveJobTitle, onRoadmapRun],
  );

  const loadOrGenerate = useCallback(async () => {
    // A roadmap resumed from a message loads its finished run instead of
    // falling back to the intake sheet.
    if (roadmapRunId) return;
    if (!activeJobId || !activeSkillName) {
      setError("Select a skill gap first to open its roadmap.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    setNotice("");
    setConfirmReplace(false);

    if (!liveMode) {
      const cached = demoRoadmapsRef.current[activeKey];
      const next = cached ?? buildDemoDraft(activeJobId, activeSkillName, effectiveJobTitle, effectiveCompany);
      setRoadmap(next);
      setLoading(false);
      return;
    }

    try {
      const saved = await api<Record<string, unknown> | null>(
        libraryRoadmapId && activeJobId === jobId && activeSkillName === skillName
          ? `/roadmaps/${libraryRoadmapId}`
          : `/jobs/${encodeURIComponent(activeJobId)}/roadmap?skill=${encodeURIComponent(activeSkillName)}`,
      );
      if (saved) {
        const mapped = mapSavedToState(saved);
        setRoadmap(mapped);
        setSavedBackup(mapped);
        lastContextRef.current = mapped.learnerContext ?? null;
        setIntakeOpen(false);
        if (mapped.hoursPerWeek) setHoursPerWeek(String(mapped.hoursPerWeek));
        if (mapped.targetDate) setTargetDate(mapped.targetDate);
      } else {
        // No saved roadmap: ask the optional intake before generating (PRD v7.1 §7.6.1).
        setRoadmap(null);
        setSavedBackup(null);
        setIntakeInitial(lastContextRef.current);
        setIntakeOpen(true);
      }
    } catch (reason) {
      const apiErr = reason as ApiError;
      if (apiErr.status === 404) {
        setRoadmap(null);
        setSavedBackup(null);
        setIntakeInitial(lastContextRef.current);
        setIntakeOpen(true);
      } else {
        setError(apiErr.message);
      }
    } finally {
      setLoading(false);
    }
  }, [activeJobId, activeSkillName, activeKey, liveMode, effectiveJobTitle, effectiveCompany, libraryRoadmapId, jobId, skillName, roadmapRunId]);

  const generateWithIntake = useCallback(
    async (context: LearnerContext | null) => {
      setBusy(true);
      setLoading(true);
      setError("");
      setNotice("");
      setConfirmReplace(false);
      setSimilarConflict(null);
      setIntakeOpen(false);
      setRoadmap(null);
      try {
        const draft = await requestDraft(context);
        const mapped = mapDraftToState(draft);
        setRoadmap(mapped);
        lastContextRef.current = context;
        if (context?.hoursPerWeek != null) setHoursPerWeek(String(context.hoursPerWeek));
        if (context?.targetDate) setTargetDate(context.targetDate);
        rememberPreferences(context);
        if (!context) {
          setNotice("Skipped the intake; generated the standard roadmap.");
        } else {
          setNotice("Generated a roadmap from your intake answers. Save it to keep it.");
        }
      } catch (reason) {
        setError((reason as Error).message);
        // Reopen the sheet so the learner can adjust and retry.
        setIntakeInitial(context);
        setIntakeOpen(true);
      } finally {
        setBusy(false);
        setLoading(false);
      }
    },
    [requestDraft, rememberPreferences],
  );

  // Tell the host a roadmap request is in flight so a reload can warn first.
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  useEffect(() => {
    void loadOrGenerate();
  }, [loadOrGenerate]);

  // Resume a roadmap run that was started before the visitor left the page.
  useEffect(() => {
    if (!roadmapRunId || !liveMode) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    void api<{
      status?: string;
      error?: string;
      result?: { draft?: Record<string, unknown> };
    }>(`/runs/${encodeURIComponent(roadmapRunId)}`)
      .then((detail) => {
        if (cancelled) return;
        const draft = detail?.result?.draft;
        if (draft) {
          setRoadmap(mapDraftToState(draft));
          setLoading(false);
          return;
        }
        if (detail?.status === "failed" || detail?.status === "error") {
          setError(detail?.error || "The roadmap did not finish. Try generating it again.");
          setLoading(false);
          return;
        }
        setError("Still generating. Open this message again when it is ready.");
        setLoading(false);
      })
      .catch((reason) => {
        if (cancelled) return;
        setError((reason as Error).message);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [roadmapRunId, liveMode]);

  useEffect(() => {
    if (!activeTask) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    modalRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveTaskId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      prevFocus?.focus?.();
    };
  }, [activeTaskId, activeTask?.id]);

  const regenerateDraft = async () => {
    if (!liveMode) {
      const fresh = buildDemoDraft(activeJobId, activeSkillName, effectiveJobTitle, effectiveCompany);
      setRoadmap(fresh);
      setDemoRoadmaps((cache) => ({ ...cache, [activeKey]: fresh }));
      setNotice("Regenerated demo draft.");
      return;
    }
    setBusy(true);
    setLoading(true);
    setError("");
    setNotice("");
    setConfirmReplace(false);
    setSimilarConflict(null);
    if (roadmap?.saved) setSavedBackup(roadmap);
    setRoadmap(null);
    try {
      const context = lastContextRef.current ?? roadmap?.learnerContext ?? null;
      const draft = await requestDraft(context);
      setRoadmap(mapDraftToState(draft));
      setNotice("Generated a new draft. Your saved roadmap stays unchanged until you save.");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
      setLoading(false);
    }
  };

  const changeIntakeAnswers = () => {
    setIntakeInitial(lastContextRef.current ?? roadmap?.learnerContext ?? null);
    setError("");
    setIntakeOpen(true);
  };

  const saveDraft = async (
    replace = false,
    options?: { replaceRoadmapId?: string; allowSimilar?: boolean },
  ) => {
    if (!roadmap) return;
    if (!liveMode) {
      const savedDemo = { ...roadmap, saved: true, id: `demo-saved-${activeKey}` };
      setRoadmap(savedDemo);
      setDemoRoadmaps((cache) => ({ ...cache, [activeKey]: savedDemo }));
      setNotice("Marked saved for this demo only; not stored in your profile.");
      return;
    }
    if (!roadmap.rawDraft) {
      setError("This roadmap is already saved.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const parsedHours = hoursPerWeek.trim() ? Number(hoursPerWeek) : undefined;
      const context = roadmap.learnerContext ?? lastContextRef.current ?? null;
      await api(`/jobs/${encodeURIComponent(activeJobId)}/roadmap/save`, {
        method: "POST",
        body: JSON.stringify({
          skillName: roadmap.skillName || activeSkillName,
          draft: roadmap.rawDraft,
          replace,
          hoursPerWeek: parsedHours && parsedHours > 0 ? parsedHours : undefined,
          targetDate: targetDate.trim() || undefined,
          learnerContext: context ?? undefined,
          replaceRoadmapId: options?.replaceRoadmapId,
          allowSimilar: options?.allowSimilar ?? false,
        }),
      });
      const saved = await api<Record<string, unknown> | null>(
        `/jobs/${encodeURIComponent(activeJobId)}/roadmap?skill=${encodeURIComponent(activeSkillName)}`,
      );
      if (!saved) throw new Error("The saved roadmap could not be reloaded.");
      const mapped = mapSavedToState(saved);
      setRoadmap(mapped);
      setSavedBackup(mapped);
      setConfirmReplace(false);
      setSimilarConflict(null);
      setNotice("Roadmap saved to your profile.");
    } catch (reason) {
      const apiErr = reason as ApiError;
      const detail =
        apiErr.detail && typeof apiErr.detail === "object"
          ? (apiErr.detail as Record<string, unknown>)
          : null;
      if (apiErr.status === 409 && detail?.code === "similar_roadmap") {
        const conflict = detail.roadmap as
          | { roadmapId: string; skill: string; jobTitle: string; company: string }
          | undefined;
        if (conflict) {
          setSimilarConflict({
            roadmap: conflict,
            reason: String(detail.reason ?? ""),
          });
        } else {
          setError(apiErr.message);
        }
      } else if (apiErr.status === 409 && !replace) {
        setConfirmReplace(true);
      } else {
        setError(apiErr.message);
      }
    } finally {
      setSaving(false);
    }
  };

  const discardDraft = () => {
    if (savedBackup && !roadmap?.saved) {
      setRoadmap(savedBackup);
      setConfirmReplace(false);
      setNotice("Draft discarded; restored your saved roadmap.");
      return;
    }
    onBackToGaps();
  };

  const updateTask = async (
    task: RoadmapStepItem,
    payload: { marking?: string; note?: string; evidenceLink?: string | null },
  ) => {
    if (!roadmap) return;
    if (!liveMode || !roadmap.saved) {
      const nextStatus =
        payload.evidenceLink && payload.evidenceLink.trim()
          ? "completed_evidence_linked"
          : payload.marking === "already_know"
            ? "completed_self_reported"
            : payload.marking === "not_sure"
              ? "in_progress"
              : payload.marking === "need_study"
                ? "not_started"
                : task.status;
      setRoadmap((prev) => {
        if (!prev) return prev;
        const steps = prev.steps.map((t) =>
          t.id === task.id
            ? {
                ...t,
                status: nextStatus,
                note: payload.note ?? t.note,
                evidenceLink:
                  payload.evidenceLink !== undefined ? payload.evidenceLink : t.evidenceLink,
              }
            : t,
        );
        const totalHours = steps
          .filter((t) => !DONE_STATUSES.has(t.status))
          .reduce((sum, t) => sum + t.estHours, 0);
        const updated = { ...prev, steps, totalHours };
        setDemoRoadmaps((cache) => ({ ...cache, [activeKey]: updated }));
        return updated;
      });
      return;
    }

    setModalBusy(true);
    setError("");
    try {
      const res = await api<{
        changeNote: string;
        summary: string;
        totalHours: number;
        task: Record<string, unknown>;
      }>(`/roadmaps/${roadmap.id}/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      const updatedTask: RoadmapStepItem = {
        ...task,
        status: String(res.task.status ?? task.status),
        note: String(res.task.note ?? ""),
        evidenceLink: res.task.evidenceLink ? String(res.task.evidenceLink) : null,
      };
      setRoadmap((prev) =>
        prev
          ? {
              ...prev,
              totalHours: res.totalHours,
              summary: res.summary,
              changeNote: res.changeNote,
              steps: prev.steps.map((t) => (t.id === task.id ? updatedTask : t)),
            }
          : prev,
      );
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setModalBusy(false);
    }
  };

  const findMore = async (task: RoadmapStepItem) => {
    if (!roadmap?.saved || !liveMode) return;
    setModalBusy(true);
    setError("");
    try {
      const res = await api<{
        links: Record<string, unknown>[];
        findMoreUsed: boolean;
        resourceNote: string;
        suggestedSearch: string;
      }>(`/roadmaps/${roadmap.id}/tasks/${task.id}/find-more`, { method: "POST" });
      const added = res.links.map((l, idx) => mapLink(l, `more-${idx}`));
      setRoadmap((prev) =>
        prev
          ? {
              ...prev,
              steps: prev.steps.map((t) =>
                t.id === task.id
                  ? {
                      ...t,
                      links: [...t.links, ...added].slice(0, 5),
                      findMoreUsed: res.findMoreUsed,
                      resourceNote: res.resourceNote,
                      suggestedSearch: res.suggestedSearch,
                    }
                  : t,
              ),
            }
          : prev,
      );
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setModalBusy(false);
    }
  };

  const prerequisiteWarning = useMemo(() => {
    if (!roadmap) return "";
    const firstDone = roadmap.steps.find(
      (t) => t.status === "completed_self_reported",
    );
    const needsStudyAfter = roadmap.steps.find(
      (t, idx) =>
        firstDone && roadmap.steps.indexOf(firstDone) < idx && t.status === "not_started",
    );
    if (firstDone && needsStudyAfter) {
      return `Coach note: You marked “${firstDone.title}” as already known, while “${needsStudyAfter.title}” still needs study.`;
    }
    return "";
  }, [roadmap]);

  const hasEvidenceLinked = useMemo(
    () => Boolean(roadmap?.steps.some((t) => t.status === "completed_evidence_linked")),
    [roadmap],
  );

  const rationaleText = (roadmap?.changeNote || roadmap?.fitNote || "").trim();
  const rationaleLines = rationaleText ? rationaleText.split("\n") : [];
  const rationaleCanExpand =
    rationaleLines.length > 1 || rationaleText.length > 160;
  const rationaleCollapsed = rationaleLines[0] ?? "";

  useEffect(() => {
    setShowRationaleMore(false);
  }, [roadmap?.id, roadmap?.changeNote, roadmap?.fitNote]);

  return (
    <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-warm-fog)" }}>
      {!libraryRoadmapId && <WorkspaceStepper currentStep={5} onNavigateStep={onNavigateStep} onBackHome={onBackHome} />}

      <main className="flex-1 pt-10 pb-14 sm:pt-14 sm:pb-20">
        <div className="max-w-[1120px] mx-auto px-5 sm:px-8 space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
                Step 05 · Skill Roadmap
              </p>
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight" style={{ color: "var(--color-ink)", letterSpacing: "-0.025em" }}>
                {roadmap?.skillName || activeSkillName}
              </h1>
              <p className="text-sm" style={{ color: "var(--color-graphite)" }}>
                <strong style={{ color: "var(--color-ink)" }}>{effectiveJobTitle}</strong>
                {effectiveCompany ? ` · ${effectiveCompany}` : ""}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onBackToGaps}
                className="rounded-[10px] border px-3.5 py-2 text-xs font-medium cursor-pointer transition-colors"
                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
              >
                {libraryRoadmapId ? "Back to workspace" : "← Back to Gaps"}
              </button>
              {roadmap && !roadmap.saved && (
                <button
                  type="button"
                  disabled={busy || saving}
                  onClick={() => void saveDraft(false)}
                  className="btn-glass-primary rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Save roadmap"}
                </button>
              )}
              {liveMode && onReassess && (
                <button
                  type="button"
                  disabled={reassessBusy}
                  onClick={onReassess}
                  className="rounded-[10px] border px-3.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: hasEvidenceLinked ? "var(--color-action)" : "var(--color-paper)",
                    borderColor: hasEvidenceLinked ? "var(--color-ember)" : "var(--color-mist)",
                    color: hasEvidenceLinked ? "var(--color-on-action)" : "var(--color-ink)",
                  }}
                >
                  {reassessBusy ? "Reassessing…" : "Reassess"}
                </button>
              )}
            </div>
          </div>

          {/* Multi-Company Switcher & Per-Company Skill Categories (only when no specific job+skill was selected) */}
          {(!jobId || !skillName) && (
          <section
            className="rounded-[16px] border p-4 sm:p-5 space-y-4"
            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
                  1. Target Companies ({companyJobs.length})
                </p>
                <span className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                  Switch companies to view each role’s skill categories
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {companyJobs.map((cJob) => {
                  const isCurrentCo = cJob.id === activeJobId;
                  const totalCoSkills = cJob.missingSkills.length + cJob.unconfirmedSkills.length;
                  const initials = cJob.company
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((w) => w[0]?.toUpperCase() ?? "")
                    .join("");
                  const masteredCount = [...cJob.missingSkills, ...cJob.unconfirmedSkills].filter((sk) => {
                    const cached = demoRoadmaps[`${cJob.id}::${sk}`];
                    return cached && cached.steps.every((st) => DONE_STATUSES.has(st.status));
                  }).length;

                  return (
                    <button
                      key={cJob.id}
                      type="button"
                      onClick={() => {
                        setActiveJobId(cJob.id);
                        const firstGap = cJob.missingSkills[0] ?? cJob.unconfirmedSkills[0] ?? "Core Skill";
                        setActiveSkillName(firstGap);
                      }}
                      aria-pressed={isCurrentCo}
                      className="flex items-center gap-3 rounded-[12px] border p-3 text-left transition-all cursor-pointer"
                      style={{
                        backgroundColor: isCurrentCo ? "#EEF2FF" : "#FFFFFF",
                        borderColor: isCurrentCo ? "#3730A3" : "#E2E8F0",
                        boxShadow: isCurrentCo ? "0 6px 16px -8px rgba(55, 48, 163, 0.32)" : "none",
                      }}
                    >
                      <div
                        className="w-9 h-9 rounded-[10px] border flex items-center justify-center text-xs font-semibold shrink-0"
                        style={{
                          backgroundColor: cJob.companyProfile?.accentBg ?? "#EEF2FF",
                          color: cJob.companyProfile?.accentText ?? "#3730A3",
                          borderColor: "var(--color-mist)",
                        }}
                      >
                        {initials || "CO"}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold truncate" style={{ color: "var(--color-ink)" }}>
                          {cJob.company}
                        </p>
                        <p className="text-[11px] truncate" style={{ color: "var(--color-graphite)" }}>
                          {cJob.title}
                        </p>
                        <p className="text-[10px] font-medium mt-0.5 tabular-nums" style={{ color: masteredCount > 0 ? "#059669" : "#64748B" }}>
                          {masteredCount}/{totalCoSkills} skill trees done
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t space-y-2" style={{ borderColor: "var(--color-mist)" }}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
                  2. Skill Categories for {effectiveCompany}
                </p>
                <span className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                  Pick a skill category to open its tree
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {skillCategoriesForJob.map((cat) => {
                  const isCurrentSkill = cat.name === activeSkillName;
                  const cached = demoRoadmaps[`${activeJobId}::${cat.name}`];
                  const doneNodes = cached
                    ? cached.steps.filter((s) => DONE_STATUSES.has(s.status)).length
                    : 0;
                  const totalNodes = cached ? cached.steps.length : 4;
                  const allDone = cached ? doneNodes === totalNodes : false;

                  return (
                    <button
                      key={cat.name}
                      type="button"
                      onClick={() => setActiveSkillName(cat.name)}
                      aria-pressed={isCurrentSkill}
                      className="inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-all"
                      style={{
                        backgroundColor: isCurrentSkill ? "#3730A3" : allDone ? "#ECFDF5" : "#F8FAFC",
                        borderColor: isCurrentSkill ? "#3730A3" : allDone ? "#059669" : "#E2E8F0",
                        color: isCurrentSkill ? "#FFFFFF" : allDone ? "#059669" : "#0F172A",
                      }}
                    >
                      <span>{cat.name}</span>
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[10px] tabular-nums"
                        style={{
                          backgroundColor: isCurrentSkill ? "rgba(255,255,255,0.18)" : "#E2E8F0",
                          color: isCurrentSkill ? "#FFFFFF" : "#475569",
                        }}
                      >
                        {allDone ? "✓" : `${doneNodes}/${totalNodes}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-[12px] border px-4 py-3 text-sm"
              style={{ backgroundColor: "var(--color-danger-50)", borderColor: "var(--color-danger-100)", color: "var(--color-danger)" }}
            >
              {error}
            </div>
          )}
          {notice && (
            <div
              role="status"
              className="rounded-[12px] border px-4 py-3 text-sm"
              style={{ backgroundColor: "var(--color-positive-50)", borderColor: "var(--color-positive-100)", color: "var(--color-positive)" }}
            >
              {notice}
            </div>
          )}

          {loading || reassessBusy || (busy && !modalBusy) ? (
            <div className="space-y-3">
              <TabLoadingSkeleton
                title={
                  reassessBusy
                    ? "Reassessing your skill progress…"
                    : genPhase || `Generating your focused roadmap for ${skillName}…`
                }
                subtitle="Fetching verified learning resources and structuring Learn → Build → Prove steps."
                variant="two-col"
              />
              {onExploreCampus && (
                <div
                  className="flex flex-col gap-2 rounded-[12px] border px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                  style={{ backgroundColor: "var(--color-ember-50)", borderColor: "var(--color-ember-100)", color: "var(--color-ink)" }}
                >
                  <p className="leading-relaxed">
                    <strong>You can leave this page.</strong> We will message you in the campus
                    when the roadmap is ready.
                  </p>
                  <button
                    type="button"
                    onClick={onExploreCampus}
                    className="shrink-0 rounded-[10px] px-3 py-1.5 text-xs font-semibold"
                    style={{ backgroundColor: "var(--color-ember)", color: "var(--color-canvas)" }}
                  >
                    Back to campus
                  </button>
                </div>
              )}
            </div>
          ) : roadmap && (
            <>
              {confirmReplace && (
                <div
                  className="rounded-[12px] border px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                  style={{ backgroundColor: "var(--color-warning-50)", borderColor: "var(--color-warning-100)" }}
                >
                  <p className="text-xs font-medium" style={{ color: "var(--color-warning)" }}>
                    A saved roadmap already exists for {roadmap.skillName}. Replace it with this draft?
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy || saving}
                      onClick={() => void saveDraft(true)}
                      className="btn-glass-primary rounded-[10px] px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      Confirm replace
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReplace(false)}
                      className="px-3 py-1.5 text-xs font-medium cursor-pointer"
                      style={{ color: "var(--color-graphite)" }}
                    >
                      Keep existing
                    </button>
                  </div>
                </div>
              )}

              {similarConflict && (
                <div
                  className="rounded-[12px] border px-4 py-3 space-y-2.5"
                  style={{
                    backgroundColor: "var(--color-ember-50)",
                    borderColor: "var(--color-ember-100)",
                  }}
                >
                  <div>
                    <p className="text-xs font-semibold" style={{ color: "var(--color-ember)" }}>
                      Similar roadmap found
                    </p>
                    <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                      You already saved <strong style={{ color: "var(--color-ink)" }}>{similarConflict.roadmap.skill}</strong>
                      {similarConflict.roadmap.jobTitle
                        ? ` for ${similarConflict.roadmap.jobTitle}${similarConflict.roadmap.company ? ` · ${similarConflict.roadmap.company}` : ""}`
                        : ""}.
                      {similarConflict.reason ? ` ${similarConflict.reason}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy || saving}
                      onClick={() =>
                        void saveDraft(false, {
                          replaceRoadmapId: similarConflict.roadmap.roadmapId,
                        })
                      }
                      className="rounded-[10px] px-3.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      style={{ backgroundColor: "var(--color-ember)", color: "var(--color-on-action)" }}
                    >
                      Overwrite existing
                    </button>
                    <button
                      type="button"
                      disabled={busy || saving}
                      onClick={() => void saveDraft(false, { allowSimilar: true })}
                      className="rounded-[10px] border px-3.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
                      style={{
                        backgroundColor: "var(--color-paper)",
                        borderColor: "var(--color-mist)",
                        color: "var(--color-ink)",
                      }}
                    >
                      Keep both
                    </button>
                    <button
                      type="button"
                      onClick={() => setSimilarConflict(null)}
                      className="px-2 py-1.5 text-xs font-medium cursor-pointer"
                      style={{ color: "var(--color-graphite)" }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Unified Summary & View Control Bar */}
              <section
                className="rounded-[12px] border px-5 py-3.5 space-y-3"
                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
                    <StatusBadge tone={roadmap.saved ? "positive" : "warning"}>
                      {roadmap.saved ? `Saved v${roadmap.version ?? 1}` : "Unsaved draft"}
                    </StatusBadge>
                    <StatusBadge tone={roadmap.priority === "High" ? "danger" : "warning"}>
                      {`${roadmap.priority} priority`}
                    </StatusBadge>
                    <span style={{ color: "var(--color-graphite)" }}>
                      Level: <strong style={{ color: "var(--color-ink)" }}>{roadmap.currentLevel}</strong> →{" "}
                      <strong style={{ color: "var(--color-ink)" }}>{roadmap.targetLevel}</strong>
                    </span>
                    <span className="tabular-nums" style={{ color: "var(--color-graphite)" }}>
                      · Est. <strong style={{ color: "var(--color-ink)" }}>{roadmap.totalHours} hours</strong>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {!roadmap.saved && (
                      <div className="flex items-center gap-1.5 pr-2.5 border-r" style={{ borderColor: "var(--color-fog)" }}>
                        <button
                          type="button"
                          disabled={busy || saving}
                          onClick={() => void regenerateDraft()}
                          title="Generate a new draft roadmap"
                          className="rounded-[10px] border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors"
                          style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                        >
                          Regenerate
                        </button>
                        <button
                          type="button"
                          disabled={busy || saving}
                          onClick={changeIntakeAnswers}
                          title="Reopen the intake with your last answers"
                          className="rounded-[10px] px-2 py-1.5 text-xs font-medium cursor-pointer hover:underline underline-offset-2"
                          style={{ color: "var(--color-ember)" }}
                        >
                          Change my answers
                        </button>
                        <button
                          type="button"
                          disabled={busy || saving}
                          onClick={discardDraft}
                          title="Discard draft and return to Gaps"
                          className="rounded-[10px] border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors"
                          style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}
                        >
                          Discard
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowPaceForm((v) => !v)}
                      aria-expanded={showPaceForm}
                      className="rounded-[10px] border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors"
                      style={{
                        backgroundColor: showPaceForm ? "var(--color-warm-fog)" : "var(--color-paper)",
                        borderColor: "var(--color-mist)",
                        color: "var(--color-ink)",
                      }}
                    >
                      {showPaceForm ? "Hide schedule" : "Set study pace"}
                    </button>

                    <div
                      className="inline-flex rounded-[10px] border p-0.5"
                      style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)" }}
                    >
                      <button
                        type="button"
                        onClick={() => setViewMode("map")}
                        className="rounded-[8px] px-3 py-1 text-xs font-semibold cursor-pointer transition-colors"
                        style={{
                          backgroundColor: viewMode === "map" ? "var(--color-paper)" : "transparent",
                          color: viewMode === "map" ? "var(--color-ink)" : "var(--color-graphite)",
                        }}
                      >
                        Skill Tree
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode("list")}
                        className="rounded-[8px] px-3 py-1 text-xs font-semibold cursor-pointer transition-colors"
                        style={{
                          backgroundColor: viewMode === "list" ? "var(--color-paper)" : "transparent",
                          color: viewMode === "list" ? "var(--color-ink)" : "var(--color-graphite)",
                        }}
                      >
                        List
                      </button>
                    </div>
                  </div>
                </div>

                {showPaceForm && (
                  <div
                    className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t items-end"
                    style={{ borderColor: "var(--color-fog)" }}
                  >
                    <div>
                      <label className="block text-[11px] font-medium mb-1" style={{ color: "var(--color-graphite)" }}>
                        Study hours / week
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={80}
                        value={hoursPerWeek}
                        onChange={(e) => setHoursPerWeek(e.target.value)}
                        placeholder="e.g. 6"
                        className="w-full rounded-[10px] border px-3 py-2 text-xs"
                        style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-paper)" }}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium mb-1" style={{ color: "var(--color-graphite)" }}>
                        Target date
                      </label>
                      <input
                        type="date"
                        value={targetDate}
                        onChange={(e) => setTargetDate(e.target.value)}
                        className="w-full rounded-[10px] border px-3 py-2 text-xs"
                        style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-paper)" }}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy || saving}
                        onClick={() => void regenerateDraft()}
                        className="rounded-[10px] border px-3.5 py-2 text-xs font-semibold cursor-pointer"
                        style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                      >
                        Recalculate fit
                      </button>
                      <button
                        type="button"
                        disabled={busy || saving}
                        onClick={changeIntakeAnswers}
                        title="Reopen the intake with your last answers"
                        className="px-1 py-2 text-xs font-medium cursor-pointer hover:underline underline-offset-2"
                        style={{ color: "var(--color-ember)" }}
                      >
                        Change my answers
                      </button>
                    </div>
                  </div>
                )}

                {rationaleText && (
                  <div
                    className="rounded-[10px] border px-3.5 py-3 space-y-1.5"
                    style={{
                      backgroundColor: "var(--color-canvas)",
                      borderColor: "var(--color-mist)",
                    }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p
                        className="text-xs leading-relaxed whitespace-pre-line"
                        style={{ color: "var(--color-graphite)" }}
                      >
                        {showRationaleMore ? rationaleText : rationaleCollapsed}
                      </p>
                      {rationaleCanExpand && (
                        <button
                          type="button"
                          onClick={() => setShowRationaleMore((value) => !value)}
                          className="shrink-0 text-[11px] font-semibold cursor-pointer hover:underline underline-offset-2"
                          style={{ color: "var(--color-ember)" }}
                          aria-expanded={showRationaleMore}
                        >
                          {showRationaleMore ? "Show less" : "View more"}
                        </button>
                      )}
                    </div>
                    {showRationaleMore && (
                      <p className="text-[10px]" style={{ color: "var(--color-steel)" }}>
                        Why this plan: generated from your goal, time and the computed skill gap.
                      </p>
                    )}
                  </div>
                )}
                {prerequisiteWarning && (
                  <p
                    className="rounded-[10px] border px-3 py-2 text-xs"
                    style={{ backgroundColor: "var(--color-warning-50)", borderColor: "var(--color-warning-100)", color: "var(--color-warning)" }}
                  >
                    {prerequisiteWarning}
                  </p>
                )}
              </section>

              {/* Duolingo-Style Interactive Skill Tree View */}
              {viewMode === "map" && (
                <DuolingoSkillTree
                  skillName={roadmap.skillName}
                  companyName={effectiveCompany}
                  jobTitle={effectiveJobTitle}
                  steps={roadmap.steps}
                  busy={modalBusy || busy}
                  onUpdateTask={updateTask}
                  onOpenModal={(taskId) => setActiveTaskId(taskId)}
                  onSubmitCapstone={roadmap.saved && liveMode ? () => setShowCapstoneReview(true) : undefined}
                  hasCapstoneReview={Boolean(roadmap.capstoneReview)}
                />
              )}

              {/* Distilled Roadmap List View */}
              {viewMode === "list" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                      {roadmap.steps.length} steps · click any step to log progress or open resources
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowCompleted((v) => !v)}
                      className="text-xs font-semibold underline underline-offset-2 cursor-pointer"
                      style={{ color: "var(--color-ember)" }}
                    >
                      {showCompleted ? "Collapse already-known steps" : "Show already-known steps"}
                    </button>
                  </div>

                  {roadmap.steps.map((step) => {
                    const collapsed = step.status === "completed_self_reported" && !showCompleted;
                    if (collapsed) {
                      return (
                        <div
                          key={step.id}
                          className="rounded-[10px] border px-4 py-2.5 flex items-center justify-between gap-3"
                          style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                        >
                          <span className="text-xs line-through" style={{ color: "var(--color-pewter)" }}>
                            {step.title} · Already known
                          </span>
                          <button
                            type="button"
                            onClick={() => void updateTask(step, { marking: "need_study" })}
                            className="text-xs font-semibold underline cursor-pointer"
                            style={{ color: "var(--color-ember)" }}
                          >
                            Undo
                          </button>
                        </div>
                      );
                    }

                    return (
                      <article
                        key={step.id}
                        className="rounded-[12px] border p-4 sm:p-5 space-y-3 transition-colors"
                        style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded border"
                                style={{
                                  borderColor: tagColor(step.tag),
                                  color: tagColor(step.tag),
                                }}
                              >
                                {step.tag}
                              </span>
                              {step.isCapstone && (
                                <span
                                  className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded border"
                                  style={{
                                    borderColor: "var(--color-positive)",
                                    color: "var(--color-positive)",
                                  }}
                                >
                                  Capstone
                                </span>
                              )}
                              <span className="text-[11px] tabular-nums" style={{ color: "var(--color-pewter)" }}>
                                {step.estHours}h est.
                              </span>
                            </div>
                            <h3 className="text-sm sm:text-base font-semibold" style={{ color: "var(--color-ink)" }}>
                              {step.title}
                            </h3>
                          </div>

                          <button
                            type="button"
                            onClick={() => setActiveTaskId(step.id)}
                            className="shrink-0 rounded-[10px] border px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors"
                            style={{
                              backgroundColor: "var(--color-paper)",
                              borderColor: "var(--color-mist)",
                              color: "var(--color-ink)",
                            }}
                          >
                            Open step
                          </button>
                        </div>

                        {step.advice && (
                          <p className="text-xs leading-relaxed max-w-[72ch]" style={{ color: "var(--color-graphite)" }}>
                            {step.advice}
                          </p>
                        )}

                        {step.milestone && (
                          <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                            <strong style={{ color: "var(--color-ink)" }}>Milestone:</strong> {step.milestone}
                          </p>
                        )}

                        {!!(step.links ?? []).length && (
                          <div
                            className="pt-2.5 border-t flex flex-wrap items-center gap-2"
                            style={{ borderColor: "var(--color-fog)" }}
                          >
                            {(step.links ?? []).map((link, idx) => (
                              <a
                                key={link.id || `${link.url}-${idx}`}
                                href={safeHttpUrl(link.url)}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1.5 rounded-[8px] border px-2.5 py-1 text-xs font-medium hover:underline underline-offset-2"
                                style={{
                                  backgroundColor: "var(--color-warm-fog)",
                                  borderColor: "var(--color-mist)",
                                  color: "var(--color-ink)",
                                }}
                              >
                                <span className="truncate max-w-[260px]">{link.title}</span>
                                <span aria-hidden="true" style={{ color: "var(--color-ember)" }}>↗</span>
                              </a>
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </main>

      {/* Node / Task Detail Modal (Full View) */}
      {activeTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="roadmap-node-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveTaskId(null);
          }}
        >
          <div
            ref={modalRef}
            tabIndex={-1}
            className="max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-[16px] border bg-[var(--color-paper)] p-5 sm:p-6 space-y-5 shadow-xl focus:outline-none"
            style={{ borderColor: "var(--color-mist)" }}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
                  {activeTask.phase} · {activeTask.estHours}h est.
                </p>
                <h2 id="roadmap-node-modal-title" className="text-lg sm:text-xl font-semibold leading-snug" style={{ color: "var(--color-ink)" }}>
                  {activeTask.title}
                </h2>
                <p className="text-xs" style={{ color: "var(--color-pewter)" }}>
                  {roadmap?.currentLevel} → {roadmap?.targetLevel} · {roadmap?.priority} priority
                  {roadmap?.coverage ? ` · ${roadmap.coverage}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTaskId(null)}
                aria-label="Close modal"
                className="shrink-0 rounded-[8px] border px-2.5 py-1 text-xs font-medium cursor-pointer"
                style={{ borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}
              >
                Esc
              </button>
            </div>

            {/* Guidance & Milestone */}
            <div className="space-y-3">
              {activeTask.advice && (
                <p className="text-xs sm:text-sm leading-relaxed max-w-[62ch]" style={{ color: "var(--color-graphite)" }}>
                  {activeTask.advice}
                </p>
              )}
              {activeTask.milestone && (
                <div
                  className="rounded-[10px] border px-3.5 py-2.5 text-xs leading-relaxed"
                  style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                >
                  <span className="font-semibold">Target milestone: </span>
                  <span style={{ color: "var(--color-graphite)" }}>{activeTask.milestone}</span>
                </div>
              )}
            </div>

            {/* Status & Proof */}
            <div className="space-y-3 pt-4 border-t" style={{ borderColor: "var(--color-fog)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                  Progress
                </p>
                {!roadmap?.saved && (
                  <span className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                    Save roadmap to persist
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: "need_study", label: "Need study", activeStatus: "not_started" },
                    { id: "not_sure", label: "In progress", activeStatus: "in_progress" },
                    { id: "already_know", label: "Completed", activeStatus: "completed_self_reported" },
                  ] as const
                ).map((opt) => {
                  const active = activeTask.status === opt.activeStatus;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={modalBusy}
                      onClick={() => void updateTask(activeTask, { marking: opt.id })}
                      className="rounded-[8px] border px-3 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50 transition-colors"
                      style={{
                        backgroundColor: active ? "var(--color-ink)" : "var(--color-paper)",
                        borderColor: active ? "var(--color-ink)" : "var(--color-mist)",
                        color: active ? "var(--color-paper)" : "var(--color-ink)",
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {liveMode && onReassess && activeTask.status === "completed_evidence_linked" && (
                <div className="pt-1">
                  <button
                    type="button"
                    disabled={reassessBusy}
                    onClick={onReassess}
                    className="rounded-[10px] border px-3 py-1.5 text-xs font-semibold cursor-pointer"
                    style={{ borderColor: "var(--color-ember)", color: "var(--color-ember)" }}
                  >
                    {reassessBusy ? "Reassessing…" : "Reassess"}
                  </button>
                </div>
              )}
            </div>

            {/* Learning Resources */}
            <div className="space-y-2.5 pt-4 border-t" style={{ borderColor: "var(--color-fog)" }}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ink)" }}>
                  Resources ({Math.min(activeTask.links.length, 5)})
                </h3>
                {liveMode && roadmap?.saved && (
                  <button
                    type="button"
                    disabled={modalBusy || Boolean(activeTask.findMoreUsed)}
                    onClick={() => void findMore(activeTask)}
                    className="text-xs font-medium underline underline-offset-2 cursor-pointer disabled:opacity-45"
                    style={{ color: "var(--color-ember)" }}
                  >
                    {activeTask.findMoreUsed ? "Find more used" : "Find more"}
                  </button>
                )}
              </div>

              {activeTask.links.length > 0 ? (
                <div
                  className="rounded-[10px] border divide-y divide-[var(--color-fog)] overflow-hidden"
                  style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-paper)" }}
                >
                  {activeTask.links.slice(0, 5).map((link, idx) => (
                    <a
                      key={link.id || `${link.url}-${idx}`}
                      href={safeHttpUrl(link.url)}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--color-warm-fog)]"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium truncate" style={{ color: "var(--color-ink)" }}>
                          {link.title}
                        </p>
                        <p className="text-[11px] truncate" style={{ color: "var(--color-pewter)" }}>
                          {[link.provider, link.cost, link.duration].filter(Boolean).join(" · ") || "Learning resource"}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-semibold" style={{ color: "var(--color-ember)" }}>
                        Open ↗
                      </span>
                    </a>
                  ))}
                </div>
              ) : (
                <p className="text-xs" style={{ color: "var(--color-pewter)" }}>
                  No verified resource found.
                  {activeTask.suggestedSearch ? ` Suggested search: “${activeTask.suggestedSearch}”` : ""}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {roadmap && roadmap.saved && (
        <CapstoneReviewModal
          open={showCapstoneReview}
          roadmapId={roadmap.id}
          skillName={roadmap.skillName}
          backLabel="Back to roadmap"
          initialReview={(roadmap.capstoneReview as CapstoneReviewResponse | null | undefined) ?? null}
          onClose={() => {
            setShowCapstoneReview(false);
            if (roadmap.saved) void loadOrGenerate();
          }}
          onConfirmed={() => {
            void loadOrGenerate();
          }}
        />
      )}

      <RoadmapIntakeSheet
        open={intakeOpen}
        skillName={activeSkillName}
        jobTitle={effectiveJobTitle}
        currentLevel={roadmap?.currentLevel ?? "None"}
        targetLevel={roadmap?.targetLevel ?? "Intermediate"}
        initial={intakeInitial}
        preferences={preferences}
        busy={busy}
        error={intakeOpen ? error : ""}
        onSkip={() => void generateWithIntake(null)}
        onGenerate={(context) => void generateWithIntake(context)}
      />
    </div>
  );
}
