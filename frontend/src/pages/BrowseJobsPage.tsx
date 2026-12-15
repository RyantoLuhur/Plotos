import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api, IS_DUMMY_MODE } from "../api/client";
import { ExploreHeader } from "../components/ExploreHeader";
import { INITIAL_RANKED_JOBS } from "../types/assessment";
import { safeHttpUrl } from "../utils/url";

export interface RawJobItem {
  id: string;
  title: string;
  company: string;
  location: string;
  source: string;
  sourceEngine?: string | null;
  dateFound?: string;
  postingDate?: string;
  postedAgo?: string | null;
  employmentType?: string | null;
  workMode?: string | null;
  salaryRange?: string | null;
  companyLogoUrl?: string | null;
  companyRating?: number | null;
  platformTags?: string[];
  originalUrl: string;
  applyOptions?: Array<{ title: string; link: string }>;
  description: string;
  jobHighlights?: Array<{ title?: string; items?: string[] }>;
  isOlder?: boolean;
}

interface RawJobSearchResponse {
  query: string;
  location: string;
  searchMode: string;
  provider: string;
  searchedAt: string;
  cached: boolean;
  totalFound: number;
  notice: string;
  warnings: string[];
  jobs: RawJobItem[];
}

interface CareerSearchPanelProps {
  onUploadCv: () => void;
  onSearchStart?: (info: {
    id: string;
    query: string;
    location: string;
    searchMode: "standard" | "freelance";
  }) => void;
  onSearchComplete?: (info: {
    id: string;
    status: "ready" | "failed";
    totalFound?: number;
    error?: string;
  }) => void;
}

const CAREER_SEARCH_STORAGE_KEY = "plotos:careerSearch:v1";

interface StoredCareerSearch {
  roleInput?: string;
  locationInput?: string;
  searchMode?: "standard" | "freelance";
  response?: RawJobSearchResponse | null;
}

function readStoredCareerSearch(): StoredCareerSearch {
  try {
    const raw = JSON.parse(sessionStorage.getItem(CAREER_SEARCH_STORAGE_KEY) ?? "null");
    return raw && typeof raw === "object" ? (raw as StoredCareerSearch) : {};
  } catch {
    return {};
  }
}

interface BrowseJobsPageProps {
  onBackHome: () => void;
  onUploadCv: () => void;
}

const QUICK_ROLES = [
  "AI Engineer",
  "Data Analyst",
  "Software Engineer",
  "Product Designer",
  "Financial Analyst",
];

function companyInitial(company: string): string {
  const ch = company.trim().charAt(0).toUpperCase();
  return ch || "J";
}

function isRemoteJob(job: RawJobItem): boolean {
  const text = `${job.workMode ?? ""} ${job.location ?? ""} ${job.title ?? ""}`.toLowerCase();
  return text.includes("remote");
}

