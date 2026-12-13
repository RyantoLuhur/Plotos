import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api } from "../api/client";
import { JobDetailDrawer } from "../components/JobDetailDrawer";
import { CareerCoachCard } from "../components/CareerCoachCard";
import { TabLoadingSkeleton } from "../components/TabLoadingSkeleton";
import { WorkspaceStepper } from "../components/WorkspaceStepper";
import { safeHttpUrl } from "../utils/url";
import {
  StatusBadge,
  TONE_SOLID,
  TONE_STYLE,
  toneForMarketStatus,
} from "../components/StatusBadge";
import {
  computeJobMatch,
  getMarketSnapshot,
  INITIAL_RANKED_JOBS,
  LOW_SAMPLE_THRESHOLD,
  type Coaching,
  type JobPostingItem,
  type MarketSnapshotMeta,
  type ReassessSummary,
  type SkillItem,
} from "../types/assessment";

interface RankedJobsPageProps {
  targetRole?: string;
  locationPreference?: string;
  confirmedSkills: SkillItem[];
  selectedJobId: string;
  onSelectJobId: (jobId: string) => void;
  onNavigateStep: (step: 1 | 2 | 3 | 4 | 5) => void;
  onSearchJobs?: (
    targetRole: string,
    locationPreference: string,
    searchMode?: "standard" | "freelance",
  ) => void | Promise<void>;
  searchBusy?: boolean;
  searchStatus?: string;
  searchError?: string;
  hasSearched?: boolean;
  liveMode?: boolean;
  onAnalyzeGaps?: (job: JobPostingItem) => void;
  onOpenRoadmap?: (jobId: string, skill: string) => void;
  onReassess?: () => void;
  reassessBusy?: boolean;
  reassessSummary?: ReassessSummary | null;
  onConfirmSkill?: (skillName: string) => void;
  onBackHome: () => void;
  onExploreCampus?: () => void;
  coaching?: Coaching | null;
  sampleNotice?: string | null;
  jobsOverride?: JobPostingItem[] | null;
  marketOverride?: MarketSnapshotMeta;
  emptyResultsMessage?: string;
}

function formatEngineLabel(engine?: string) {
  switch ((engine ?? "").toLowerCase()) {
    case "google_jobs":
      return "Google Jobs";
    case "glassdoor_jobs":
      return "Glassdoor";
    case "indeed_jobs":
      return "Indeed";
    case "upwork_jobs":
      return "Upwork";
    case "tavily":
      return "Tavily";
    default:
      return engine || "";
  }
}

function dateValue(value: string) {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function hostnameOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "original posting";
  }
}

const MARKET_LEGEND = [
  { label: "Matched", tone: "positive" as const },
  { label: "Needs proof", tone: "warning" as const },
  { label: "Needs learning", tone: "danger" as const },
  { label: "Taught later", tone: "neutral" as const },
  { label: "Unclear mapping", tone: "warning" as const },
];

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function AnimatedScore({
  value,
  color,
  subtitle,
  title,
}: {
  value: number;
  color: string;
  subtitle: string;
  title: string;
}) {
  // OPT-020: animate the number via a DOM ref instead of setState on every
  // animation frame, so the card never re-renders 60×/second.
  const valueRef = useRef<HTMLSpanElement>(null);
  const prevValueRef = useRef(value);

  useEffect(() => {
    const startVal = prevValueRef.current;
    prevValueRef.current = value;
    const node = valueRef.current;
    if (!node) return;
    if (startVal === value || prefersReducedMotion()) {
      node.textContent = `${value}%`;
      return;
    }
    let rafId = 0;
    const duration = 320;
    const startTime = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 4);
      node.textContent = `${Math.round(startVal + (value - startVal) * eased)}%`;
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  const radius = 16;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, value));
  const strokeOffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="flex flex-col items-end shrink-0 pl-2">
      <div className="relative flex items-center justify-center w-10 h-10">
        <svg className="w-10 h-10 -rotate-90" viewBox="0 0 40 40" aria-hidden="true">
          <circle
            cx="20"
            cy="20"
            r={radius}
            fill="none"
            stroke="var(--color-fog)"
            strokeWidth="2.5"
          />
          <circle
            cx="20"
            cy="20"
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={strokeOffset}
            style={{
              transition: "stroke-dashoffset 420ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          />
        </svg>
        <span
          ref={valueRef}
          className="absolute text-[11px] font-semibold tabular-nums leading-none"
          style={{ color }}
        >
          {value}%
        </span>
      </div>
      <div
        className="text-[11px] mt-1 whitespace-nowrap"
        style={{ color: "var(--color-graphite)" }}
        title={title}
      >
        {subtitle}
      </div>
    </div>
  );
}

