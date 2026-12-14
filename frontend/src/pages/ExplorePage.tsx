import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api, streamSse } from "../api/client";
import { CareerSearchPanel } from "./BrowseJobsPage";
import { ExploreD6Section } from "../components/ExploreD6Section";
import { ExploreHeader } from "../components/ExploreHeader";
import { TabLoadingSkeleton } from "../components/TabLoadingSkeleton";
import { safeHttpUrl } from "../utils/url";
import type {
  ExploreInputPayload,
  ExploreProfileResponse,
  ExploreClarificationResponse,
  ExploreRunStart,
  DimensionResult,
  Fact,
  PayBand,
} from "../types/assessment";

interface ExplorePageProps {
  onBackHome: () => void;
  onUploadCv?: () => void;
  initialTab?: "explore" | "search";
  onCareerSearchStart?: (info: {
    id: string;
    query: string;
    location: string;
    searchMode: "standard" | "freelance";
  }) => void;
  onCareerSearchComplete?: (info: {
    id: string;
    status: "ready" | "failed";
    totalFound?: number;
    error?: string;
  }) => void;
  onViewProfile?: (profile: ExploreProfileResponse) => void;
  onFindPostings?: (profile: ExploreProfileResponse) => void;
  onCompareProfile?: (profile: ExploreProfileResponse) => void;
  resumeExplore?: {
    exploreId: string;
    token?: string;
    query?: string;
    location?: string;
  } | null;
  onExploreStart?: (info: {
    exploreId: string;
    runToken?: string;
    query: string;
    location: string;
  }) => void;
  onExploreReset?: () => void;
  onBusyChange?: (busy: boolean) => void;
}

type PageState = "input" | "clarify" | "progress" | "result" | "error";

interface DimensionProgress {
  id: string;
  status: "waiting" | "searching" | "extracting" | "validating" | "done" | "not_found" | "error";
  message?: string;
}

const CITE_RE = /\[ *([Ff]|[Dd])?\s*(\d+) *\]/g;

const DIMENSION_CONFIG: Record<
  string,
  { label: string; icon: React.ReactNode; color: string; bg: string; border: string }
> = {
  D1: {
    label: "Role and specialisations",
    color: "var(--color-ember)",
    bg: "var(--color-ember-50)",
    border: "var(--color-ember-200)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  D2: {
    label: "Entry route",
    color: "var(--color-positive)",
    bg: "var(--color-positive-50)",
    border: "var(--color-positive-100)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 3v4l2 2" />
        <path d="M10 17l-5-5" />
        <path d="M9 9l6 6" />
        <path d="M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9" />
      </svg>
    ),
  },
  D3: {
    label: "Skills in demand",
    color: "var(--color-ember)",
    bg: "var(--color-ember-50)",
    border: "var(--color-ember-200)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M5 5l14 14" />
        <path d="M19 5l-5 10" />
      </svg>
    ),
  },
  D4: {
    label: "Pay and compensation",
    color: "var(--color-positive)",
    bg: "var(--color-positive-50)",
    border: "var(--color-positive-100)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <line x1="12" y1="1" x2="12" y2="23" />
        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      </svg>
    ),
  },
  D5: {
    label: "Market outlook",
    color: "var(--color-positive)",
    bg: "var(--color-positive-50)",
    border: "var(--color-positive-100)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14.5 10 18 14l3.5-4" />
        <path d="M9 20v-6" />
        <path d="M13 20v-9.5" />
        <path d="M5 16h5" />
        <path d="M11 16h5" />
      </svg>
    ),
  },
  D6: {
    label: "Challenges & trade-offs",
    color: "var(--color-warning)",
    bg: "var(--color-warning-50)",
    border: "var(--color-warning-100)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    ),
  },
};

