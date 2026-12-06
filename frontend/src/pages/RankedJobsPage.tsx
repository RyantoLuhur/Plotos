import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api } from "../api/client";
import { JobDetailDrawer } from "../components/JobDetailDrawer";
import { WorkspaceStepper } from "../components/WorkspaceStepper";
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
  sampleNotice?: string | null;
  jobsOverride?: JobPostingItem[] | null;
  marketOverride?: MarketSnapshotMeta;
  emptyResultsMessage?: string;
  curriculumOnly?: boolean;
  onAddCv?: () => void;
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
  const [displayValue, setDisplayValue] = useState(value);
  const prevValueRef = useRef(value);

  useEffect(() => {
    const startVal = prevValueRef.current;
    prevValueRef.current = value;
    if (startVal === value || prefersReducedMotion()) {
      setDisplayValue(value);
      return;
    }
    let rafId = 0;
    const duration = 320;
    const startTime = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 4);
      setDisplayValue(Math.round(startVal + (value - startVal) * eased));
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
          className="absolute text-[11px] font-semibold tabular-nums leading-none"
          style={{ color }}
        >
          {displayValue}%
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
  sampleNotice = null,
  jobsOverride,
  marketOverride,
  emptyResultsMessage,
  curriculumOnly = false,
  onAddCv,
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
  const [activeSkillFilter, setActiveSkillFilter] = useState<string | null>(null);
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
      setActiveSkillFilter(null);
      return;
    }
    const key = skillName.trim().toLowerCase();
    setActiveSkillFilter((prev) =>
      prev && prev.trim().toLowerCase() === key ? null : skillName,
    );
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
    void onSearchJobs(roleInput.trim(), locationInput.trim(), searchMode);
  };

  const triggerFreelanceMode = () => {
    setSearchMode("freelance");
    if (canSearch && onSearchJobs) {
      setHasManuallyToggledVerified(false);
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

  const baseVisibleJobs = onlyVerified
    ? computedJobs.filter((j) => j.validationStatus === "Verified active")
    : computedJobs;

  const activeFilterKey = activeSkillFilter ? activeSkillFilter.trim().toLowerCase() : null;
  const visibleJobs = baseVisibleJobs.filter((j) => {
    if (hiddenIds.includes(j.id)) return false;
    if (showSavedOnly && !savedIds.includes(j.id)) return false;
    if (activeFilterKey) {
      const allReqs = [...j.matchedSkills, ...j.unconfirmedSkills, ...j.missingSkills];
      if (!allReqs.some((s) => s.trim().toLowerCase() === activeFilterKey)) return false;
    }
    return true;
  });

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
  const showResults = hasSearched && !searchBusy && computedJobs.length > 0 && Boolean(selectedJob);

  return (
    <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-warm-fog)" }}>
      <WorkspaceStepper
        currentStep={3}
        onNavigateStep={onNavigateStep}
        onBackHome={onBackHome}
        curriculumOnly={curriculumOnly}
      />

      <main className="flex-1 pt-8 pb-12 sm:pt-12 sm:pb-16">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8">
          {/* Top Header + Search Cluster (tight grouping) */}
          <div className="space-y-5">
            {/* Page Header */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--color-ember)" }}>
                  {curriculumOnly
                    ? "Step 03 · Curriculum & Market Insights"
                    : "Step 03 · Ranked Jobs & Market Snapshot"}
                </p>
                <h1
                  className="text-3xl sm:text-4xl font-semibold leading-[1.08]"
                  style={{ color: "var(--color-ink)", letterSpacing: "-0.025em" }}
                >
                  {curriculumOnly ? "Curriculum vs Job Market" : "Ranked Job Postings"}
                </h1>
                <p className="text-sm leading-relaxed max-w-[66ch]" style={{ color: "var(--color-graphite)" }}>
                  {curriculumOnly ? (
                    showResults ? (
                      <>
                        Estimated curriculum coverage from your uploaded course titles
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
                        . Ranked by programme coverage, not personal skill mastery.
                      </>
                    ) : (
                      <>
                        Enter a target role and location to measure how well your uploaded{" "}
                        <strong style={{ color: "var(--color-ink)" }}>university curriculum</strong> covers live job requirements.
                      </>
                    )
                  ) : showResults ? (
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
                <div className="h-0.5 w-full" style={{ backgroundColor: "var(--color-fog)" }}>
                  <div
                    className="h-full w-full animate-pulse"
                    style={{ backgroundColor: "var(--color-ember)" }}
                  />
                </div>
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

          {searchBusy && (
            <section
              aria-live="polite"
              className="rounded-[12px] p-8 sm:p-10 border flex flex-col items-center justify-center text-center gap-3"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-mist)",
              }}
            >
              <span
                className="inline-block w-6 h-6 border-2 border-transparent border-t-current rounded-full animate-spin"
                style={{ color: "var(--color-ember)" }}
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h2 className="text-lg font-semibold" style={{ color: "var(--color-ink)" }}>
                  Searching &amp; ranking job postings…
                </h2>
                <p className="text-xs max-w-[54ch] leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                  {searchStatus ||
                    `Finding active postings for ${roleInput.trim() || "your target role"} in ${locationInput.trim() || "your chosen location"} and scoring against your ${confirmedSkills.length} reviewed skills.`}
                </p>
              </div>
            </section>
          )}

          {!hasSearched && !searchBusy && (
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

          {hasSearched && !searchBusy && computedJobs.length === 0 && (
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

          {/* Shared evidence gap across multiple postings (CV mode only) */}
          {!curriculumOnly && topUnconfirmedCount >= 2 && topUnconfirmedSkill && (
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

          {/* 2-Column Workbench */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left 7 cols: Ranked Job Postings */}
            <section className="lg:col-span-7 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium tabular-nums" style={{ color: "var(--color-graphite)" }}>
                    {visibleJobs.length} {visibleJobs.length === 1 ? "posting" : "postings"} · Best match first
                  </span>
                  {activeSkillFilter && (
                    <button
                      type="button"
                      onClick={() => toggleSkillFilter(null)}
                      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium cursor-pointer transition-colors"
                      style={{
                        backgroundColor: "var(--color-ember-50)",
                        borderColor: "var(--color-ember-200)",
                        color: "var(--color-ember-deep)",
                      }}
                    >
                      <span>Skill: {activeSkillFilter}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  )}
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
                    No verified active postings match this filter.
                  </p>
                  <button
                    type="button"
                    onClick={() => setOnlyVerified(false)}
                    className="text-xs font-semibold underline underline-offset-2 cursor-pointer"
                    style={{ color: "var(--color-ember)" }}
                  >
                    Show all postings including unverifiable
                  </button>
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
                    const isPartialEvidence = job.evidenceLevel === "partial";
                    const engineBadge = formatEngineLabel(job.sourceEngine);

                    const orderedPills: Array<{
                      key: string;
                      tone: "positive" | "warning" | "danger" | "neutral";
                      label: string;
                      title?: string;
                    }> = isPartialEvidence && (job.platformTags?.length ?? 0) > 0
                      ? (job.platformTags ?? []).map((tag) => ({
                          key: `hint-${tag}`,
                          tone: "neutral" as const,
                          label: tag,
                          title: `Platform skill hint (unverified): ${tag}`,
                        }))
                      : [
                          ...job.matchedSkills.map((s) => ({
                            key: `m-${s}`,
                            tone: "positive" as const,
                            label: s,
                            title: curriculumOnly ? `Covered by courses: ${s}` : `Matched: ${s}`,
                          })),
                          ...job.unconfirmedSkills.map((s) => ({
                            key: `u-${s}`,
                            tone: "warning" as const,
                            label: s,
                            title: curriculumOnly
                              ? `Scheduled later: ${s} (appears in a later academic year or unclear from course titles alone)`
                              : `Needs proof: ${s} (listed on your CV without a confirmed skill or project link)`,
                          })),
                          ...job.missingSkills.map((s) => ({
                            key: `x-${s}`,
                            tone: "danger" as const,
                            label: s,
                            title: curriculumOnly ? `Not in curriculum: ${s}` : `Missing: ${s}`,
                          })),
                        ];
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
                                  {job.matchScore >= 75 && !curriculumOnly && (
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
                                  {isPartialEvidence ? (
                                    <StatusBadge
                                      tone="warning"
                                      title="Snippet-only platform listing. Included in market snapshot, excluded from match score."
                                    >
                                      Limited evidence
                                    </StatusBadge>
                                  ) : isUnverifiable ? (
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

                            {isPartialEvidence ? (
                              <div className="shrink-0 text-right">
                                <span className="text-xs font-semibold" style={{ color: "var(--color-warning)" }}>
                                  Market sample
                                </span>
                                <p className="text-[10px]" style={{ color: "var(--color-pewter)" }}>
                                  snippet only
                                </p>
                              </div>
                            ) : (
                              <AnimatedScore
                                value={job.matchScore}
                                color={scoreColor}
                                subtitle={curriculumOnly ? "curriculum coverage" : "profile match"}
                                title={
                                  curriculumOnly
                                    ? "Curriculum-to-requirement coverage based on uploaded course titles, not personal mastery."
                                    : "Profile-to-requirement match, not hiring probability."
                                }
                              />
                            )}
                          </div>
                        </button>

                        {/* Compact Requirement Breakdown & Card Footer */}
                        <div
                          className="mt-3 pt-2.5 border-t space-y-2.5"
                          style={{ borderColor: "var(--color-fog)" }}
                        >
                          {orderedPills.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              {visiblePills.map((pill) => (
                                <StatusBadge key={pill.key} tone={pill.tone} title={pill.title}>
                                  <span className="inline-block max-w-[210px] truncate align-bottom">{pill.label}</span>
                                </StatusBadge>
                              ))}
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
                                href={job.originalUrl}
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
                                  <span>{curriculumOnly ? "Check curriculum" : "Analyze gaps"}</span>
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
                              activeFilterKey === stat.skill.trim().toLowerCase();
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
                {curriculumOnly
                  ? `Curriculum vs Market Insights · ${market.roleLabel || targetRole || "Target Role"}`
                  : `Target: ${selectedJob.title} · ${selectedJob.company}`}
              </p>
              {curriculumOnly && (
                <p className="text-[11px]" style={{ color: "var(--color-graphite)" }}>
                  Select any posting above to run an on-demand LLM curriculum check for that specific role.
                </p>
              )}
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

              {curriculumOnly && (
                <button
                  type="button"
                  onClick={() => (onAddCv ? onAddCv() : onNavigateStep(1))}
                  className="px-4 py-2 text-sm font-medium rounded-[10px] border transition-colors cursor-pointer"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                >
                  Add CV
                </button>
              )}

              <button
                type="button"
                onClick={() => onAnalyzeGaps?.(selectedJob)}
                className="btn-glass-primary px-5 py-2 text-sm font-semibold rounded-[10px] cursor-pointer"
              >
                {curriculumOnly ? "Check curriculum for this job" : "Analyze gaps for this job"}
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
        curriculumOnly={curriculumOnly}
        isSaved={Boolean(selectedJob && savedIds.includes(selectedJob.id))}
        bookmarkBusy={bookmarkBusy}
        onToggleSave={(jobId) => void toggleSaveJob(jobId)}
        onAnalyzeGaps={onAnalyzeGaps}
        onOpenRoadmap={onOpenRoadmap}
        onAddCv={() => (onAddCv ? onAddCv() : onNavigateStep(1))}
      />
    </div>
  );
}