function CompanyLogo({
  company,
  logoUrl,
  accentBg = "#EEF2FF",
  accentText = "#3730A3",
  size = "md",
}: {
  company: string;
  logoUrl?: string;
  accentBg?: string;
  accentText?: string;
  size?: "md" | "lg";
}) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [logoUrl, company]);

  const dims = size === "lg" ? "w-14 h-14 rounded-[14px] text-lg" : "w-11 h-11 rounded-[12px] text-sm";
  const initials = company
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  if (logoUrl && !imgFailed) {
    return (
      <img
        src={logoUrl}
        alt={`${company} logo`}
        onError={() => setImgFailed(true)}
        className={`${dims} object-contain border shrink-0 bg-white p-1.5`}
        style={{ borderColor: "var(--color-mist)" }}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${dims} border flex items-center justify-center font-semibold shrink-0 tracking-tight`}
      style={{
        backgroundColor: accentBg,
        color: accentText,
        borderColor: "var(--color-mist)",
      }}
    >
      {initials || "CO"}
    </div>
  );
}

export function RankedJobsPage({
  targetRole,
  locationPreference,
  confirmedSkills,
  selectedJobId,
  onSelectJobId,
  onNavigateStep,
  onSearchJobs,
  searchBusy = false,
  searchStatus = "",
  searchError = "",
  hasSearched = true,
  liveMode = false,
  onAnalyzeGaps,
  onOpenRoadmap,
  onReassess,
  reassessBusy = false,
  reassessSummary = null,
  onConfirmSkill,
  onBackHome,
  onExploreCampus,
  coaching = null,
  sampleNotice = null,
  jobsOverride,
  marketOverride,
  emptyResultsMessage,
}: RankedJobsPageProps) {
  const [roleInput, setRoleInput] = useState(targetRole ?? "");
  const [locationInput, setLocationInput] = useState(locationPreference ?? "");
  const [searchMode, setSearchMode] = useState<"standard" | "freelance">("standard");
  const [hasManuallyToggledVerified, setHasManuallyToggledVerified] = useState(false);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [showSavedOnly, setShowSavedOnly] = useState(false);
  const [expandedSkillIds, setExpandedSkillIds] = useState<Record<string, boolean>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [selectedEngine, setSelectedEngine] = useState<string | null>(null);
  const [selectedJobType, setSelectedJobType] = useState<string | null>(null);
  const [selectedWorkMode, setSelectedWorkMode] = useState<string | null>(null);
  const [strongMatchOnly, setStrongMatchOnly] = useState(false);
  const [salaryOnly, setSalaryOnly] = useState(false);
  const [recentOnly, setRecentOnly] = useState(false);
  const [highRatedOnly, setHighRatedOnly] = useState(false);
  const [tagSearchInput, setTagSearchInput] = useState("");
  const [showAllTags, setShowAllTags] = useState(false);
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());

  const captureCardPositions = () => {
    const rects = new Map<string, DOMRect>();
    for (const [id, el] of cardRefs.current.entries()) {
      rects.set(id, el.getBoundingClientRect());
    }
    prevRectsRef.current = rects;
  };

  const toggleSkillFilter = (skillName: string | null) => {
    captureCardPositions();
    if (!skillName) {
      setSelectedTags([]);
      return;
    }
    const key = skillName.trim().toLowerCase();
    setSelectedTags((prev) =>
      prev.some((t) => t.trim().toLowerCase() === key)
        ? prev.filter((t) => t.trim().toLowerCase() !== key)
        : [...prev, skillName],
    );
  };

  const clearAllTagFilters = () => {
    captureCardPositions();
    setSelectedTags([]);
    setSelectedEngine(null);
    setSelectedJobType(null);
    setSelectedWorkMode(null);
    setStrongMatchOnly(false);
    setSalaryOnly(false);
    setRecentOnly(false);
    setHighRatedOnly(false);
    setTagSearchInput("");
  };

  const openDrawerWithTransition = (jobId: string) => {
    const apply = () => {
      onSelectJobId(jobId);
      setDrawerOpen(true);
    };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (typeof doc.startViewTransition === "function" && !prefersReducedMotion()) {
      doc.startViewTransition(apply);
    } else {
      apply();
    }
  };

  const owner = liveMode ? localStorage.getItem("plotos:userId") : null;
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [bookmarkError, setBookmarkError] = useState("");
  useEffect(() => {
    if (!owner) return;
    let current = true;
    setBookmarkBusy(true);
    api<{ jobs: { id: string }[] }>(`/users/${owner}/library`)
      .then(library => { if (current) setSavedIds(library.jobs.map(job => job.id)); })
      .catch(err => { if (current) setBookmarkError(err.message); })
      .finally(() => { if (current) setBookmarkBusy(false); });
    return () => { current = false; };
  }, [owner]);

  const toggleSaveJob = async (jobId: string) => {
    if (liveMode) {
      if (!owner) return;
      setBookmarkBusy(true);
      setBookmarkError("");
      try {
        await api(`/users/${owner}/saved-jobs/${jobId}`, { method: savedIds.includes(jobId) ? "DELETE" : "PUT" });
      } catch (err) {
        setBookmarkError((err as Error).message);
        return;
      } finally {
        setBookmarkBusy(false);
      }
    }
    setSavedIds((prev) => (prev.includes(jobId) ? prev.filter((id) => id !== jobId) : [...prev, jobId]));
  };

  const hideJob = (jobId: string) => {
    setHiddenIds((prev) => (prev.includes(jobId) ? prev : [...prev, jobId]));
  };

  useEffect(() => {
    setRoleInput(targetRole ?? "");
  }, [targetRole]);

  useEffect(() => {
    setLocationInput(locationPreference ?? "");
  }, [locationPreference]);

  // Default: hide unverifiable/expired postings per user preference
  const [onlyVerified, setOnlyVerified] = useState(() =>
    Boolean(jobsOverride) && jobsOverride!.some((job) => job.validationStatus === "Verified active"),
  );

  useEffect(() => {
    if (!hasManuallyToggledVerified && jobsOverride) {
      setOnlyVerified(jobsOverride.some((job) => job.validationStatus === "Verified active"));
    }
  }, [jobsOverride, hasManuallyToggledVerified]);

  const canSearch = Boolean(roleInput.trim() && locationInput.trim()) && !searchBusy;

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSearch || !onSearchJobs) return;
    setHasManuallyToggledVerified(false);
    clearAllTagFilters();
    void onSearchJobs(roleInput.trim(), locationInput.trim(), searchMode);
  };

  const triggerFreelanceMode = () => {
    setSearchMode("freelance");
    if (canSearch && onSearchJobs) {
      setHasManuallyToggledVerified(false);
      clearAllTagFilters();
      void onSearchJobs(roleInput.trim(), locationInput.trim() || "Remote", "freelance");
    }
  };

  const computedJobs = useMemo(() => {
    if (!hasSearched) return [];
    const baseJobs = jobsOverride !== undefined ? (jobsOverride ?? []) : INITIAL_RANKED_JOBS;
    return baseJobs
      .map((job) => (jobsOverride !== undefined ? job : computeJobMatch(job, confirmedSkills)))
      .sort(
        (a, b) =>
          Number(b.validationStatus === "Verified active") -
            Number(a.validationStatus === "Verified active") ||
          b.matchScore - a.matchScore ||
          dateValue(b.dateFound) - dateValue(a.dateFound) ||
          a.title.localeCompare(b.title),
      );
  }, [confirmedSkills, jobsOverride, hasSearched]);

  const { topUnconfirmedSkill, topUnconfirmedCount } = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const job of computedJobs) {
      const seen = new Set<string>();
      for (const skill of job.unconfirmedSkills) {
        const key = skill.trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const existing = counts.get(key);
        if (existing) existing.count += 1;
        else counts.set(key, { label: skill, count: 1 });
      }
    }
    let bestLabel = "";
    let bestCount = 0;
    for (const entry of counts.values()) {
      if (entry.count > bestCount) {
        bestLabel = entry.label;
        bestCount = entry.count;
      }
    }
    return { topUnconfirmedSkill: bestLabel, topUnconfirmedCount: bestCount };
  }, [computedJobs]);

  const baseVisibleJobs = useMemo(
    () =>
      onlyVerified
        ? computedJobs.filter((j) => j.validationStatus === "Verified active")
        : computedJobs,
    [onlyVerified, computedJobs],
  );

  const extractJobTypeTags = (job: JobPostingItem): string[] => {
    const raw = (job.employmentType ?? "").trim();
    if (!raw) return [];
    const tokens = raw
      .split(/[·,/]/)
      .map((t) => t.trim())
      .filter((t) => Boolean(t) && !/[$€£¥\d]/.test(t) && t.length <= 24);
    const known: string[] = [];
    for (const tok of tokens) {
      const lower = tok.toLowerCase();
      if (lower.includes("full-time") || lower === "full time") known.push("Full-time");
      else if (lower.includes("part-time") || lower === "part time") known.push("Part-time");
      else if (lower.includes("intern")) known.push("Internship");
      else if (lower.includes("contract") || lower.includes("temporary")) known.push("Contract");
      else if (lower.includes("fixed")) known.push("Fixed price");
      else if (lower.includes("hourly")) known.push("Hourly");
      else if (lower.includes("entry") || lower.includes("junior")) known.push("Entry level");
      else known.push(tok);
    }
    return Array.from(new Set(known));
  };

  const extractWorkModeTag = (job: JobPostingItem): string | null => {
    const wm = (job.workMode ?? "").toLowerCase();
    const loc = (job.location ?? "").toLowerCase();
    if (wm.includes("remote") || loc.includes("remote")) return "Remote";
    if (wm.includes("hybrid") || loc.includes("hybrid")) return "Hybrid";
    if (wm.includes("on-site") || wm.includes("onsite")) return "On-site";
    return null;
  };

  const isRecentJob = (job: JobPostingItem): boolean => {
    if (job.isOlder) return false;
    const ago = (job.postedAgo ?? "").toLowerCase();
    if (ago.includes("just") || ago.includes("today") || /\b\d+\s*(h|hr|hrs|hour|hours)\b/.test(ago)) return true;
    const dayMatch = ago.match(/\b(\d+)\s*(d|day|days)\b/);
    if (dayMatch) return Number(dayMatch[1]) <= 7;
    if (job.postingDate) {
      const diffMs = Date.now() - new Date(job.postingDate).getTime();
      if (!Number.isNaN(diffMs)) return diffMs <= 7 * 86_400_000;
    }
    return false;
  };

  const {
    generatedTagStats,
    availableEngines,
    availableWorkModes,
    availableJobTypes,
    strongMatchCount,
    salaryCount,
    recentCount,
    highRatedCount,
  } = useMemo(() => {
    const skillTagMap = new Map<string, { label: string; count: number }>();
    const engineMap = new Map<string, number>();
    const modeMap = new Map<string, number>();
    const typeMap = new Map<string, number>();
    let strongTotal = 0;
    let salaryTotal = 0;
    let recentTotal = 0;
    let highRatedTotal = 0;

    for (const job of baseVisibleJobs) {
      const eng = formatEngineLabel(job.sourceEngine);
      if (eng) engineMap.set(eng, (engineMap.get(eng) ?? 0) + 1);

      const wm = extractWorkModeTag(job);
      if (wm) modeMap.set(wm, (modeMap.get(wm) ?? 0) + 1);

      for (const jt of extractJobTypeTags(job)) {
        typeMap.set(jt, (typeMap.get(jt) ?? 0) + 1);
      }

      if (job.matchScore >= 75) strongTotal += 1;
      if (job.salaryRange) salaryTotal += 1;
      if (isRecentJob(job)) recentTotal += 1;
      if (typeof job.companyRating === "number" && job.companyRating >= 4.0) highRatedTotal += 1;

      const seenForJob = new Set<string>();
      const rawSkills = [
        ...job.matchedSkills,
        ...job.unconfirmedSkills,
        ...job.missingSkills,
        ...(job.platformTags ?? []),
      ];
      for (const raw of rawSkills) {
        const clean = raw.trim().replace(/\s+/g, " ");
        const key = clean.toLowerCase();
        if (!clean || seenForJob.has(key)) continue;
        seenForJob.add(key);
        const existing = skillTagMap.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          skillTagMap.set(key, { label: clean, count: 1 });
        }
      }
    }

    const toSortedList = (m: Map<string, number>) =>
      Array.from(m.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([label, count]) => ({ label, count }));

    const sortedSkills = Array.from(skillTagMap.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label),
    );

    return {
      generatedTagStats: sortedSkills,
      availableEngines: toSortedList(engineMap),
      availableWorkModes: toSortedList(modeMap),
      availableJobTypes: toSortedList(typeMap),
      strongMatchCount: strongTotal,
      salaryCount: salaryTotal,
      recentCount: recentTotal,
      highRatedCount: highRatedTotal,
    };
  }, [baseVisibleJobs]);

  const selectedTagKeys = useMemo(
    () => new Set(selectedTags.map((t) => t.trim().toLowerCase()).filter(Boolean)),
    [selectedTags],
  );
  const activeAttrCount =
    (selectedEngine ? 1 : 0) +
    (selectedWorkMode ? 1 : 0) +
    (selectedJobType ? 1 : 0) +
    (strongMatchOnly ? 1 : 0) +
    (salaryOnly ? 1 : 0) +
    (recentOnly ? 1 : 0) +
    (highRatedOnly ? 1 : 0);
  const hasActiveTagFilters = selectedTags.length > 0 || activeAttrCount > 0;

  const visibleJobs = useMemo(
    () =>
      baseVisibleJobs.filter((j) => {
        if (hiddenIds.includes(j.id)) return false;
        if (showSavedOnly && !savedIds.includes(j.id)) return false;
        if (selectedEngine && formatEngineLabel(j.sourceEngine) !== selectedEngine) return false;
        if (selectedWorkMode && extractWorkModeTag(j) !== selectedWorkMode) return false;
        if (selectedJobType && !extractJobTypeTags(j).includes(selectedJobType)) return false;
        if (strongMatchOnly && j.matchScore < 75) return false;
        if (salaryOnly && !j.salaryRange) return false;
        if (recentOnly && !isRecentJob(j)) return false;
        if (highRatedOnly && !(typeof j.companyRating === "number" && j.companyRating >= 4.0)) return false;
        if (selectedTagKeys.size > 0) {
          const allTags = new Set(
            [
              ...j.matchedSkills,
              ...j.unconfirmedSkills,
              ...j.missingSkills,
              ...(j.platformTags ?? []),
            ].map((s) => s.trim().toLowerCase()),
          );
          for (const reqTag of selectedTagKeys) {
            if (!allTags.has(reqTag)) return false;
          }
        }
        return true;
      }),
    [
      baseVisibleJobs,
      hiddenIds,
      showSavedOnly,
      savedIds,
      selectedEngine,
      selectedWorkMode,
      selectedJobType,
      strongMatchOnly,
      salaryOnly,
      recentOnly,
      highRatedOnly,
      selectedTagKeys,
    ],
  );

  const selectedJob =
    visibleJobs.find((j) => j.id === selectedJobId) ?? visibleJobs[0] ?? computedJobs[0] ?? null;

  const visibleOrderKey = visibleJobs.map((j) => j.id).join(",");
  useLayoutEffect(() => {
    const prevRects = prevRectsRef.current;
    if (prevRects.size === 0 || prefersReducedMotion()) {
      prevRectsRef.current = new Map();
      return;
    }
    for (const job of visibleJobs) {
      const el = cardRefs.current.get(job.id);
      const prevRect = prevRects.get(job.id);
      if (!el || !prevRect) continue;
      const nextRect = el.getBoundingClientRect();
      const dy = prevRect.top - nextRect.top;
      if (Math.abs(dy) > 1 && typeof el.animate === "function") {
        el.animate(
          [{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
          { duration: 380, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
      }
    }
    prevRectsRef.current = new Map();
  }, [visibleOrderKey]);

  useEffect(() => {
    if (drawerOpen || visibleJobs.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const currentIdx = Math.max(0, visibleJobs.findIndex((j) => j.id === selectedJob?.id));
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        const nextJob = visibleJobs[Math.min(visibleJobs.length - 1, currentIdx + 1)];
        if (nextJob) {
          onSelectJobId(nextJob.id);
          cardRefs.current.get(nextJob.id)?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
        }
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        const prevJob = visibleJobs[Math.max(0, currentIdx - 1)];
        if (prevJob) {
          onSelectJobId(prevJob.id);
          cardRefs.current.get(prevJob.id)?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
        }
      } else if (e.key === "Enter" && selectedJob && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLAnchorElement)) {
        e.preventDefault();
        openDrawerWithTransition(selectedJob.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen, visibleJobs, selectedJob?.id]);

  const unverifiableCount = computedJobs.filter(
    (j) => j.validationStatus !== "Verified active",
  ).length;

  const market = selectedJob
    ? marketOverride ?? getMarketSnapshot(selectedJob.roleFamily)
    : marketOverride ?? null;
  const isLowSample = market ? market.totalListings < LOW_SAMPLE_THRESHOLD : false;
  const validatorConfidence = market
    ? market.validatorConfidence ?? (isLowSample ? "Low" : "High")
    : "Low";
  const isProcessing = searchBusy || reassessBusy;
  const showResults = hasSearched && !isProcessing && computedJobs.length > 0 && Boolean(selectedJob);

  return (
    <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-warm-fog)" }}>
      <WorkspaceStepper
        currentStep={3}
        onNavigateStep={onNavigateStep}
        onBackHome={onBackHome}
      />

      <main className="flex-1 pt-8 pb-12 sm:pt-12 sm:pb-16">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8">
          {/* Top Header + Search Cluster (tight grouping) */}
          <div className="space-y-5">
            {/* Page Header */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--color-ember)" }}>
                  Step 03 · Ranked Jobs &amp; Market Snapshot
                </p>
                <h1
                  className="text-3xl sm:text-4xl font-semibold leading-[1.08]"
                  style={{ color: "var(--color-ink)", letterSpacing: "-0.025em" }}
                >
                  Ranked Job Postings
                </h1>
                <p className="text-sm leading-relaxed max-w-[66ch]" style={{ color: "var(--color-graphite)" }}>
                  {showResults ? (
                    <>
                      Scored against {confirmedSkills.length} reviewed skills
                      {targetRole?.trim() ? (
                        <>
                          {" "}
                          for <strong style={{ color: "var(--color-ink)" }}>{targetRole}</strong>
                        </>
                      ) : null}
                      {locationPreference?.trim() ? (
                        <>
                          {" "}
                          in <strong style={{ color: "var(--color-ink)" }}>{locationPreference}</strong>
                        </>
                      ) : null}
                      . Select any posting to inspect details and analyze gaps.
                    </>
                  ) : (
                    <>
                      Enter your target role and preferred location to search and score live job postings against your{" "}
                      <strong style={{ color: "var(--color-ink)" }}>{confirmedSkills.length} reviewed skills</strong>.
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {liveMode && (
                  <a
                    href="/account"
                    className="rounded-[10px] border px-3 py-2 text-xs font-medium transition-colors"
                    style={{
                      backgroundColor: "var(--color-paper)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-graphite)",
                    }}
                  >
                    My workspace
                  </a>
                )}
                {showResults && onReassess && (
                  <button
                    type="button"
                    disabled={reassessBusy || searchBusy}
                    onClick={onReassess}
                    className="rounded-[10px] border px-3.5 py-2 text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50"
                    style={{
                      backgroundColor: "var(--color-paper)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-ink)",
                    }}
                  >
                    {reassessBusy ? "Reassessing…" : "Reassess"}
                  </button>
                )}
                {showResults && (unverifiableCount > 0 || !onlyVerified) && (
                  <label
                    className="inline-flex items-center gap-2 text-xs font-medium px-3.5 py-2 rounded-[10px] border cursor-pointer"
                    style={{
                      backgroundColor: "var(--color-paper)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-ink)",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={onlyVerified}
                      onChange={(e) => {
                        setHasManuallyToggledVerified(true);
                        setOnlyVerified(e.target.checked);
                      }}
                      className="cursor-pointer"
                      style={{ accentColor: "var(--color-ember)" }}
                    />
                    <span className="tabular-nums">Hide unverifiable ({unverifiableCount})</span>
                  </label>
                )}
              </div>
            </div>

            {/* Compact Search Toolbar */}
            <section
              aria-label="Job search criteria"
              className="rounded-[12px] overflow-hidden border"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-mist)",
              }}
            >
              {searchBusy && (
                <>
                  <div className="h-0.5 w-full" style={{ backgroundColor: "var(--color-fog)" }}>
                    <div
                      className="h-full w-full animate-pulse"
                      style={{ backgroundColor: "var(--color-ember)" }}
                    />
                  </div>
                  <div
                    className="flex flex-col gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                    style={{ backgroundColor: "var(--color-ember-50)", color: "var(--color-ink)" }}
                  >
                    <p className="leading-relaxed">
                      <strong>You can leave this page.</strong> The search keeps running in the
                      background and we will message you in the campus when the results are ready.
                    </p>
                    {onExploreCampus && (
                      <button
                        type="button"
                        onClick={onExploreCampus}
                        className="shrink-0 rounded-[10px] px-3 py-1.5 text-xs font-semibold"
                        style={{ backgroundColor: "var(--color-ember)", color: "var(--color-canvas)" }}
                      >
                        Back to campus
                      </button>
                    )}
                  </div>
                </>
              )}

              <form onSubmit={handleSearchSubmit} className="p-4 sm:p-5 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-5 space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <label
                        htmlFor="target-role-input"
                        className="text-xs font-semibold"
                        style={{ color: "var(--color-ink)" }}
                      >
                        Target Role
                      </label>
                      <span className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                        Any major or field
                      </span>
                    </div>
                    <input
                      id="target-role-input"
                      type="text"
                      value={roleInput}
                      onChange={(e) => setRoleInput(e.target.value)}
                      disabled={searchBusy}
                      placeholder="e.g. UX Designer, Financial Analyst, AI Engineer"
                      className="w-full rounded-[10px] px-3.5 py-2 text-sm border transition-colors focus:outline-none focus:border-[var(--color-ember)] disabled:opacity-60"
                      style={{
                        backgroundColor: "var(--color-paper)",
                        borderColor: "var(--color-mist)",
                        color: "var(--color-ink)",
                      }}
                    />
                  </div>

                  <div className="md:col-span-5 space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <label
                        htmlFor="location-preference"
                        className="text-xs font-semibold"
                        style={{ color: "var(--color-ink)" }}
                      >
                        Search location
                      </label>
                      <span className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                        City, country, or remote
                      </span>
                    </div>
                    <input
                      id="location-preference"
                      type="text"
                      value={locationInput}
                      onChange={(e) => setLocationInput(e.target.value)}
                      disabled={searchBusy}
                      placeholder="Country, city, region, worldwide, or remote"
                      className="w-full rounded-[10px] px-3.5 py-2 text-sm border transition-colors focus:outline-none focus:border-[var(--color-ember)] disabled:opacity-60"
                      style={{
                        backgroundColor: "var(--color-paper)",
                        borderColor: "var(--color-mist)",
                        color: "var(--color-ink)",
                      }}
                    />
                  </div>

                  <div className="md:col-span-2">
                    <button
                      type="submit"
                      disabled={!canSearch}
                      className="btn-glass-primary w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold rounded-[10px] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      {searchBusy ? (
                        <>
                          <span
                            className="inline-block w-3.5 h-3.5 border-2 border-transparent border-t-current rounded-full animate-spin"
                            aria-hidden="true"
                          />
                          <span>Searching…</span>
                        </>
                      ) : (
                        <>
                          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                            <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.5" />
                            <path d="m10.75 10.75 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                          </svg>
                          <span>Search</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Search mode toggle: Standard Deep Search vs Explicit Freelance (Upwork) */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="inline-flex items-center gap-1 rounded-[10px] p-0.5 border" style={{ backgroundColor: "var(--color-fog)", borderColor: "var(--color-mist)" }}>
                    <button
                      type="button"
                      onClick={() => setSearchMode("standard")}
                      disabled={searchBusy}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded-[8px] transition-colors cursor-pointer"
                      style={{
                        backgroundColor: searchMode === "standard" ? "var(--color-paper)" : "transparent",
                        color: searchMode === "standard" ? "var(--color-ink)" : "var(--color-graphite)",
                      }}
                    >
                      Standard Deep Search
                    </button>
                    <button
                      type="button"
                      onClick={() => setSearchMode("freelance")}
                      disabled={searchBusy}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded-[8px] transition-colors cursor-pointer"
                      style={{
                        backgroundColor: searchMode === "freelance" ? "var(--color-paper)" : "transparent",
                        color: searchMode === "freelance" ? "var(--color-ember-deep)" : "var(--color-graphite)",
                      }}
                    >
                      Freelance (Upwork)
                    </button>
                  </div>

                  {searchMode === "standard" && /\bfreelance\b/i.test(roleInput) && (
                    <button
                      type="button"
                      onClick={triggerFreelanceMode}
                      disabled={searchBusy}
                      className="text-[11px] font-semibold px-2.5 py-1 rounded-[8px] border cursor-pointer transition-colors"
                      style={{
                        backgroundColor: "var(--color-ember-50)",
                        borderColor: "var(--color-ember-200)",
                        color: "var(--color-ember-deep)",
                      }}
                    >
                      Switch to Freelance (Upwork) mode →
                    </button>
                  )}
                </div>

                {(searchBusy && searchStatus) || bookmarkError || searchError ? (
                  <div className="space-y-2 pt-1">
                    {searchBusy && searchStatus && (
                      <p className="text-xs font-medium tabular-nums" style={{ color: "var(--color-ember)" }}>
                        {searchStatus}
                      </p>
                    )}
                    {bookmarkError && (
                      <p role="alert" className="text-xs font-medium" style={{ color: "var(--color-danger)" }}>
                        {bookmarkError}
                      </p>
                    )}
                    {searchError && (
                      <div
                        role="alert"
                        className="rounded-[10px] px-3.5 py-2.5 border text-xs font-medium"
                        style={{
                          backgroundColor: "var(--color-danger-50)",
                          borderColor: "var(--color-danger-100)",
                          color: "var(--color-danger)",
                        }}
                      >
                        {searchError}
                      </div>
                    )}
                  </div>
                ) : null}
              </form>
            </section>
          </div>

          <div className="mt-7 sm:mt-8 space-y-6">

          {showResults && sampleNotice && (
            <p role="status" className="text-xs px-1" style={{ color: "var(--color-pewter)" }}>
              {sampleNotice}
            </p>
          )}

          {isProcessing && (
            <TabLoadingSkeleton
              title={
                reassessBusy
                  ? "Reassessing your profile & job matches…"
                  : "Searching & ranking job postings…"
              }
              subtitle={
                searchStatus ||
                `Finding active postings for ${roleInput.trim() || "your target role"} in ${locationInput.trim() || "your chosen location"} and scoring against your ${confirmedSkills.length} reviewed skills.`
              }
              variant="two-col"
            />
          )}

          {!hasSearched && !isProcessing && (
            <>
              <section
                className="rounded-[12px] p-8 sm:p-10 border flex flex-col items-center justify-center text-center gap-3"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                }}
              >
                <div
                  className="h-10 w-10 rounded-[12px] border flex items-center justify-center"
                  style={{
                    backgroundColor: "var(--color-fog)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ember)",
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.4" />
                    <path d="m10.75 10.75 3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                  </svg>
                </div>
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold" style={{ color: "var(--color-ink)" }}>
                    Ready to search matching jobs
                  </h2>
                  <p className="text-xs max-w-[56ch] leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                    Your profile with <strong style={{ color: "var(--color-ink)" }}>{confirmedSkills.length} confirmed skills</strong>{" "}
                    is saved. Fill in a Target Role and Search location above, then click{" "}
                    <strong style={{ color: "var(--color-ink)" }}>Search</strong> to rank job postings and build your market snapshot.
                  </p>
                </div>
              </section>

              <div
                className="rounded-[12px] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 border"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                }}
              >
                <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                  Need to adjust your extracted skills or courses first?
                </p>
                <button
                  type="button"
                  onClick={() => onNavigateStep(2)}
                  className="px-4 py-2.5 text-sm font-medium rounded-[12px] border transition-colors cursor-pointer"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                >
                  Back to Confirmation
                </button>
              </div>
            </>
          )}

          {hasSearched && !isProcessing && computedJobs.length === 0 && (
            <>
              <section
                className="rounded-[12px] p-8 sm:p-10 border space-y-2"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                }}
              >
                <h2 className="text-xl font-semibold" style={{ color: "var(--color-ink)" }}>
                  No matching jobs found
                </h2>
                <p className="text-sm leading-relaxed max-w-[66ch]" style={{ color: "var(--color-graphite)" }}>
                  {emptyResultsMessage ||
                    "The live assessment completed, but no verified job postings were returned for this role and location. Try a broader search location or another target role above."}
                </p>
              </section>

              <div
                className="rounded-[12px] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 border"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                }}
              >
                <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                  Update your search criteria above or return to edit your profile.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigateStep(2)}
                  className="px-4 py-2.5 text-sm font-medium rounded-[12px] border transition-colors cursor-pointer"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                >
                  Back to Confirmation
                </button>
              </div>
            </>
          )}

          {showResults && selectedJob && market && (
            <>

          {reassessSummary && (
            <div
              className="rounded-[12px] px-4 py-3 border space-y-1 text-xs"
              style={{
                backgroundColor: "var(--color-positive-50)",
                borderColor: "var(--color-positive-100)",
                color: "var(--color-positive)",
              }}
            >
              <p className="font-semibold">Reassessment complete</p>
              <p>{reassessSummary.summary}</p>
            </div>
          )}

          <CareerCoachCard
            coaching={coaching}
            jobId={selectedJob.id}
            onOpenRoadmap={onOpenRoadmap}
          />

          {/* Shared evidence gap across multiple postings */}
          {topUnconfirmedCount >= 2 && topUnconfirmedSkill && (
            <div
              className="rounded-[12px] px-4 py-3 border flex flex-wrap items-center justify-between gap-3"
              style={{
                backgroundColor: "var(--color-warning-50)",
                borderColor: "var(--color-warning-100)",
              }}
            >
              <p className="text-xs leading-relaxed" style={{ color: "var(--color-warning)" }}>
                <strong>{topUnconfirmedSkill} is still unconfirmed in {topUnconfirmedCount} postings.</strong>{" "}
                Confirming it or linking a project raises every match at once.
              </p>
              <button
                type="button"
                onClick={() => onConfirmSkill?.(topUnconfirmedSkill)}
                className="text-xs font-semibold px-3 py-1.5 rounded-[12px] cursor-pointer transition-opacity hover:opacity-90"
                style={{ backgroundColor: "var(--color-warning)", color: "var(--color-on-action)" }}
              >
                Confirm {topUnconfirmedSkill}
              </button>
            </div>
          )}

          {/* Generated Tags & Attribute Filter Bar */}
          {(generatedTagStats.length > 0 ||
            availableEngines.length > 1 ||
            availableWorkModes.length > 0 ||
            availableJobTypes.length > 0 ||
            strongMatchCount > 0 ||
            salaryCount > 0 ||
            recentCount > 0 ||
            highRatedCount > 0) && (() => {
            const needle = tagSearchInput.trim().toLowerCase();
            const filteredSkillTags = needle
              ? generatedTagStats.filter((t) => t.label.toLowerCase().includes(needle))
              : generatedTagStats;
            const visibleSkillTags =
              needle || showAllTags ? filteredSkillTags : filteredSkillTags.slice(0, 10);
            const hiddenSkillTagCount = Math.max(
              0,
              filteredSkillTags.length - visibleSkillTags.length,
            );

            return (
              <section
                aria-label="Filter postings by tags"
                className="rounded-[12px] p-3.5 sm:p-4 border space-y-2.5"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                      Filter by tags
                    </span>
                    {generatedTagStats.length > 0 && (
                      <span className="text-[11px] tabular-nums" style={{ color: "var(--color-pewter)" }}>
                        {generatedTagStats.length} skill tags
                      </span>
                    )}
                    {hasActiveTagFilters && (
                      <button
                        type="button"
                        onClick={clearAllTagFilters}
                        className="text-[11px] font-semibold underline underline-offset-2 cursor-pointer"
                        style={{ color: "var(--color-ember-deep)" }}
                      >
                        Clear all ({selectedTags.length + activeAttrCount})
                      </button>
                    )}
                  </div>

                  {generatedTagStats.length > 6 && (
                    <input
                      type="search"
                      value={tagSearchInput}
                      onChange={(e) => setTagSearchInput(e.target.value)}
                      placeholder="Find skill tag (e.g. Python, SQL)…"
                      aria-label="Find skill tag"
                      className="w-full sm:w-56 rounded-[8px] px-2.5 py-1 text-xs border transition-colors focus:outline-none focus:border-[var(--color-ember)]"
                      style={{
                        backgroundColor: "var(--color-fog)",
                        borderColor: "var(--color-mist)",
                        color: "var(--color-ink)",
                      }}
                    />
                  )}
                </div>

                {/* Attribute tags: Source, Work Mode, Job Type, Highlights */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {availableEngines.length > 1 &&
                    availableEngines.map((eng) => {
                      const active = selectedEngine === eng.label;
                      return (
                        <button
                          key={`eng-chip-${eng.label}`}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            captureCardPositions();
                            setSelectedEngine((prev) => (prev === eng.label ? null : eng.label));
                          }}
                          className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors"
                          style={{
                            backgroundColor: active ? "var(--color-carbon)" : "var(--color-fog)",
                            borderColor: active ? "var(--color-carbon)" : "var(--color-mist)",
                            color: active ? "var(--color-on-action)" : "var(--color-ink)",
                          }}
                        >
                          <span>{eng.label}</span>
                          <span className="tabular-nums opacity-75">· {eng.count}</span>
                        </button>
                      );
                    })}

                  {availableWorkModes.map((wm) => {
                    const active = selectedWorkMode === wm.label;
                    return (
                      <button
                        key={`wm-chip-${wm.label}`}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          captureCardPositions();
                          setSelectedWorkMode((prev) => (prev === wm.label ? null : wm.label));
                        }}
                        className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors"
                        style={{
                          backgroundColor: active ? "var(--color-carbon)" : "var(--color-fog)",
                          borderColor: active ? "var(--color-carbon)" : "var(--color-mist)",
                          color: active ? "var(--color-on-action)" : "var(--color-ink)",
                        }}
                      >
                        <span>{wm.label}</span>
                        <span className="tabular-nums opacity-75">· {wm.count}</span>
                      </button>
                    );
                  })}

                  {availableJobTypes.map((jt) => {
                    const active = selectedJobType === jt.label;
                    return (
                      <button
                        key={`jt-chip-${jt.label}`}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          captureCardPositions();
                          setSelectedJobType((prev) => (prev === jt.label ? null : jt.label));
                        }}
                        className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors"
                        style={{
                          backgroundColor: active ? "var(--color-carbon)" : "var(--color-fog)",
                          borderColor: active ? "var(--color-carbon)" : "var(--color-mist)",
                          color: active ? "var(--color-on-action)" : "var(--color-ink)",
                        }}
                      >
                        <span>{jt.label}</span>
                        <span className="tabular-nums opacity-75">· {jt.count}</span>
                      </button>
                    );
                  })}

                  {strongMatchCount > 0 && (
                    <button
                      type="button"
                      aria-pressed={strongMatchOnly}
                      onClick={() => {
                        captureCardPositions();
                        setStrongMatchOnly((prev) => !prev);
                      }}
                      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors"
                      style={{
                        backgroundColor: strongMatchOnly ? "var(--color-carbon)" : "var(--color-fog)",
                        borderColor: strongMatchOnly ? "var(--color-carbon)" : "var(--color-mist)",
                        color: strongMatchOnly ? "var(--color-on-action)" : "var(--color-ink)",
                      }}
                    >
                      <span>Strong match (75%+)</span>
                      <span className="tabular-nums opacity-75">· {strongMatchCount}</span>
                    </button>
                  )}

                  {salaryCount > 0 && (
                    <button
                      type="button"
                      aria-pressed={salaryOnly}
                      onClick={() => {
                        captureCardPositions();
                        setSalaryOnly((prev) => !prev);
                      }}
                      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors"
                      style={{
                        backgroundColor: salaryOnly ? "var(--color-carbon)" : "var(--color-fog)",
                        borderColor: salaryOnly ? "var(--color-carbon)" : "var(--color-mist)",
                        color: salaryOnly ? "var(--color-on-action)" : "var(--color-ink)",
                      }}
                    >
                      <span>Salary listed</span>
                      <span className="tabular-nums opacity-75">· {salaryCount}</span>
                    </button>
                  )}

                  {recentCount > 0 && (
                    <button
                      type="button"
                      aria-pressed={recentOnly}
                      onClick={() => {
                        captureCardPositions();
                        setRecentOnly((prev) => !prev);
                      }}
                      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors"
                      style={{
                        backgroundColor: recentOnly ? "var(--color-carbon)" : "var(--color-fog)",
                        borderColor: recentOnly ? "var(--color-carbon)" : "var(--color-mist)",
                        color: recentOnly ? "var(--color-on-action)" : "var(--color-ink)",
                      }}
                    >
                      <span>Posted ≤ 7d</span>
                      <span className="tabular-nums opacity-75">· {recentCount}</span>
                    </button>
                  )}

                  {highRatedCount > 0 && (
                    <button
                      type="button"
                      aria-pressed={highRatedOnly}
                      onClick={() => {
                        captureCardPositions();
                        setHighRatedOnly((prev) => !prev);
                      }}
                      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors"
                      style={{
                        backgroundColor: highRatedOnly ? "var(--color-carbon)" : "var(--color-fog)",
                        borderColor: highRatedOnly ? "var(--color-carbon)" : "var(--color-mist)",
                        color: highRatedOnly ? "var(--color-on-action)" : "var(--color-ink)",
                      }}
                    >
                      <span>★ 4.0+</span>
                      <span className="tabular-nums opacity-75">· {highRatedCount}</span>
                    </button>
                  )}
                </div>

                {/* Skill tags row (top 10 by frequency + searchable / expandable) */}
                {generatedTagStats.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t" style={{ borderColor: "var(--color-fog)" }}>
                    {visibleSkillTags.map((tag) => {
                      const active = selectedTagKeys.has(tag.label.toLowerCase());
                      return (
                        <button
                          key={`skill-chip-${tag.label}`}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleSkillFilter(tag.label)}
                          className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors"
                          style={{
                            backgroundColor: active ? "var(--color-ember-50)" : "var(--color-paper)",
                            borderColor: active ? "var(--color-ember)" : "var(--color-mist)",
                            color: active ? "var(--color-ember-deep)" : "var(--color-graphite)",
                          }}
                        >
                          <span>{tag.label}</span>
                          <span className="tabular-nums opacity-75">· {tag.count}</span>
                        </button>
                      );
                    })}

                    {!needle && filteredSkillTags.length > 10 && (
                      <button
                        type="button"
                        onClick={() => setShowAllTags((prev) => !prev)}
                        className="text-[11px] font-semibold px-2 py-1 cursor-pointer hover:underline underline-offset-2"
                        style={{ color: "var(--color-ember)" }}
                      >
                        {showAllTags ? "Show fewer skills" : `+${hiddenSkillTagCount} more skills`}
                      </button>
                    )}

                    {needle && filteredSkillTags.length === 0 && (
                      <span className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                        No skill tags match &ldquo;{tagSearchInput.trim()}&rdquo;.
                      </span>
                    )}
                  </div>
                )}
              </section>
            );
          })()}

          {/* 2-Column Workbench */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left 7 cols: Ranked Job Postings */}
            <section className="lg:col-span-7 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium tabular-nums" style={{ color: "var(--color-graphite)" }}>
                    {visibleJobs.length} {visibleJobs.length === 1 ? "posting" : "postings"} · Best match first
                  </span>
                  {selectedEngine && (
                    <button
                      type="button"
                      onClick={() => {
                        captureCardPositions();
                        setSelectedEngine(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium cursor-pointer transition-colors"
                      style={{
                        backgroundColor: "var(--color-ember-50)",
                        borderColor: "var(--color-ember-200)",
                        color: "var(--color-ember-deep)",
                      }}
                    >
                      <span>{selectedEngine}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  )}
                  {selectedWorkMode && (
                    <button
                      type="button"
                      onClick={() => {
                        captureCardPositions();
                        setSelectedWorkMode(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium cursor-pointer transition-colors"
                      style={{
                        backgroundColor: "var(--color-ember-50)",
                        borderColor: "var(--color-ember-200)",
                        color: "var(--color-ember-deep)",
                      }}
                    >
                      <span>{selectedWorkMode}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  )}
                  {selectedJobType && (
                    <button
                      type="button"
                      onClick={() => {
                        captureCardPositions();
                        setSelectedJobType(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium cursor-pointer transition-colors"
                      style={{
                        backgroundColor: "var(--color-ember-50)",
                        borderColor: "var(--color-ember-200)",
                        color: "var(--color-ember-deep)",
                      }}
                    >
                      <span>{selectedJobType}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  )}
                  {selectedTags.map((tag) => (
                    <button
                      key={`active-tag-${tag}`}
                      type="button"
                      onClick={() => toggleSkillFilter(tag)}
                      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium cursor-pointer transition-colors"
                      style={{
                        backgroundColor: "var(--color-ember-50)",
                        borderColor: "var(--color-ember-200)",
                        color: "var(--color-ember-deep)",
                      }}
                    >
                      <span>{tag}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  ))}
                  {(savedIds.length > 0 || showSavedOnly) && (
                    <button
                      type="button"
                      aria-pressed={showSavedOnly}
                      onClick={() => setShowSavedOnly((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium cursor-pointer transition-colors"
                      style={{
                        backgroundColor: showSavedOnly ? "var(--color-ember)" : "var(--color-paper)",
                        borderColor: showSavedOnly ? "var(--color-ember)" : "var(--color-mist)",
                        color: showSavedOnly ? "#FFFFFF" : "var(--color-ink)",
                      }}
                    >
                      <span>{showSavedOnly ? "Showing saved" : "Saved"}</span>
                      <span className="tabular-nums opacity-80">({computedJobs.filter(job => savedIds.includes(job.id)).length})</span>
                    </button>
                  )}
                  {hiddenIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setHiddenIds([])}
                      className="text-xs underline underline-offset-2 cursor-pointer"
                      style={{ color: "var(--color-pewter)" }}
                    >
                      Restore hidden ({hiddenIds.length})
                    </button>
                  )}
                </div>
                <span className="hidden md:inline text-[11px]" style={{ color: "var(--color-pewter)" }}>
                  ↑↓ navigate · Enter details
                </span>
              </div>

              {visibleJobs.length === 0 ? (
                <div
                  className="rounded-[12px] p-8 text-center border space-y-3"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                  }}
                >
                  <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                    {hasActiveTagFilters
                      ? "No postings match all selected tags."
                      : "No verified active postings match this filter."}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    {hasActiveTagFilters && (
                      <button
                        type="button"
                        onClick={clearAllTagFilters}
                        className="text-xs font-semibold underline underline-offset-2 cursor-pointer"
                        style={{ color: "var(--color-ember)" }}
                      >
                        Clear tag filters
                      </button>
                    )}
                    {onlyVerified && unverifiableCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setOnlyVerified(false)}
                        className="text-xs font-semibold underline underline-offset-2 cursor-pointer"
                        style={{ color: "var(--color-ember)" }}
                      >
                        Show all postings including unverifiable
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {visibleJobs.map((job, idx) => {
                    const isSelected = job.id === selectedJob.id;
                    const isUnverifiable = job.validationStatus !== "Verified active";
                    const validationLabel = job.validationStatus === "Static sample" ? "Static sample" : job.validationStatus.startsWith("Expired")
                      ? "Expired"
                      : job.validationStatus.startsWith("Inaccessible")
                        ? "Inaccessible"
                        : "Unverifiable";
                    const validationTitle = job.validationStatus === "Static sample" ? "Illustrative example, not a verified vacancy." : job.validationStatus.startsWith("Expired")
                      ? "The opened posting has expired or is closed."
                      : job.validationStatus.startsWith("Inaccessible")
                        ? "The original posting could not be opened under the source's terms."
                        : "The original posting could not be verified; it is excluded from demand.";
                    const domain = hostnameOf(job.originalUrl);
                    const engineBadge = formatEngineLabel(job.sourceEngine);

                    const reqPills: Array<{
                      key: string;
                      tone: "positive" | "warning" | "danger" | "neutral";
                      label: string;
                      title?: string;
                    }> = [
                      ...job.matchedSkills.map((s) => ({
                        key: `m-${s}`,
                        tone: "positive" as const,
                        label: s,
                        title: `Matched: ${s}`,
                      })),
                      ...job.unconfirmedSkills.map((s) => ({
                        key: `u-${s}`,
                        tone: "warning" as const,
                        label: s,
                        title: `Needs proof: ${s} (listed on your CV without a confirmed skill or project link)`,
                      })),
                      ...job.missingSkills.map((s) => ({
                        key: `x-${s}`,
                        tone: "danger" as const,
                        label: s,
                        title: `Missing: ${s}`,
                      })),
                    ];
                    const orderedPills =
                      reqPills.length > 0
                        ? reqPills
                        : (job.platformTags ?? []).map((tag) => ({
                            key: `hint-${tag}`,
                            tone: "neutral" as const,
                            label: tag,
                            title: `Platform skill: ${tag}`,
                          }));
                    const isExpanded = Boolean(expandedSkillIds[job.id]);
                    const visiblePills = isExpanded ? orderedPills : orderedPills.slice(0, 3);
                    const hiddenSkillCount = Math.max(0, orderedPills.length - 3);
                    const scoreColor =
                      job.matchScore >= 70
                        ? "var(--color-positive)"
                        : job.matchScore >= 40
                          ? "var(--color-ink)"
                          : "var(--color-graphite)";

                    return (
                      <article
                        key={job.id}
                        ref={(el) => {
                          if (el) cardRefs.current.set(job.id, el);
                          else cardRefs.current.delete(job.id);
                        }}
                        className="rounded-[12px] p-4 sm:p-5 border transition-colors duration-150"
                        style={{
                          backgroundColor: isSelected ? "var(--color-ember-50)" : "var(--color-paper)",
                          borderColor: isSelected ? "var(--color-ember)" : "var(--color-mist)",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => openDrawerWithTransition(job.id)}
                          className="w-full text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 rounded-[6px]"
                          style={{ outlineColor: "var(--color-ember)" }}
                        >
                          <div className="flex items-start justify-between gap-4">
                            <div className="flex items-start gap-3.5 min-w-0 flex-1">
                              <CompanyLogo
                                company={job.company}
                                logoUrl={job.companyLogoUrl}
                                accentBg={job.companyProfile?.accentBg}
                                accentText={job.companyProfile?.accentText}
                              />

                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-baseline gap-2">
                                  <span
                                    className="text-xs font-medium tabular-nums shrink-0"
                                    style={{ color: "var(--color-pewter)" }}
                                  >
                                    #{idx + 1}
                                  </span>
                                  <h2
                                    className="text-base sm:text-[17px] font-semibold leading-snug"
                                    style={{ color: "var(--color-ink)", letterSpacing: "-0.01em" }}
                                  >
                                    {job.title}
                                  </h2>
                                  {job.matchScore >= 75 && (
                                    <StatusBadge tone="positive">Strong match</StatusBadge>
                                  )}
                                  {job.postedAgo && job.postedAgo.includes("h") && (
                                    <StatusBadge tone="brand">Early applicant</StatusBadge>
                                  )}
                                  {reassessSummary?.newPostings.some(
                                    (np) => np.id === job.id || (np.url && np.url === job.originalUrl),
                                  ) && (
                                    <StatusBadge tone="brand">New</StatusBadge>
                                  )}
                                  {isUnverifiable ? (
                                    <StatusBadge
                                      tone="danger"
                                      title={validationTitle}
                                    >
                                      {validationLabel}
                                    </StatusBadge>
                                  ) : job.fromSavedRun ? (
                                    <StatusBadge
                                      tone="warning"
                                      title={
                                        market.byFixture
                                          ? "Static sample fixture (offline demo), not a current or live-verified listing."
                                          : "From a saved search run, not rechecked during this session."
                                      }
                                    >
                                      {market.byFixture ? "Static sample" : "Saved run"}
                                    </StatusBadge>
                                  ) : null}
                                  {engineBadge && (
                                    <StatusBadge tone="neutral" title={`Source engine: ${engineBadge}`}>
                                      {engineBadge}
                                    </StatusBadge>
                                  )}
                                  {job.isOlder && (
                                    <StatusBadge tone="neutral" title="Posted more than 30 days ago or date unverified">
                                      Older (&gt;30d)
                                    </StatusBadge>
                                  )}
                                </div>

                                <p className="text-xs font-medium tabular-nums" style={{ color: "var(--color-ink)" }}>
                                  {job.company}{" "}
                                  {typeof job.companyRating === "number" && (
                                    <span style={{ color: "var(--color-ember-deep)" }}>
                                      ★ {job.companyRating.toFixed(1)}{" "}
                                    </span>
                                  )}
                                  <span className="font-normal" style={{ color: "var(--color-graphite)" }}>
                                    · {job.location || "Location not listed"}
                                    {job.workMode ? ` (${job.workMode})` : ""}
                                    {job.employmentType ? ` · ${job.employmentType}` : ""}
                                  </span>
                                </p>
                                {job.salaryRange && (
                                  <p className="text-xs font-semibold tabular-nums" style={{ color: "var(--color-positive)" }}>
                                    {job.salaryRange}
                                  </p>
                                )}
                              </div>
                            </div>

                            <AnimatedScore
                              value={job.matchScore}
                              color={scoreColor}
                              subtitle="profile match"
                              title="Profile-to-requirement match, not hiring probability."
                            />
                          </div>
                        </button>

                        {/* Compact Requirement Breakdown & Card Footer */}
                        <div
                          className="mt-3 pt-2.5 border-t space-y-2.5"
                          style={{ borderColor: "var(--color-fog)" }}
                        >
                          {orderedPills.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              {visiblePills.map((pill) => {
                                const isActivePill = selectedTagKeys.has(pill.label.trim().toLowerCase());
                                return (
                                  <button
                                    key={pill.key}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleSkillFilter(pill.label);
                                    }}
                                    title={`${pill.title ?? pill.label} · click to ${isActivePill ? "remove filter" : "filter by tag"}`}
                                    className={`cursor-pointer rounded-[8px] transition-opacity hover:opacity-85 ${isActivePill ? "ring-1 ring-[var(--color-ember)]" : ""}`}
                                  >
                                    <StatusBadge tone={pill.tone}>
                                      <span className="inline-block max-w-[210px] truncate align-bottom">{pill.label}</span>
                                    </StatusBadge>
                                  </button>
                                );
                              })}
                              {hiddenSkillCount > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedSkillIds((prev) => ({ ...prev, [job.id]: !isExpanded }));
                                  }}
                                  className="text-[11px] font-medium px-2 py-0.5 rounded-[8px] border cursor-pointer transition-colors"
                                  style={{
                                    backgroundColor: "var(--color-fog)",
                                    borderColor: "var(--color-mist)",
                                    color: "var(--color-graphite)",
                                  }}
                                >
                                  {isExpanded ? "Show less" : `+${hiddenSkillCount} more`}
                                </button>
                              )}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              {job.originalUrl ? <a
                                href={safeHttpUrl(job.originalUrl)}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-medium hover:underline underline-offset-2"
                                style={{ color: "var(--color-graphite)" }}
                              >
                                <span>{domain}</span>
                                <span aria-hidden="true">↗</span>
                              </a> : <span style={{ color: "var(--color-pewter)" }}>{job.postedAgo ?? job.dateFound} · Sample posting</span>}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={bookmarkBusy} onClick={() => void toggleSaveJob(job.id)}
                                aria-pressed={savedIds.includes(job.id)}
                                aria-label={savedIds.includes(job.id) ? `Remove ${job.title} from saved jobs` : `Save ${job.title}`}
                                title={savedIds.includes(job.id) ? "Saved" : "Save job"}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-[10px] border cursor-pointer transition-colors"
                                style={{
                                  backgroundColor: savedIds.includes(job.id) ? "var(--color-ember-50)" : "var(--color-paper)",
                                  borderColor: savedIds.includes(job.id) ? "var(--color-ember-200)" : "var(--color-mist)",
                                  color: savedIds.includes(job.id) ? "var(--color-ember)" : "var(--color-graphite)",
                                }}
                              >
                                <svg width="14" height="14" viewBox="0 0 16 16" fill={savedIds.includes(job.id) ? "currentColor" : "none"} aria-hidden="true">
                                  <path
                                    d="M4 2.5h8a1 1 0 0 1 1 1v10l-5-3-5 3v-10a1 1 0 0 1 1-1Z"
                                    stroke="currentColor"
                                    strokeWidth="1.4"
                                    strokeLinejoin="round"
                                  />
                                </svg>
                              </button>
                              <button
                                type="button"
                                onClick={() => hideJob(job.id)}
                                aria-label={`Hide ${job.title}`}
                                title="Hide job"
                                className="inline-flex items-center justify-center w-8 h-8 rounded-[10px] border cursor-pointer transition-colors"
                                style={{
                                  backgroundColor: "var(--color-paper)",
                                  borderColor: "var(--color-mist)",
                                  color: "var(--color-pewter)",
                                }}
                              >
                                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                  <path
                                    d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5"
                                    stroke="currentColor"
                                    strokeWidth="1.5"
                                    strokeLinecap="round"
                                  />
                                </svg>
                              </button>
                              {isSelected && onAnalyzeGaps && (
                                <button
                                  type="button"
                                  onClick={() => onAnalyzeGaps(job)}
                                  className="btn-glass-primary inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-[10px] cursor-pointer ml-1"
                                >
                                  <span>Analyze gaps</span>
                                  <span aria-hidden="true">→</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Right 5 cols: Market Snapshot + Collapsible Evidence Validator */}
            <aside className="lg:col-span-5 lg:sticky lg:top-20">
              <div
                className="rounded-[14px] border overflow-hidden divide-y flex flex-col lg:max-h-[calc(100vh-6rem)]"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                }}
              >
                {/* Market Snapshot */}
                <div className="p-4 sm:p-5 space-y-4 min-h-0 flex flex-col" style={{ borderColor: "var(--color-mist)" }}>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--color-ember)" }}>
                          Market snapshot
                        </p>
                        <span
                          className="text-[11px] font-semibold px-2 py-0.5 rounded-[6px] tabular-nums cursor-help shrink-0"
                          title={`Below ${LOW_SAMPLE_THRESHOLD} full-evidence listings is treated as low confidence. Total analyzed sample: ${market.analyzedListings ?? market.totalListings} unique postings.`}
                          style={{ backgroundColor: "var(--color-fog)", color: "var(--color-graphite)" }}
                        >
                          N = {market.analyzedListings ?? market.totalListings} unique (sample)
                        </span>
                      </div>
                      <h2 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>
                        {market.roleLabel}
                      </h2>
                      <p className="text-xs tabular-nums" style={{ color: "var(--color-graphite)" }}>
                        {market.source}
                        {market.scope ? ` · ${market.scope}` : ""}
                        {market.period ? ` · ${market.period}` : ""}
                      </p>
                      {!isLowSample && (
                        <p className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                          Based on the postings found in this search (not a market-wide dataset).
                        </p>
                      )}
                    </div>

                    {market.totalListings === 0 || market.stats.length === 0 ? (
                      <div
                        className="rounded-[10px] px-3.5 py-2.5 text-xs border"
                        style={{
                          backgroundColor: "var(--color-fog)",
                          borderColor: "var(--color-mist)",
                          color: "var(--color-graphite)",
                        }}
                      >
                        Demand statistics omitted: no valid active postings were fetched in this search.
                      </div>
                    ) : (
                      <>
                        {isLowSample && (
                          <div
                            className="rounded-[10px] px-3 py-2 text-xs font-medium border"
                            style={{
                              backgroundColor: "var(--color-warning-50)",
                              borderColor: "var(--color-warning-100)",
                              color: "var(--color-warning)",
                            }}
                          >
                            Low sample size (N &lt; {LOW_SAMPLE_THRESHOLD}). Treat percentages with caution.
                          </div>
                        )}

                        <div className="max-h-[320px] overflow-y-auto pr-2 space-y-2.5">
                          {market.stats.map((stat) => {
                            const isFiltered =
                              selectedTagKeys.has(stat.skill.trim().toLowerCase());
                            const tone = toneForMarketStatus(stat.status);

                            return (
                              <div
                                key={stat.skill}
                                className="rounded-[8px] px-2 py-1.5 transition-colors space-y-1"
                                style={{
                                  backgroundColor: isFiltered
                                    ? "var(--color-ember-50)"
                                    : "transparent",
                                }}
                              >
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <button
                                    type="button"
                                    onClick={() => toggleSkillFilter(stat.skill)}
                                    title={isFiltered ? "Clear skill filter" : `Filter jobs requiring ${stat.skill}`}
                                    className="font-medium inline-flex items-center gap-1.5 min-w-0 text-left cursor-pointer hover:underline underline-offset-2"
                                    style={{
                                      color: isFiltered ? "var(--color-ember-deep)" : "var(--color-ink)",
                                    }}
                                  >
                                    <span className="truncate">{stat.skill}</span>
                                    {stat.requirementType === "preferred" && (
                                      <span
                                        className="text-[10px] font-medium px-1.5 py-0.5 rounded-[4px] shrink-0"
                                        style={{ backgroundColor: "var(--color-fog)", color: "var(--color-pewter)" }}
                                      >
                                        preferred
                                      </span>
                                    )}
                                  </button>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="tabular-nums" style={{ color: "var(--color-graphite)" }}>
                                      <strong style={{ color: "var(--color-ink)" }}>{stat.demandPct}%</strong>{" "}
                                      <span style={{ color: "var(--color-pewter)" }}>
                                        ({stat.listingCount}/{market.totalListings})
                                      </span>
                                    </span>
                                  </div>
                                </div>
                                <div
                                  className="h-2 w-full rounded-full overflow-hidden"
                                  style={{ backgroundColor: "var(--color-fog)" }}
                                >
                                  <div
                                    className="h-full rounded-full transition-all duration-300"
                                    style={{
                                      width: `${Math.max(stat.demandPct, 4)}%`,
                                      backgroundColor: TONE_SOLID[tone],
                                    }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pt-2 border-t shrink-0" style={{ borderColor: "var(--color-fog)" }}>
                      <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                      {MARKET_LEGEND.filter((item) => {
                        if (item.label === "Matched") return true;
                        if (item.label === "Needs proof") return market.stats.some((s) => s.status === "prove");
                        if (item.label === "Needs learning") return market.stats.some((s) => s.status === "learn");
                        if (item.label === "Taught later") return market.stats.some((s) => s.status === "scheduled");
                        return market.stats.some((s) => s.status === "unclear");
                      }).map((item) => {
                        const style = TONE_STYLE[item.tone];
                        return (
                          <span
                            key={item.label}
                            className="inline-flex items-center gap-1.5 text-[10px] font-medium"
                            style={{ color: "var(--color-graphite)" }}
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: style.ink }}
                              aria-hidden="true"
                            />
                            {item.label}
                          </span>
                        );
                      })}
                      </div>
                      {market.stats.length > 6 && (
                        <span className="text-[10px] tabular-nums" style={{ color: "var(--color-pewter)" }}>
                          {market.stats.length} skills · scroll
                        </span>
                      )}
                    </div>
                </div>

                {/* Collapsible Evidence Validator Footer */}
                <details className="group" style={{ borderColor: "var(--color-mist)" }}>
                  <summary className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-2 cursor-pointer list-none select-none">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                        Evidence Validator
                      </span>
                      <StatusBadge tone={isLowSample ? "warning" : "positive"}>
                        {jobsOverride ? `Confidence: ${validatorConfidence}` : "Illustrative evidence panel"}
                      </StatusBadge>
                    </div>
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                      className="transition-transform duration-150 group-open:rotate-180 shrink-0"
                      style={{ color: "var(--color-graphite)" }}
                    >
                      <path
                        d="m4 6 4 4 4-4"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </summary>

                  <ul
                    className="px-4 sm:px-5 pb-4 pt-2 border-t space-y-2 text-xs"
                    style={{ borderColor: "var(--color-fog)", color: "var(--color-graphite)" }}
                  >
                    <li>
                      <strong style={{ color: "var(--color-ink)" }}>Sample check:</strong>{" "}
                      N = {market.totalListings} (threshold: {LOW_SAMPLE_THRESHOLD}+).
                    </li>
                    <li>
                      <strong style={{ color: "var(--color-ink)" }}>Source attribution:</strong>{" "}
                      Every posting includes source, retrieval date, and original URL.
                    </li>
                    <li>
                      <strong style={{ color: "var(--color-ink)" }}>Link check:</strong>{" "}
                      {unverifiableCount > 0
                        ? `${unverifiableCount} expired/unverifiable listing hidden by default.`
                        : "All visible posting links passed the live check."}
                    </li>
                    <li>
                      <strong style={{ color: "var(--color-ink)" }}>Retry rule:</strong>{" "}
                      Failed claims get one retry before they are flagged or removed.
                    </li>
                    <li>
                      <strong style={{ color: "var(--color-ink)" }}>Fairness &amp; PNC:</strong>{" "}
                      Skills-only matching (no protected attributes); postings fetched at request time from permitted sources.
                    </li>
                    {market.validatorWarnings && market.validatorWarnings.length > 0 && (
                      <li className="pt-1 border-t" style={{ borderColor: "var(--color-fog)", color: "var(--color-warning)" }}>
                        {market.validatorWarnings[0]}
                      </li>
                    )}
                  </ul>
                </details>
              </div>
            </aside>
          </div>

          {/* Bottom Action Bar */}
          <div
            className="mt-8 rounded-[12px] px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 border"
            style={{
              backgroundColor: "var(--color-paper)",
              borderColor: "var(--color-mist)",
            }}
          >
            <div className="space-y-0.5">
              <p className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                Target: {selectedJob.title} · {selectedJob.company}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigateStep(2)}
                className="px-4 py-2 text-sm font-medium rounded-[10px] border transition-colors cursor-pointer"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                  color: "var(--color-ink)",
                }}
              >
                Back to Confirmation
              </button>

              <button
                type="button"
                onClick={() => onAnalyzeGaps?.(selectedJob)}
                className="btn-glass-primary px-5 py-2 text-sm font-semibold rounded-[10px] cursor-pointer"
              >
                Analyze gaps for this job
              </button>
            </div>
          </div>
            </>
          )}
          </div>
        </div>
      </main>

      <JobDetailDrawer
        job={selectedJob}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        isSaved={Boolean(selectedJob && savedIds.includes(selectedJob.id))}
        bookmarkBusy={bookmarkBusy}
        liveMode={liveMode}
        onToggleSave={(jobId) => void toggleSaveJob(jobId)}
        onAnalyzeGaps={onAnalyzeGaps}
        onOpenRoadmap={onOpenRoadmap}
      />
    </div>
  );
}