export function ExplorePage({
  onBackHome,
  onUploadCv,
  initialTab = "explore",
  onCareerSearchStart,
  onCareerSearchComplete,
  onViewProfile,
  onFindPostings,
  onCompareProfile,
  resumeExplore,
  onExploreStart,
  onExploreReset,
  onBusyChange,
}: ExplorePageProps) {
  const embedded = typeof window !== "undefined" && window.self !== window.top;
  const [exploreModeTab, setExploreModeTab] = useState<"explore" | "search">(initialTab);
  const [pageState, setPageState] = useState<PageState>("input");
  const [query, setQuery] = useState("");
  const [location, setLocation] = useState("Worldwide");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [clarifyOptions, setClarifyOptions] = useState<Array<{ label: string; specialization: string }>>([]);
  const [selectedSpecialization, setSelectedSpecialization] = useState("");
  const [customSpec, setCustomSpec] = useState("");

  const [dimensionProgress, setDimensionProgress] = useState<Record<string, DimensionProgress>>({
    D1: { id: "D1", status: "waiting" },
    D2: { id: "D2", status: "waiting" },
    D3: { id: "D3", status: "waiting" },
    D4: { id: "D4", status: "waiting" },
    D5: { id: "D5", status: "waiting" },
    D6: { id: "D6", status: "waiting" },
  });

  const [profile, setProfile] = useState<ExploreProfileResponse | null>(null);
  const [activeSource, setActiveSource] = useState<{ dimId: string; factIndex: number } | null>(null);
  const [activeTab, setActiveTab] = useState<string>("D1");
  const [tabDirection, setTabDirection] = useState<"next" | "prev">("next");

  const activeProfile = profile;

  const scope = useMemo(() => {
    if (!activeProfile) return null;
    if (activeProfile.location?.trim()) return activeProfile.location.trim();
    const geos = new Set<string>();
    for (const dim of activeProfile.dimensions) {
      for (const fact of dim.facts) {
        if (fact.geography) geos.add(fact.geography);
      }
    }
    const arr = Array.from(geos);
    if (!arr.length) return null;
    return arr.slice(0, 2).join(", ") + (arr.length > 2 ? ` +${arr.length - 2}` : "");
  }, [activeProfile]);

  const resetToInput = useCallback(() => {
    setError("");
    setActiveSource(null);
    setProfile(null);
    setActiveTab("D1");
    setSelectedSpecialization("");
    setCustomSpec("");
    setClarifyOptions([]);
    setPageState("input");
    onExploreReset?.();
  }, [onExploreReset]);

  const runExploreSearch = useCallback(
    async (specializationOverride?: string) => {
      if (!query.trim() || !location.trim() || busy) return;

      const resolvedSpec = (specializationOverride ?? selectedSpecialization).trim() || undefined;
      setBusy(true);
      setError("");
      setDimensionProgress({
        D1: { id: "D1", status: "waiting" },
        D2: { id: "D2", status: "waiting" },
        D3: { id: "D3", status: "waiting" },
        D4: { id: "D4", status: "waiting" },
        D5: { id: "D5", status: "waiting" },
        D6: { id: "D6", status: "waiting" },
      });
      try {
        const payload: ExploreInputPayload = {
          query: query.trim(),
          location: location.trim(),
          specialization: resolvedSpec,
          mode: "quick",
        };

        const response = await api<ExploreRunStart | ExploreClarificationResponse>("/explore", {
          method: "POST",
          body: JSON.stringify(payload),
        });

        if ("status" in response && response.status === "needs_clarification") {
          setClarifyOptions(response.options);
          setPageState("clarify");
        } else if ("exploreId" in response) {
          setPageState("progress");
          onExploreStart?.({
            exploreId: response.exploreId,
            runToken: response.runToken,
            query: query.trim(),
            location: location.trim(),
          });
          await streamProgress(response.exploreId, response.runToken);
        }
      } catch (reason) {
        setError((reason as Error).message);
        setPageState("error");
      } finally {
        setBusy(false);
      }
    },
    [query, location, selectedSpecialization, busy, onExploreStart]
  );

  const handleSearchSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      setSelectedSpecialization("");
      await runExploreSearch("");
    },
    [runExploreSearch]
  );

  const streamProgress = async (exploreId: string, runToken?: string): Promise<void> => {
    const exploreHeaders = runToken ? { "X-Explore-Token": runToken } : undefined;
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        stopSse();
        if (err) reject(err);
        else resolve();
      };

      const stopSse = streamSse(
        `/explore/${exploreId}/events`,
        (ev) => {
          try {
            const event = JSON.parse(ev.data) as {
              status?: string;
              id?: string;
              factCount?: number;
              message?: string;
            };

            if (event.status === "dimension_started" && event.id) {
              setDimensionProgress((prev) => ({
                ...prev,
                [event.id!]: { id: event.id!, status: "searching", message: event.message },
              }));
            } else if (event.status === "dimension_progress" && event.id) {
              setDimensionProgress((prev) => ({
                ...prev,
                [event.id!]: { id: event.id!, status: "validating", message: event.message },
              }));
            } else if (event.status === "dimension_done" && event.id) {
              setDimensionProgress((prev) => ({
                ...prev,
                [event.id!]: {
                  id: event.id!,
                  status: event.factCount! > 0 ? "done" : "not_found",
                  message: event.message,
                },
              }));
            } else if (event.status === "done") {
              void loadProfile(exploreId, runToken).then(() => finish()).catch(finish);
            } else if (event.status === "error") {
              finish(new Error(event.message || "Explore run failed"));
            }
          } catch {
            // ignore malformed frames
          }
        },
        () => {
          if (!settled) void loadProfile(exploreId, runToken).then(() => finish()).catch(finish);
        },
        () => {
          // reconnecting
        },
        exploreHeaders
      );

      window.setTimeout(() => {
        finish(new Error("Explore is taking longer than expected. Please try again."));
      }, 180000);
    });
  };

  const loadProfile = async (exploreId: string, runToken?: string): Promise<void> => {
    const result = await api<ExploreProfileResponse>(`/explore/${exploreId}`, {
      headers: runToken ? { "X-Explore-Token": runToken } : undefined,
    });
    setProfile(result);
    setActiveTab("D1");
    setPageState("result");
    onViewProfile?.(result);
  };

  // Tell the host a run is in flight so a reload can warn before dropping it.
  useEffect(() => {
    onBusyChange?.(busy || pageState === "progress");
  }, [busy, pageState, onBusyChange]);

  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  // Reopen the last run instead of resetting the page. A completed run loads its
  // profile; a running one keeps polling until the backend finishes. This is
  // memory-only, so a full refresh still starts clean.
  useEffect(() => {
    if (!resumeExplore?.exploreId) return;
    let cancelled = false;
    const { exploreId, token } = resumeExplore;
    if (resumeExplore.query) setQuery(resumeExplore.query);
    if (resumeExplore.location) setLocation(resumeExplore.location);
    setPageState("progress");
    setError("");

    const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    const tick = async () => {
      while (!cancelled) {
        try {
          const result = await api<ExploreProfileResponse>(`/explore/${exploreId}`, {
            headers: token ? { "X-Explore-Token": token } : undefined,
          });
          if (cancelled) return;
          if (!result.status || result.status === "completed") {
            setProfile(result);
            setActiveTab("D1");
            setPageState("result");
            onViewProfile?.(result);
            return;
          }
          if (result.status === "failed" || result.status === "error") {
            setError("This deep dive did not finish. Start it again.");
            setPageState("error");
            return;
          }
        } catch (reason) {
          if (cancelled) return;
          setError((reason as Error).message);
          setPageState("error");
          return;
        }
        await wait(3000);
      }
    };
    void tick();
    return () => {
      cancelled = true;
    };
    // resumeExplore is set once per run; the query/location fields do not need
    // to retrigger the poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeExplore?.exploreId, resumeExplore?.token]);

  const renderModeTabs = () => (
    <div
      className="border-b"
      style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
    >
      <div className="max-w-[1060px] mx-auto px-5 sm:px-8 flex items-center gap-2 py-2.5">
        <div
          role="tablist"
          aria-label="Explore mode"
          className="inline-flex items-center gap-1 rounded-[10px] p-1 border"
          style={{ backgroundColor: "var(--color-fog)", borderColor: "var(--color-mist)" }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={exploreModeTab === "explore"}
            onClick={() => setExploreModeTab("explore")}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-[8px] transition-colors cursor-pointer"
            style={{
              backgroundColor: exploreModeTab === "explore" ? "var(--color-paper)" : "transparent",
              color: exploreModeTab === "explore" ? "var(--color-ink)" : "var(--color-graphite)",
            }}
          >
            Explore a Career
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={exploreModeTab === "search"}
            onClick={() => setExploreModeTab("search")}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-[8px] transition-colors cursor-pointer"
            style={{
              backgroundColor: exploreModeTab === "search" ? "var(--color-paper)" : "transparent",
              color: exploreModeTab === "search" ? "var(--color-ink)" : "var(--color-graphite)",
            }}
          >
            Career Search
          </button>
        </div>
      </div>
    </div>
  );

  if (exploreModeTab === "search") {
    return (
      <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-fog)" }}>
        <ExploreHeader onBackHome={onBackHome} />
        {renderModeTabs()}
        <main className="flex-1">
          <CareerSearchPanel
            onUploadCv={onUploadCv ?? onBackHome}
            onSearchStart={onCareerSearchStart}
            onSearchComplete={onCareerSearchComplete}
          />
        </main>
      </div>
    );
  }

  /* ---------------------------------------------------------------- input */
  if (pageState === "input") {
    return (
      <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-fog)" }}>
        <ExploreHeader onBackHome={onBackHome} />
        {renderModeTabs()}

        <main className="flex-1 py-10 sm:py-14">
          <div className="max-w-[1060px] mx-auto px-5 sm:px-8 space-y-6 explore-enter">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
                Explore · Career Deep Dive
              </p>
              <h1 className="text-3xl sm:text-4xl font-semibold leading-[1.15]" style={{ color: "var(--color-ink)", letterSpacing: "-0.02em" }}>
                What is it like to be a ...?
              </h1>
              <p className="text-base leading-relaxed max-w-[54ch]" style={{ color: "var(--color-graphite)" }}>
                Sourced role scope, entry path, live skill demand, pay, outlook, and workplace trade-offs.
              </p>
            </div>

            {error && (
              <div className="rounded-lg px-4 py-3 border text-sm" style={{ backgroundColor: "var(--color-danger-50)", borderColor: "var(--color-danger)", color: "var(--color-ink)" }}>
                {error}
              </div>
            )}

            {busy ? (
              <TabLoadingSkeleton
                title={`Analyzing "${query.trim()}"…`}
                subtitle="Normalizing occupation title and checking whether specialization is needed."
                variant="form"
              />
            ) : (
            <form onSubmit={handleSearchSubmit} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="query" className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>
                  Occupation
                </label>
                <input
                  id="query"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="e.g., Accountant, Nurse, Software Engineer"
                  className="w-full px-4 py-3 rounded-lg border text-sm"
                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                  disabled={busy}
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="location" className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>
                  Location
                </label>
                <input
                  id="location"
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g., Singapore, Worldwide"
                  className="w-full px-4 py-3 rounded-lg border text-sm"
                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                  disabled={busy}
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={!query.trim() || !location.trim() || busy}
                  className="px-6 py-3 rounded-lg font-medium text-sm transition-colors"
                  style={{
                    backgroundColor: "var(--color-ember)",
                    color: "var(--color-canvas)",
                    opacity: busy || !query.trim() ? 0.5 : 1,
                    cursor: busy || !query.trim() ? "not-allowed" : "pointer",
                  }}
                >
                  {busy ? "Researching..." : "Explore this role"}
                </button>
              </div>
            </form>
            )}

            <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
              Results come from public web sources. Facts are sourced and may need verification with official bodies.
            </p>
          </div>
        </main>
      </div>
    );
  }

  /* ---------------------------------------------------------------- clarify */
  if (pageState === "clarify") {
    return (
      <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-fog)" }}>
        <ExploreHeader onBackHome={onBackHome} />
        {renderModeTabs()}

        <main className="flex-1 py-10 sm:py-14">
          <div className="max-w-[1060px] mx-auto px-5 sm:px-8 space-y-6 explore-enter">
            <div className="space-y-1.5">
              <h2 className="text-2xl sm:text-3xl font-semibold" style={{ color: "var(--color-ink)", letterSpacing: "-0.02em" }}>
                Which <strong>{query}</strong> role interests you?
              </h2>
              <p className="text-base leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                We found several specializations. Pick one to continue.
              </p>
            </div>

            {busy ? (
              <TabLoadingSkeleton
                title={`Starting deep dive for ${selectedSpecialization || query.trim()}…`}
                subtitle="Initializing live research stream across role, entry, skills, pay, and outlook."
                variant="form"
              />
            ) : (
            <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {clarifyOptions.map((option, idx) => (
                <button
                  key={option.specialization}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setSelectedSpecialization(option.specialization);
                    void runExploreSearch(option.specialization);
                  }}
                  className="explore-stagger w-full px-4 py-4 rounded-xl border text-left transition-colors cursor-pointer"
                  style={{
                    ["--stagger-delay" as string]: `${idx * 40}ms`,
                    backgroundColor: "var(--color-paper)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                    opacity: busy ? 0.6 : 1,
                    cursor: busy ? "not-allowed" : "pointer",
                  }}
                >
                  <strong>{option.label}</strong>
                </button>
              ))}
            </div>

            <div
              className="rounded-lg border p-4 sm:p-5 space-y-3"
              style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = customSpec.trim();
                  if (!trimmed || busy) return;
                  setSelectedSpecialization(trimmed);
                  void runExploreSearch(trimmed);
                }}
                className="flex flex-col sm:flex-row gap-2.5"
              >
                <input
                  type="text"
                  value={customSpec}
                  onChange={(e) => setCustomSpec(e.target.value)}
                  disabled={busy}
                  placeholder={`Or enter a specific ${query.trim()} role (e.g. Forensic ${query.trim()})`}
                  aria-label="Custom specialization"
                  className="flex-1 rounded-md border px-3.5 py-2.5 text-sm outline-none"
                  style={{
                    backgroundColor: "var(--color-fog)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-ink)",
                  }}
                />
                <button
                  type="submit"
                  disabled={busy || !customSpec.trim()}
                  className="rounded-md px-4 py-2.5 text-sm font-semibold transition-opacity disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--color-ember)",
                    color: "#ffffff",
                    cursor: busy || !customSpec.trim() ? "not-allowed" : "pointer",
                  }}
                >
                  Explore custom role
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs" style={{ color: "var(--color-graphite)" }}>
                <span>Want a broad overview instead?</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const direct = query.trim();
                    setSelectedSpecialization(direct);
                    void runExploreSearch(direct);
                  }}
                  className="font-semibold underline underline-offset-4 cursor-pointer disabled:opacity-50"
                  style={{ color: "var(--color-ember)" }}
                >
                  Continue with &ldquo;{query.trim()}&rdquo; directly
                </button>
              </div>
            </div>
            </>
            )}
          </div>
        </main>
      </div>
    );
  }

  /* ---------------------------------------------------------------- progress */
  if (pageState === "progress") {
    return (
      <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-fog)" }}>
        <ExploreHeader onBackHome={onBackHome} />
        {renderModeTabs()}

        <main className="flex-1 py-10 sm:py-14">
          <div className="max-w-[1060px] mx-auto px-5 sm:px-8 space-y-6 explore-enter">
            <div className="space-y-1.5">
              <h2 className="text-2xl sm:text-3xl font-semibold" style={{ color: "var(--color-ink)", letterSpacing: "-0.02em" }}>
                Researching <strong>{selectedSpecialization || query}</strong>
              </h2>
              <p className="text-sm" style={{ color: "var(--color-graphite)" }}>
                Gathering evidence across 6 dimensions...
              </p>
              {embedded && (
                <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                  You can leave this page. The research keeps running and we will message you in
                  the world when it is ready.
                </p>
              )}
            </div>

            <div className="space-y-2">
              {["D1", "D2", "D3", "D4", "D5", "D6"].map((id, idx) => {
                const dim = dimensionProgress[id];
                const status = dim?.status ?? "waiting";
                const isActive = status === "searching" || status === "extracting" || status === "validating";
                const isDone = status === "done";
                return (
                  <div
                    key={id}
                    className="explore-stagger flex items-center gap-3 px-4 py-3 rounded-xl border transition-colors"
                    style={{
                      ["--stagger-delay" as string]: `${idx * 45}ms`,
                      backgroundColor: isDone
                        ? "var(--color-positive-50)"
                        : isActive
                        ? "var(--color-ember-50)"
                        : "var(--color-paper)",
                      borderColor: isDone
                        ? "var(--color-positive-100)"
                        : isActive
                        ? "var(--color-ember-200)"
                        : "var(--color-mist)",
                    }}
                  >
                    <span
                      className="inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-semibold"
                      style={{
                        backgroundColor: isDone
                          ? "var(--color-positive)"
                          : isActive
                          ? "var(--color-ember)"
                          : status === "error" || status === "not_found"
                          ? "var(--color-warning-100)"
                          : "var(--color-mist)",
                        color: isDone || isActive ? "var(--color-canvas)" : "var(--color-ink)",
                      }}
                    >
                      {id}
                    </span>
                    <span className="flex-1 text-sm" style={{ color: "var(--color-ink)" }}>
                      {isDone ? "Complete" : status === "not_found" ? "No data found" : status === "error" ? "Error" : dim?.message || "Researching..."}
                    </span>
                    {isActive && (
                      <div className="inline-block w-4 h-4 border-2 border-transparent border-t-current rounded-full animate-spin" style={{ color: "var(--color-ember)" }} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </main>
      </div>
    );
  }

  /* ---------------------------------------------------------------- error */
  if (pageState === "error") {
    return (
      <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-fog)" }}>
        <ExploreHeader onBackHome={onBackHome} />
        {renderModeTabs()}

        <main className="flex-1 py-10 sm:py-14">
          <div className="max-w-[1060px] mx-auto px-5 sm:px-8 space-y-6 explore-enter">
            <div className="rounded-lg px-6 py-4 border" style={{ backgroundColor: "var(--color-danger-50)", borderColor: "var(--color-danger)" }}>
              <p className="font-medium" style={{ color: "var(--color-ink)" }}>
                Could not complete the research.
              </p>
              <p className="text-sm mt-1" style={{ color: "var(--color-graphite)" }}>
                {error}
              </p>
            </div>

            <button
              onClick={() => {
                setPageState("input");
                setError("");
              }}
              className="px-4 py-2 rounded-lg font-medium text-sm"
              style={{ backgroundColor: "var(--color-ember)", color: "var(--color-canvas)" }}
            >
              Try another occupation
            </button>
          </div>
        </main>
      </div>
    );
  }

  /* ---------------------------------------------------------------- result */
  if (!activeProfile) return null;

  const actionButtons = (
    <>
      <button
        type="button"
        onClick={() => onFindPostings?.(activeProfile)}
        className="flex items-center gap-2 px-5 py-3 rounded-lg font-medium text-sm transition-colors"
        style={{ backgroundColor: "var(--color-ember)", color: "var(--color-canvas)", cursor: "pointer" }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12h14" />
          <path d="M12 5l7 7-7 7" />
        </svg>
        Find postings for this role
      </button>
      <button
        type="button"
        onClick={() => onCompareProfile?.(activeProfile)}
        className="flex items-center gap-2 px-5 py-3 rounded-lg font-medium text-sm border transition-colors"
        style={{ borderColor: "var(--color-mist)", color: "var(--color-ink)", backgroundColor: "transparent", cursor: "pointer" }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2" />
          <path d="M2 12h20" />
          <path d="M12 2v20" />
        </svg>
        Compare with my profile
      </button>
    </>
  );

  const tabs = [
    { id: "D1", label: "D1 Role" },
    { id: "D2", label: "D2 Entry" },
    { id: "D3", label: "D3 Skills" },
    { id: "D4", label: "D4 Pay" },
    { id: "D5", label: "D5 Outlook" },
    { id: "D6", label: "D6 Reality" },
  ] as const;

  const activeIdx = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeTab)
  );
  const selectedDimension =
    activeProfile.dimensions.find((d) => d.id === activeTab) ?? activeProfile.dimensions[0];

  const switchTab = (nextId: string) => {
    if (nextId === activeTab) return;
    const nextIdx = tabs.findIndex((t) => t.id === nextId);
    setTabDirection(nextIdx >= activeIdx ? "next" : "prev");
    const apply = () => setActiveTab(nextId);
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => void;
    };
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (!prefersReduced && typeof doc.startViewTransition === "function") {
      doc.startViewTransition(apply);
    } else {
      apply();
    }
  };

  return (
    <div className="workspace-screen min-h-screen flex flex-col" style={{ backgroundColor: "var(--color-fog)" }}>
      <ExploreHeader onBackHome={onBackHome} />
      {renderModeTabs()}

      <main className="flex-1 pt-8 pb-28 sm:py-12">
        <div className="max-w-[1160px] mx-auto px-5 sm:px-8 space-y-6 explore-enter">
          {/* Header */}
          <div className="space-y-3 border-b pb-5" style={{ borderColor: "var(--color-mist)" }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-baseline gap-3">
                <h1 className="text-3xl sm:text-4xl font-semibold" style={{ color: "var(--color-ink)", letterSpacing: "-0.02em" }}>
                  {activeProfile.role}
                </h1>
                {scope && (
                  <span className="text-xs font-medium px-2.5 py-1 rounded-md border" style={{ borderColor: "var(--color-ember-200)", color: "var(--color-ember-deep)", backgroundColor: "var(--color-ember-50)" }}>
                    {scope}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onFindPostings && (
                  <button
                    type="button"
                    onClick={() => onFindPostings(activeProfile)}
                    className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-lg transition-colors cursor-pointer"
                    style={{ backgroundColor: "var(--color-ember)", color: "var(--color-canvas)" }}
                  >
                    <span>Find postings</span>
                    <span aria-hidden="true">-&gt;</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetToInput}
                  className="text-xs font-medium px-3.5 py-2 rounded-lg border transition-colors cursor-pointer"
                  style={{ borderColor: "var(--color-mist)", color: "var(--color-ink)", backgroundColor: "var(--color-surface)" }}
                >
                  Explore another role
                </button>
              </div>
            </div>
            <p className="text-sm leading-relaxed" style={{ color: "var(--color-graphite)" }}>
              Sourced role scope, entry path, live skill demand, pay, outlook, and workplace trade-offs.
            </p>

            {/* Focused Tab Navigation (D1-D6) */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div
                role="tablist"
                aria-label="Explore dimensions"
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight") {
                    e.preventDefault();
                    switchTab(tabs[(activeIdx + 1) % tabs.length].id);
                  } else if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    switchTab(tabs[(activeIdx - 1 + tabs.length) % tabs.length].id);
                  }
                }}
                className="flex flex-wrap items-center gap-1.5"
              >
                {tabs.map((tab) => {
                  const isSelected = activeTab === tab.id;
                  const cfg = DIMENSION_CONFIG[tab.id];
                  const dimData = activeProfile.dimensions.find((d) => d.id === tab.id);
                  const hasData =
                    dimData &&
                    dimData.status !== "not_found" &&
                    dimData.status !== "error";

                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      type="button"
                      aria-selected={isSelected}
                      aria-controls={`panel-${tab.id}`}
                      onClick={() => switchTab(tab.id)}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer"
                      style={{
                        backgroundColor: isSelected
                          ? cfg?.bg ?? "var(--color-ember-50)"
                          : "var(--color-paper)",
                        borderColor: isSelected
                          ? cfg?.border ?? "var(--color-ember-200)"
                          : "var(--color-mist)",
                        color: isSelected
                          ? cfg?.color ?? "var(--color-ember-deep)"
                          : "var(--color-ink)",
                      }}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{
                          backgroundColor: hasData
                            ? cfg?.color ?? "var(--color-positive)"
                            : "var(--color-pewter)",
                          opacity: hasData ? 1 : 0.45,
                        }}
                        aria-hidden="true"
                      />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <span
                className="text-xs font-semibold px-2.5 py-1 rounded-md border tabular-nums"
                style={{
                  backgroundColor:
                    activeProfile.coverage.found === activeProfile.coverage.total
                      ? "var(--color-positive-50)"
                      : "var(--color-mist)",
                  borderColor:
                    activeProfile.coverage.found === activeProfile.coverage.total
                      ? "var(--color-positive-100)"
                      : "var(--color-mist)",
                  color:
                    activeProfile.coverage.found === activeProfile.coverage.total
                      ? "var(--color-positive)"
                      : "var(--color-graphite)",
                }}
              >
                {activeProfile.coverage.found}/{activeProfile.coverage.total} ready
              </span>
            </div>
          </div>

          {/* Active Dimension Panel */}
          {selectedDimension && (
            <div
              key={selectedDimension.id}
              id={`panel-${selectedDimension.id}`}
              role="tabpanel"
              className={`grid grid-cols-1 lg:grid-cols-12 ${
                tabDirection === "next" ? "explore-tab-next" : "explore-tab-prev"
              }`}
            >
              {selectedDimension.id === "D6" ? (
                <ExploreD6Section
                  dimension={selectedDimension}
                  onRetry={handleSearchSubmit}
                />
              ) : (
                <DimensionCard
                  dimension={selectedDimension}
                  colSpan={12}
                  activeFactIndex={
                    activeSource?.dimId === selectedDimension.id
                      ? activeSource.factIndex
                      : null
                  }
                  setActiveFactIndex={(i) =>
                    setActiveSource({ dimId: selectedDimension.id, factIndex: i })
                  }
                  onRetry={handleSearchSubmit}
                />
              )}
            </div>
          )}

          {/* Previous / Next Dimension Stepper */}
          <div
            className="flex items-center justify-between gap-3 pt-2"
            aria-label="Step between dimensions"
          >
            <button
              type="button"
              disabled={activeIdx === 0}
              onClick={() => activeIdx > 0 && switchTab(tabs[activeIdx - 1].id)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium cursor-pointer disabled:opacity-40"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-mist)",
                color: "var(--color-ink)",
              }}
            >
              <span aria-hidden="true">&lt;-</span>
              <span>{activeIdx > 0 ? tabs[activeIdx - 1].label : "Start"}</span>
            </button>

            <span className="text-xs font-medium tabular-nums" style={{ color: "var(--color-graphite)" }}>
              {activeIdx + 1} / {tabs.length}
            </span>

            <button
              type="button"
              disabled={activeIdx === tabs.length - 1}
              onClick={() => activeIdx < tabs.length - 1 && switchTab(tabs[activeIdx + 1].id)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium cursor-pointer disabled:opacity-40"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-mist)",
                color: "var(--color-ink)",
              }}
            >
              <span>{activeIdx < tabs.length - 1 ? tabs[activeIdx + 1].label : "End"}</span>
              <span aria-hidden="true">-&gt;</span>
            </button>
          </div>

          {/* Bridge actions (desktop) */}
          <div className="hidden sm:flex flex-wrap gap-3 pt-5 border-t" style={{ borderColor: "var(--color-mist)" }}>
            {actionButtons}
          </div>
        </div>

        {/* Bridge actions (sticky, mobile) — light frosted surface matching light-first theme */}
        <div
          className="fixed bottom-0 left-0 right-0 z-20 border-t backdrop-blur-md sm:hidden"
          style={{ borderColor: "var(--color-mist)", backgroundColor: "rgba(255, 255, 255, 0.92)" }}
        >
          <div className="max-w-[1160px] mx-auto px-4 pt-3 pb-4 flex flex-wrap gap-2.5 justify-center">
            {actionButtons}
          </div>
        </div>
      </main>
    </div>
  );
}

/* ======================================================================== */
/* Sub-components                                                            */
type CitePart = { t: string } | { n: number };

function cleanDisplayText(raw: string): string {
  return (raw || "")
    .replace(/#{1,6}\s*/g, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/\[\.\.\.\]/g, "…")
    .replace(/\|?\s*:?-{3,}:?\s*\|?/g, " ")
    .replace(/\|\s*\|/g, " · ")
    .replace(/\s*\|\s*/g, " · ")
    .replace(/(?:\s*·\s*){2,}/g, " · ")
    .replace(/^\s*[-•·]\s*/, "")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function CitedText({ text, sources, onCite, clampLines = 5 }: { text: string; sources: Fact[]; onCite: (factIndex: number) => void; clampLines?: number }) {
  const [expanded, setExpanded] = useState(false);
  const cleaned = cleanDisplayText(text);
  const parts: CitePart[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  CITE_RE.lastIndex = 0;
  while ((match = CITE_RE.exec(cleaned))) {
    if (match.index > lastIndex) parts.push({ t: cleaned.slice(lastIndex, match.index) });
    const factIndex = parseInt(match[2], 10) - 1;
    if (factIndex >= 0 && factIndex < sources.length) parts.push({ n: factIndex });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < cleaned.length) parts.push({ t: cleaned.slice(lastIndex) });

  const shouldClamp = cleaned.length > 480;
  const clampStyle = expanded || !shouldClamp
    ? {}
    : ({ WebkitLineClamp: String(clampLines), WebkitBoxOrient: "vertical", display: "-webkit-box", overflow: "hidden" } as any);

  return (
    <>
      <span style={{ ...clampStyle, overflowWrap: "break-word" }}>
        {parts.map((part, i) => {
          if ("t" in part) return <span key={`t-${i}`}>{part.t}</span>;
          return (
            <CiteChip key={`c-${i}`} factIndex={part.n} onCite={onCite} />
          );
        })}
      </span>
      {shouldClamp && (
        <button
          onClick={() => setExpanded((prev) => !prev)}
          className="text-xs font-medium ml-1"
          style={{ color: "var(--color-ember)", cursor: "pointer" }}
        >
          {expanded ? "Read less" : "Read more"}
        </button>
      )}
    </>
  );
}

function CiteChip({ factIndex, onCite }: { factIndex: number; onCite: (factIndex: number) => void }) {
  return (
    <button
      onClick={() => onCite(factIndex)}
      className="inline-flex items-center justify-center w-5 h-5 rounded text-[10px] font-bold border transition-colors cursor-pointer hover:opacity-85"
      style={{
        borderColor: "var(--color-ember-200)",
        backgroundColor: "var(--color-ember-50)",
        color: "var(--color-ember-deep)",
      }}
      title={`Open source ${factIndex + 1}`}
      aria-label={`Open source ${factIndex + 1}`}
    >
      {factIndex + 1}
    </button>
  );
}

function SourceCard({ fact, number, active, onSelect }: { fact: Fact; number: number; active: boolean; onSelect: () => void }) {
  const el = useRef<HTMLButtonElement>(null);
  // Scroll the active source into view when it becomes active.
  useEffect(() => {
    if (active && el.current) el.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [active]);
  const cleanQuote = fact.quote ? cleanDisplayText(fact.quote) : "";
  return (
    <button
      ref={el}
      type="button"
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className="w-full text-left flex flex-col gap-1.5 rounded-lg border p-3.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1"
      role="listitem"
      aria-roledescription="source"
      style={{
        borderColor: active ? "var(--color-ember)" : "var(--color-mist)",
        backgroundColor: active ? "var(--color-ember-50)" : "var(--color-surface)",
        overflowWrap: "break-word",
      }}
    >
      <div className="w-full flex items-start gap-2.5">
        <span className="flex-shrink-0 inline-flex items-center justify-center w-5 h-5 rounded text-[10px] font-bold border mt-0.5" style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-paper)", color: "var(--color-graphite)" }}>
          {number}
        </span>
        <div className="flex-1 min-w-0">
          <span className="text-sm font-medium block leading-snug" style={{ color: "var(--color-ink)" }}>
            {cleanDisplayText(fact.claim)}
          </span>
          <a
            href={safeHttpUrl(fact.sourceUrl)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-block text-xs mt-1 hover:opacity-80"
            style={{ color: "var(--color-ember)", textDecoration: "underline" }}
          >
            {fact.sourceDomain}
          </a>
        </div>
      </div>
      {cleanQuote && (
        <p
          className="w-full text-xs rounded-md border px-2.5 py-1.5 mt-1 leading-relaxed line-clamp-4"
          style={{
            backgroundColor: "var(--color-fog)",
            borderColor: "var(--color-mist)",
            color: "var(--color-graphite)",
          }}
        >
          &ldquo;{cleanQuote}&rdquo;
        </p>
      )}
    </button>
  );
}

function SourcesPanel({ facts, activeFactIndex, setActiveFactIndex }: { facts: Fact[]; activeFactIndex: number | null; setActiveFactIndex: (i: number) => void }) {
  const [expanded, setExpanded] = useState(false);
  if (facts.length === 0) return null;

  return (
    <div className="mt-4 space-y-2 pt-4 border-t" style={{ borderColor: "var(--color-mist)" }}>
      <button
        onClick={() => setExpanded((prev) => !prev)}
        className="flex items-center gap-2 w-fit rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors"
        aria-expanded={expanded}
        aria-controls="explore-sources"
        style={{ backgroundColor: "var(--color-surface)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
      >
        <span>View {facts.length} source{facts.length !== 1 ? "s" : ""}</span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`transition-transform ${expanded ? "rotate-180" : ""}`}
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {expanded && (
        <div id="explore-sources" className="mt-2 space-y-2" aria-label="Sources">
          {facts.map((fact, i) => (
            <SourceCard key={fact.factId} fact={fact} number={i + 1} active={activeFactIndex === i} onSelect={() => setActiveFactIndex(i)} />
          ))}
        </div>
      )}
    </div>
  );
}

function formatMoney(value: number, currency: string) {
  if (currency) {
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(value);
    } catch {
      // fall through to plain number
    }
  }
  return new Intl.NumberFormat("en-US").format(value);
}

function PayBandsPanel({ range }: { range: PayBand[] | null }) {
  if (!range || range.length === 0) return null;

  return (
    <div className="divide-y rounded-xl border px-3.5" style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-fog)" }}>
      {range.map((band) => {
        const limited = band.sourceCount < 2;
        const isSinglePoint = band.min === band.max;
        return (
          <div
            key={band.label}
            className="py-2.5 flex flex-wrap items-baseline justify-between gap-2"
            style={{ borderColor: "var(--color-mist)", overflowWrap: "break-word" }}
          >
            <div className="flex items-baseline gap-2">
              <span className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>
                {band.label}
              </span>
              <span
                className="text-xs"
                style={{ color: limited ? "var(--color-warning)" : "var(--color-graphite)" }}
              >
                {band.sourceCount} source{band.sourceCount !== 1 ? "s" : ""}
                {limited ? " · limited data" : ""}
              </span>
            </div>
            <div className="flex items-baseline gap-1">
              {isSinglePoint ? (
                <span className="text-sm font-semibold tabular-nums" style={{ color: "var(--color-positive)" }}>
                  {formatMoney(band.min, band.currency)}
                </span>
              ) : (
                <>
                  <span className="text-sm font-semibold tabular-nums" style={{ color: "var(--color-positive)" }}>
                    {formatMoney(band.min, band.currency)}
                  </span>
                  <span className="text-xs" style={{ color: "var(--color-graphite)" }}>
                    –
                  </span>
                  <span className="text-sm font-semibold tabular-nums" style={{ color: "var(--color-positive)" }}>
                    {formatMoney(band.max, band.currency)}
                  </span>
                </>
              )}
              {band.currency && !formatMoney(band.min, band.currency).includes(band.currency) && (
                <span className="text-xs" style={{ color: "var(--color-graphite)" }}>
                  {band.currency}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function SkillDemandPanel({ sd }: { sd: NonNullable<DimensionResult["skillDemand"]> }) {
  const [showAll, setShowAll] = useState(false);
  const items = [...sd.items].sort((a, b) => b.demandPct - a.demandPct);
  const visible = items.length > 8 && !showAll ? items.slice(0, 8) : items;

  return (
    <div className="space-y-3">
      <p className="text-sm font-medium" style={{ color: "var(--color-graphite)" }}>
        Found in {sd.n} live postings ({sd.searchDate})
      </p>
      {(sd.genericOmitted ?? 0) > 0 && (
        <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
          {sd.genericOmitted} generic term{sd.genericOmitted !== 1 ? "s" : ""} omitted
        </p>
      )}
      <div className="space-y-1.5">
        {visible.map((item, idx) => (
          <div key={item.skill} className="flex items-center gap-2.5" style={{ overflowWrap: "break-word" }}>
            <span className="flex-1 text-sm capitalize" style={{ color: "var(--color-ink)" }}>
              {item.skill}
            </span>
            <div className="w-28 h-1.5 rounded-full overflow-hidden border" style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-fog)" }}>
              <div
                className="h-full rounded-full explore-bar-grow"
                style={{
                  ["--bar-delay" as string]: `${idx * 35}ms`,
                  width: `${Math.min(100, Math.max(0, item.demandPct))}%`,
                  backgroundColor: "var(--color-ember)",
                }}
              />
            </div>
            <span className="w-10 text-right text-sm tabular-nums" style={{ color: "var(--color-graphite)" }}>
              {item.demandPct}%
            </span>
            <span className="w-10 text-right text-xs" style={{ color: "var(--color-graphite)" }}>
              ({item.listingCount})
            </span>
          </div>
        ))}
        {items.length > 8 && !showAll && (
          <button
            onClick={() => setShowAll(true)}
            className="text-xs font-medium"
            style={{ color: "var(--color-ember)", cursor: "pointer" }}
          >
            Show all ({items.length})
          </button>
        )}
      </div>
    </div>
  );
}

function DimensionSkeleton() {
  return (
    <article className="rounded-2xl border p-6" style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}>
      <div className="flex items-start gap-4">
        <div className="flex-shrink-0" style={{ width: 20, height: 20 }} />
        <div className="flex-1 space-y-2">
          <div className="h-4 w-32 rounded" style={{ backgroundColor: "var(--color-mist)" }} />
          <div className="h-3 w-full rounded" style={{ backgroundColor: "var(--color-mist)" }} />
          <div className="h-3 w-5/6 rounded" style={{ backgroundColor: "var(--color-mist)" }} />
        </div>
        <div className="h-6 w-20 rounded" style={{ backgroundColor: "var(--color-mist)" }} />
      </div>
      <div className="mt-4 space-y-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-3 w-3/4 rounded" style={{ backgroundColor: "var(--color-mist)" }} />
        ))}
      </div>
    </article>
  );
}

function DimensionCard({
  dimension,
  colSpan,
  activeFactIndex,
  setActiveFactIndex,
  onRetry,
}: {
  dimension: DimensionResult;
  colSpan: number;
  activeFactIndex: number | null;
  setActiveFactIndex: (i: number) => void;
  onRetry: (e: FormEvent) => void;
}) {
  const [panelError, setPanelError] = useState<string | null>(null);
  const config = DIMENSION_CONFIG[dimension.id] ?? {
    label: dimension.id,
    color: "var(--color-steel)",
    bg: "var(--color-fog)",
    border: "var(--color-mist)",
    icon: <span>{dimension.id}</span>,
  };
  const loading = dimension.status === "queued";

  if (loading) {
    return <div className={colSpan === 6 ? "lg:col-span-6 min-w-0" : "lg:col-span-12 min-w-0"}><DimensionSkeleton /></div>;
  }

  const body: React.ReactNode = (() => {
    if (dimension.status === "error") {
      return (
        <div className="space-y-2">
          <p className="text-sm" style={{ color: "var(--color-graphite)" }}>Unable to load this dimension.</p>
          <button
            onClick={(e) => {
              e.preventDefault();
              setPanelError(null);
              void onRetry({ preventDefault: () => {} } as FormEvent);
            }}
            className="text-xs font-medium"
            style={{ color: "var(--color-ember)", cursor: "pointer" }}
          >
            Retry
          </button>
        </div>
      );
    }
    if (dimension.status === "not_found") {
      return (
        <p className="text-sm italic" style={{ color: "var(--color-graphite)" }}>
          No verifiable source found for this dimension.
        </p>
      );
    }
    if (dimension.id === "D3" && dimension.skillDemand && dimension.skillDemand.items && dimension.skillDemand.items.length > 0) {
      return <SkillDemandPanel sd={dimension.skillDemand} />;
    }
    if (dimension.id === "D4") {
      return <PayBandsPanel range={dimension.range ?? null} />;
    }
    return null;
  })();

  const facts = dimension.facts ?? [];
  const summary =
    dimension.summary?.trim() ||
    (facts.length > 0 ? cleanDisplayText(facts[0].quote || facts[0].claim).slice(0, 260) : "");

  const isD3Split = dimension.id === "D3" && Boolean(body);

  return (
    <article
      id={`dim-${dimension.id}`}
      className={`${colSpan === 6 ? "lg:col-span-6" : "lg:col-span-12"} min-w-0 rounded-2xl border p-6 scroll-mt-24 flex flex-col justify-between`}
      style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", overflowWrap: "break-word" }}
    >
      <div>
        <div className={isD3Split ? "grid grid-cols-1 lg:grid-cols-12 gap-6 items-start" : ""}>
          <div className={isD3Split ? "lg:col-span-5 min-w-0" : "min-w-0"}>
            <div className="flex items-center gap-2.5 mb-2.5">
              <div
                className="inline-flex items-center justify-center w-7 h-7 rounded-lg border shrink-0"
                style={{
                  backgroundColor: config.bg,
                  borderColor: config.border,
                  color: config.color,
                }}
              >
                {config.icon}
              </div>
              <span
                className="text-[11px] font-semibold tracking-wider uppercase px-2 py-0.5 rounded border"
                style={{
                  backgroundColor: config.bg,
                  borderColor: config.border,
                  color: config.color,
                }}
              >
                {dimension.id}
              </span>
              <h3 className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                {config.label}
              </h3>
            </div>
            {summary && (
              <p
                className={`font-normal leading-[1.7] mb-4 ${
                  isD3Split ? "text-sm max-w-[65ch]" : "text-[15px]"
                }`}
                style={{ color: "var(--color-ink)" }}
              >
                <CitedText text={summary} sources={facts} onCite={setActiveFactIndex} clampLines={8} />
              </p>
            )}
            {isD3Split && (
              <SourcesPanel facts={facts} activeFactIndex={activeFactIndex} setActiveFactIndex={setActiveFactIndex} />
            )}
          </div>

          {body && (
            <div className={isD3Split ? "lg:col-span-7 min-w-0" : "mb-3"}>
              {body}
            </div>
          )}
        </div>

        {panelError && (
          <div className="mt-3 rounded-lg border px-3 py-2 text-sm" style={{ backgroundColor: "var(--color-danger-50)", borderColor: "var(--color-danger)", color: "var(--color-ink)" }}>
            {panelError}
          </div>
        )}
      </div>

      {!isD3Split && (
        <SourcesPanel facts={facts} activeFactIndex={activeFactIndex} setActiveFactIndex={setActiveFactIndex} />
      )}
    </article>
  );
}