export function CareerSearchPanel({
  onUploadCv,
  onSearchStart,
  onSearchComplete,
}: CareerSearchPanelProps) {
  const embedded = typeof window !== "undefined" && window.self !== window.top;
  const [savedInitial] = useState<StoredCareerSearch>(() => readStoredCareerSearch());
  const [roleInput, setRoleInput] = useState(savedInitial.roleInput ?? "");
  const [locationInput, setLocationInput] = useState(savedInitial.locationInput ?? "Worldwide");
  const [searchMode, setSearchMode] = useState<"standard" | "freelance">(
    savedInitial.searchMode === "freelance" ? "freelance" : "standard",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [response, setResponse] = useState<RawJobSearchResponse | null>(
    savedInitial.response ?? null,
  );
  const [filterText, setFilterText] = useState("");
  const [workFilter, setWorkFilter] = useState<"all" | "remote" | "onsite">("all");
  const [selectedJob, setSelectedJob] = useState<RawJobItem | null>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        CAREER_SEARCH_STORAGE_KEY,
        JSON.stringify({ roleInput, locationInput, searchMode, response }),
      );
    } catch {
      // Best-effort cache for tab switches.
    }
  }, [roleInput, locationInput, searchMode, response]);

  useEffect(() => {
    if (!selectedJob) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedJob(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedJob]);

  const runSearch = async (queryText: string, locText: string, mode: "standard" | "freelance") => {
    const q = queryText.trim();
    if (!q || busy) return;
    const loc = locText.trim() || "Worldwide";
    const searchId = `career-search:${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setBusy(true);
    setError("");
    setSelectedJob(null);
    onSearchStart?.({ id: searchId, query: q, location: loc, searchMode: mode });

    if (IS_DUMMY_MODE) {
      const sampleJobs: RawJobItem[] = INITIAL_RANKED_JOBS.map((j) => ({
        id: j.id,
        title: j.title,
        company: j.company,
        location: j.location || loc,
        source: j.source,
        dateFound: j.dateFound,
        postingDate: j.postingDate,
        postedAgo: j.postedAgo,
        employmentType: j.employmentType,
        workMode: j.workMode,
        salaryRange: j.salaryRange,
        companyLogoUrl: j.companyLogoUrl,
        companyRating: j.companyRating,
        platformTags: j.platformTags,
        originalUrl: j.originalUrl,
        applyOptions: j.applyOptions,
        description: j.description ?? "",
        jobHighlights: j.jobHighlights,
        isOlder: j.isOlder,
      }));
      setResponse({
        query: q,
        location: loc,
        searchMode: mode,
        provider: "Offline Sample Snapshot",
        searchedAt: new Date().toISOString().slice(0, 10),
        cached: true,
        totalFound: sampleJobs.length,
        notice: "Preview mode: showing sample job postings without CV matching.",
        warnings: [],
        jobs: sampleJobs,
      });
      onSearchComplete?.({ id: searchId, status: "ready", totalFound: sampleJobs.length });
      setBusy(false);
      return;
    }

    try {
      const data = await api<RawJobSearchResponse>("/jobs/search-raw", {
        method: "POST",
        body: JSON.stringify({
          query: q,
          location: loc,
          searchMode: mode,
        }),
      });
      setResponse(data);
      onSearchComplete?.({ id: searchId, status: "ready", totalFound: data.totalFound });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not search live jobs right now.";
      setError(message);
      onSearchComplete?.({ id: searchId, status: "failed", error: message });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void runSearch(roleInput, locationInput, searchMode);
  };

  const filteredJobs = useMemo(() => {
    const list = response?.jobs ?? [];
    const q = filterText.trim().toLowerCase();
    return list.filter((job) => {
      if (workFilter === "remote" && !isRemoteJob(job)) return false;
      if (workFilter === "onsite" && isRemoteJob(job)) return false;
      if (!q) return true;
      return `${job.title} ${job.company} ${job.location} ${job.description}`
        .toLowerCase()
        .includes(q);
    });
  }, [response, filterText, workFilter]);

  const canSearch = roleInput.trim().length > 0 && !busy;

  return (
    <>
      <div aria-busy={busy} className="max-w-[1060px] w-full mx-auto px-5 sm:px-8 py-8 sm:py-10 space-y-6">
        {/* Top Heading + Locked Assessment Callout */}
        <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <span
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em]"
              style={{ color: "var(--color-ember)" }}
            >
              Live Market Browse · No CV Required
            </span>
            <h1
              className="text-2xl sm:text-3xl font-semibold tracking-tight"
              style={{ color: "var(--color-ink)" }}
            >
              Browse live job openings
            </h1>
            <p className="text-sm max-w-2xl" style={{ color: "var(--color-graphite)" }}>
              Check what employers are hiring for right now without uploading a CV or curriculum.
              Results are raw market postings with no match scores.
            </p>
          </div>

          <div
            className="rounded-[14px] border px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3 shrink-0"
            style={{
              backgroundColor: "var(--color-ember-50)",
              borderColor: "var(--color-ember-100)",
            }}
          >
            <div className="text-xs space-y-0.5" style={{ color: "var(--color-ink)" }}>
              <p className="font-semibold">Want Skill Gaps &amp; Study Roadmaps?</p>
              <p style={{ color: "var(--color-graphite)" }}>
                Upload your CV &amp; curriculum to unlock match scoring.
              </p>
            </div>
            <button
              type="button"
              onClick={onUploadCv}
              className="shrink-0 rounded-[10px] px-3.5 py-2 text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90"
              style={{ backgroundColor: "var(--color-ember)", color: "var(--color-canvas)" }}
            >
              Upload CV &amp; Curriculum →
            </button>
          </div>
        </section>

        {/* Search Card */}
        <section
          className="rounded-[16px] border p-4 sm:p-5 space-y-3"
          style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
        >
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5 space-y-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor="browse-role-input"
                    className="text-xs font-semibold"
                    style={{ color: "var(--color-ink)" }}
                  >
                    Role or keyword
                  </label>
                  <span className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                    Any field or title
                  </span>
                </div>
                <input
                  id="browse-role-input"
                  type="text"
                  value={roleInput}
                  onChange={(e) => setRoleInput(e.target.value)}
                  disabled={busy}
                  placeholder="e.g. AI Engineer, UX Designer, Financial Analyst"
                  className="w-full rounded-[10px] px-3.5 py-2 text-sm border transition-colors focus:outline-none focus:border-[var(--color-ember)] disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--color-canvas)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                />
              </div>

              <div className="md:col-span-5 space-y-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor="browse-location-input"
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
                  id="browse-location-input"
                  type="text"
                  value={locationInput}
                  onChange={(e) => setLocationInput(e.target.value)}
                  disabled={busy}
                  placeholder="Malaysia, Singapore, Worldwide, or Remote"
                  className="w-full rounded-[10px] px-3.5 py-2 text-sm border transition-colors focus:outline-none focus:border-[var(--color-ember)] disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--color-canvas)",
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
                  {busy ? (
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

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div
                className="inline-flex items-center gap-1 rounded-[10px] p-0.5 border"
                style={{ backgroundColor: "var(--color-fog)", borderColor: "var(--color-mist)" }}
              >
                <button
                  type="button"
                  onClick={() => setSearchMode("standard")}
                  disabled={busy}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-[8px] transition-colors cursor-pointer"
                  style={{
                    backgroundColor: searchMode === "standard" ? "var(--color-paper)" : "transparent",
                    color: searchMode === "standard" ? "var(--color-ink)" : "var(--color-graphite)",
                  }}
                >
                  Standard Jobs
                </button>
                <button
                  type="button"
                  onClick={() => setSearchMode("freelance")}
                  disabled={busy}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-[8px] transition-colors cursor-pointer"
                  style={{
                    backgroundColor: searchMode === "freelance" ? "var(--color-paper)" : "transparent",
                    color: searchMode === "freelance" ? "var(--color-ink)" : "var(--color-graphite)",
                  }}
                >
                  Freelance (Upwork)
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                  Try:
                </span>
                {QUICK_ROLES.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setRoleInput(sample);
                      void runSearch(sample, locationInput, searchMode);
                    }}
                    className="rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer hover:border-[var(--color-ember)]"
                    style={{
                      backgroundColor: "var(--color-canvas)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-ink)",
                    }}
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          </form>
        </section>

        {busy && embedded && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-[12px] border px-4 py-3 text-xs leading-relaxed"
            style={{
              backgroundColor: "var(--color-ember-50)",
              borderColor: "var(--color-ember-100)",
              color: "var(--color-ink)",
            }}
          >
            Searching live job postings… You can close this window and explore the 3D World—we
            will notify you in <strong>Messages</strong> when your results are ready.
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-[12px] border px-4 py-3 text-sm"
            style={{
              backgroundColor: "var(--color-danger-50, #fef2f2)",
              borderColor: "var(--color-danger-100, #fee2e2)",
              color: "var(--color-danger, #b91c1c)",
            }}
          >
            {error}
          </div>
        )}

        {/* Empty / Initial State */}
        {!response && !busy && !error && (
          <section
            className="rounded-[16px] border px-6 py-12 text-center space-y-2"
            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
          >
            <p className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>
              Search any role to see live job postings
            </p>
            <p className="text-sm max-w-md mx-auto" style={{ color: "var(--color-graphite)" }}>
              Enter a job title above or pick one of the suggestions to inspect what companies are
              hiring for right now.
            </p>
          </section>
        )}

        {/* Results */}
        {response && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>
                  {filteredJobs.length} {filteredJobs.length === 1 ? "posting" : "postings"} for{" "}
                  <span>“{response.query}”</span>
                </h2>
                <span
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-medium border"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-graphite)",
                  }}
                >
                  {response.location}
                </span>
                {response.provider && (
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[11px] font-medium border"
                    style={{
                      backgroundColor: "var(--color-paper)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-graphite)",
                    }}
                  >
                    {response.provider}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  placeholder="Filter results…"
                  aria-label="Filter results"
                  className="rounded-[10px] border px-3 py-1.5 text-xs focus:outline-none focus:border-[var(--color-ember)]"
                  style={{
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                />
                <div
                  className="inline-flex items-center rounded-[10px] border p-0.5"
                  style={{ backgroundColor: "var(--color-fog)", borderColor: "var(--color-mist)" }}
                >
                  {(["all", "remote", "onsite"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setWorkFilter(mode)}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-[8px] capitalize cursor-pointer"
                      style={{
                        backgroundColor: workFilter === mode ? "var(--color-paper)" : "transparent",
                        color: workFilter === mode ? "var(--color-ink)" : "var(--color-graphite)",
                      }}
                    >
                      {mode === "onsite" ? "On-site / Hybrid" : mode}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {response.notice && (
              <div
                className="rounded-[12px] border px-4 py-2.5 text-xs"
                style={{
                  backgroundColor: "var(--color-fog)",
                  borderColor: "var(--color-mist)",
                  color: "var(--color-graphite)",
                }}
              >
                {response.notice}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredJobs.map((job) => {
                const applyHref = safeHttpUrl(job.originalUrl || job.applyOptions?.[0]?.link);
                return (
                  <article
                    key={job.id}
                    onClick={() => setSelectedJob(job)}
                    className="rounded-[16px] border p-4 sm:p-5 flex flex-col justify-between gap-3 cursor-pointer transition-colors hover:border-[var(--color-ember)]"
                    style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {job.companyLogoUrl ? (
                            <img
                              src={job.companyLogoUrl}
                              alt=""
                              className="w-9 h-9 rounded-[10px] object-contain border shrink-0 bg-white p-0.5"
                              style={{ borderColor: "var(--color-mist)" }}
                            />
                          ) : (
                            <div
                              className="w-9 h-9 rounded-[10px] flex items-center justify-center text-xs font-bold shrink-0"
                              style={{
                                backgroundColor: "var(--color-ember-50)",
                                color: "var(--color-ember)",
                              }}
                            >
                              {companyInitial(job.company)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-semibold truncate" style={{ color: "var(--color-ink)" }}>
                              {job.company}
                            </p>
                            <p className="text-[11px] truncate" style={{ color: "var(--color-graphite)" }}>
                              {job.location || response.location}
                              {job.postedAgo ? ` · ${job.postedAgo}` : job.postingDate ? ` · ${job.postingDate}` : ""}
                            </p>
                          </div>
                        </div>

                        <span
                          className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold border"
                          style={{
                            backgroundColor: "var(--color-fog)",
                            borderColor: "var(--color-mist)",
                            color: "var(--color-graphite)",
                          }}
                        >
                          {job.source || "Live"}
                        </span>
                      </div>

                      <h3 className="text-base font-semibold leading-snug" style={{ color: "var(--color-ink)" }}>
                        {job.title}
                      </h3>

                      <div className="flex flex-wrap gap-1.5">
                        {job.employmentType && (
                          <span
                            className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                            style={{ backgroundColor: "var(--color-fog)", color: "var(--color-graphite)" }}
                          >
                            {job.employmentType}
                          </span>
                        )}
                        {job.workMode && (
                          <span
                            className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                            style={{ backgroundColor: "var(--color-fog)", color: "var(--color-graphite)" }}
                          >
                            {job.workMode}
                          </span>
                        )}
                        {job.salaryRange && (
                          <span
                            className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                            style={{ backgroundColor: "var(--color-positive-50, #ecfdf5)", color: "var(--color-positive, #047857)" }}
                          >
                            {job.salaryRange}
                          </span>
                        )}
                      </div>

                      {job.description && (
                        <p className="text-xs leading-relaxed line-clamp-3" style={{ color: "var(--color-graphite)" }}>
                          {job.description}
                        </p>
                      )}
                    </div>

                    <div
                      className="pt-2.5 border-t flex items-center justify-between gap-2 text-xs"
                      style={{ borderColor: "var(--color-mist)" }}
                    >
                      <span className="font-medium" style={{ color: "var(--color-ember)" }}>
                        View details →
                      </span>
                      {applyHref && (
                        <a
                          href={applyHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="font-medium hover:underline"
                          style={{ color: "var(--color-graphite)" }}
                        >
                          Original posting ↗
                        </a>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* Slide-over Raw Job Detail Drawer */}
      {selectedJob && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[2px]"
          onClick={() => setSelectedJob(null)}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={selectedJob.title}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl h-full overflow-y-auto border-l p-5 sm:p-6 flex flex-col gap-5 shadow-2xl"
            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-[0.12em]" style={{ color: "var(--color-ember)" }}>
                  {selectedJob.company} · {selectedJob.source}
                </p>
                <h2 className="text-xl font-semibold leading-snug" style={{ color: "var(--color-ink)" }}>
                  {selectedJob.title}
                </h2>
                <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                  {selectedJob.location || response?.location}
                  {selectedJob.employmentType ? ` · ${selectedJob.employmentType}` : ""}
                  {selectedJob.workMode ? ` · ${selectedJob.workMode}` : ""}
                  {selectedJob.salaryRange ? ` · ${selectedJob.salaryRange}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedJob(null)}
                aria-label="Close job details"
                className="rounded-lg border px-2.5 py-1 text-sm font-medium cursor-pointer"
                style={{ borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
              >
                ×
              </button>
            </div>

            {/* Apply Links */}
            {(safeHttpUrl(selectedJob.originalUrl) || (selectedJob.applyOptions?.length ?? 0) > 0) && (
              <div className="flex flex-wrap gap-2">
                {safeHttpUrl(selectedJob.originalUrl) && (
                  <a
                    href={safeHttpUrl(selectedJob.originalUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-glass-primary inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold"
                  >
                    Open Original Posting ↗
                  </a>
                )}
                {selectedJob.applyOptions?.slice(0, 3).map((opt) => {
                  const href = safeHttpUrl(opt.link);
                  if (!href) return null;
                  return (
                    <a
                      key={`${opt.title}-${href}`}
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-[10px] border px-3 py-2 text-xs font-medium"
                      style={{
                        backgroundColor: "var(--color-canvas)",
                        borderColor: "var(--color-mist)",
                        color: "var(--color-ink)",
                      }}
                    >
                      {opt.title} ↗
                    </a>
                  );
                })}
              </div>
            )}

            {/* Locked Skill Gaps & Roadmap Banner */}
            <div
              className="rounded-[14px] border p-4 space-y-2.5"
              style={{
                backgroundColor: "var(--color-ember-50)",
                borderColor: "var(--color-ember-100)",
              }}
            >
              <div className="space-y-1">
                <p className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                  Skill Gaps &amp; Study Roadmap are locked in Browse mode
                </p>
                <p className="text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                  To calculate your match score, inspect missing skills against your courses, and
                  generate a study roadmap for this role, upload your CV and curriculum first.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedJob(null);
                  onUploadCv();
                }}
                className="rounded-[10px] px-3.5 py-2 text-xs font-semibold cursor-pointer"
                style={{ backgroundColor: "var(--color-ember)", color: "var(--color-canvas)" }}
              >
                Upload CV &amp; Curriculum →
              </button>
            </div>

            {/* Job Highlights */}
            {selectedJob.jobHighlights && selectedJob.jobHighlights.length > 0 && (
              <div className="space-y-3">
                {selectedJob.jobHighlights.map((hl, idx) => (
                  <div key={`${hl.title ?? "hl"}-${idx}`} className="space-y-1.5">
                    {hl.title && (
                      <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink)" }}>
                        {hl.title}
                      </h3>
                    )}
                    {Array.isArray(hl.items) && hl.items.length > 0 && (
                      <ul className="list-disc pl-5 space-y-1 text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                        {hl.items.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Full Description */}
            {selectedJob.description && (
              <div className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink)" }}>
                  Job Description
                </h3>
                <p className="text-xs leading-relaxed whitespace-pre-line" style={{ color: "var(--color-graphite)" }}>
                  {selectedJob.description}
                </p>
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
}

export function BrowseJobsPage({ onBackHome, onUploadCv }: BrowseJobsPageProps) {
  return (
    <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-fog)" }}>
      <ExploreHeader onBackHome={onBackHome} />
      <main className="flex-1">
        <CareerSearchPanel onUploadCv={onUploadCv} />
      </main>
    </div>
  );
}
