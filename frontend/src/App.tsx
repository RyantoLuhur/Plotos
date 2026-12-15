import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

const LandingPage = lazy(() =>
  import("./pages/LandingPage").then((m) => ({ default: m.LandingPage })),
);
const ConfirmPage = lazy(() =>
  import("./pages/ConfirmPage").then((m) => ({ default: m.ConfirmPage })),
);
const GapsPage = lazy(() =>
  import("./pages/GapsPage").then((m) => ({ default: m.GapsPage })),
);
const IntakePage = lazy(() =>
  import("./pages/IntakePage").then((m) => ({ default: m.IntakePage })),
);
const RankedJobsPage = lazy(() =>
  import("./pages/RankedJobsPage").then((m) => ({ default: m.RankedJobsPage })),
);

const RoadmapPage = lazy(() =>
  import("./pages/RoadmapPage").then((m) => ({ default: m.RoadmapPage })),
);
const ExplorePage = lazy(() =>
  import("./pages/ExplorePage").then((m) => ({ default: m.ExplorePage })),
);
const WorldPage = lazy(() =>
  import("./pages/WorldPage").then((m) => ({ default: m.WorldPage })),
);
const ShareWallPage = lazy(() =>
  import("./pages/ShareWallPage").then((m) => ({ default: m.ShareWallPage })),
);
import {
  api,
  clearAuthSession,
  getAccessToken,
  getAccountId,
  getUserId,
  IS_DUMMY_MODE,
  setUserId,
  storeAccessToken,
  streamSse,
  uploadPdf,
} from "./api/client";
import { DESIGN_SNAPSHOT } from "./data/designSnapshot";
import { deriveAcademyResumePath, recordReachedStep, stepForView, type PortalKey } from "./world/portals";
import { toWorldItems, useInbox } from "./inbox/useInbox";
import { useRefreshGuard } from "./utils/useRefreshGuard";
import {
  computeJobMatch,
  deriveSkillConfidence,
  INITIAL_COURSES,
  INITIAL_EDUCATION,
  INITIAL_EXPERIENCE,
  INITIAL_PARSED_SKILLS,
  INITIAL_PROJECTS,
  INITIAL_RANKED_JOBS,
  type Coaching,
  type CourseItem,
  type IntakePayload,
  type JobPostingItem,
  type MarketSnapshotMeta,
  type ProfileEntry,
  type ReassessSummary,
  type SkillItem,
} from "./types/assessment";

type RouteView = "landing" | "world" | "explore" | "browse-jobs" | "sharewall" | "upload" | "confirm" | "jobs" | "gaps" | "roadmap";

const RouteFallback = () => (
  <div className="min-h-screen flex items-center justify-center text-sm" style={{ backgroundColor: "var(--color-warm-fog)", color: "var(--color-graphite)" }}>
    Loading…
  </div>
);
const LIVE_SESSION_KEY = "plotos:liveAssessment";
const LIVE_MODE_KEY = "plotos:liveMode";
// Only the Hub copy of the app owns the assessment keys. The Explore copy shares
// sessionStorage but must never overwrite Hub's persisted state.
const HUB_VIEWS: RouteView[] = ["upload", "confirm", "jobs", "gaps", "roadmap"];
// The Explore run the visitor can reopen. The fantasy modal loads /explore in
// its own document, so the resume pointer has to live in session storage to
// survive leaving the page. A real reload still clears it.
const EXPLORE_RESUME_KEY = "plotos:exploreResume";

interface ExploreResumeState {
  exploreId: string;
  token?: string;
  query?: string;
  location?: string;
}

function readStoredInboxExploreItems(): Array<{
  kind?: string;
  runId?: string;
  token?: string;
  target?: string;
  status?: string;
}> {
  try {
    const raw = JSON.parse(sessionStorage.getItem("plotos:inbox:v1") ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function readExploreResume(): ExploreResumeState | null {
  try {
    const inboxList = readStoredInboxExploreItems();
    const urlExploreId = new URLSearchParams(window.location.search).get("exploreId")?.trim();
    if (urlExploreId) {
      const match = inboxList.find(
        (item) => item?.kind === "explore" && item.runId === urlExploreId,
      );
      return {
        exploreId: urlExploreId,
        token: match?.token,
        query: match?.target,
      };
    }

    const raw = JSON.parse(sessionStorage.getItem(EXPLORE_RESUME_KEY) ?? "null");
    if (raw && typeof raw.exploreId === "string") {
      const match = inboxList.find(
        (item) => item?.kind === "explore" && item.runId === raw.exploreId,
      );
      return {
        ...raw,
        token: raw.token || match?.token,
      };
    }

    const latest = inboxList.find(
      (item) =>
        item?.kind === "explore" &&
        typeof item.runId === "string" &&
        (item.status === "ready" || item.status === "running"),
    );
    if (latest?.runId) {
      return {
        exploreId: latest.runId,
        token: latest.token,
        query: latest.target,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeExploreResume(resume: ExploreResumeState | null): void {
  try {
    if (resume) sessionStorage.setItem(EXPLORE_RESUME_KEY, JSON.stringify(resume));
    else sessionStorage.removeItem(EXPLORE_RESUME_KEY);
  } catch {
    // Storage blocked: the in-memory resume still works on this page.
  }
}

interface PersistedLiveSession {
  version?: number;
  intakeData?: IntakePayload | null;
  skills?: SkillItem[];
  education?: ProfileEntry[];
  projects?: ProfileEntry[];
  experience?: ProfileEntry[];
  courses?: CourseItem[];
  selectedJobId?: string;
  backendJobs?: JobPostingItem[] | null;
  backendMarket?: MarketSnapshotMeta | null;
  cvName?: string;
  searchNotice?: string;
  roadmapJobId?: string;
  roadmapSkill?: string;
  reassessSummary?: ReassessSummary | null;
  coaching?: Coaching | null;
}

function readLiveSession(): PersistedLiveSession {
  try {
    const saved = JSON.parse(sessionStorage.getItem(LIVE_SESSION_KEY) ?? "{}") as PersistedLiveSession;
    if (saved.version !== 3 && saved.backendJobs?.length) {
      return {
        ...saved,
        backendJobs: null,
        backendMarket: null,
        searchNotice: "Older cached cards included search pages or inaccessible postings, so they were cleared. Run the assessment again to fetch and verify individual job postings.",
      };
    }
    return saved;
  } catch {
    return {};
  }
}

function isLiveRoute(): boolean {
  if (IS_DUMMY_MODE) return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("demo") === "true" || params.get("live") === "false") {
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

function readRouteFromUrl(): { view: RouteView } {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/explore") {
    return { view: "explore" };
  }
  if (path === "/browse-jobs") {
    return { view: "browse-jobs" };
  }
  if (path === "/world") {
    return { view: "world" };
  }
  if (path === "/sharewall") {
    return { view: "sharewall" };
  }
  if (path === "/upload") {
    return { view: "upload" };
  }
  if (path === "/confirm") {
    return { view: "confirm" };
  }
  if (path === "/jobs") {
    return { view: "jobs" };
  }
  if (path === "/gaps") {
    return { view: "gaps" };
  }
  if (path === "/roadmap") {
    return { view: "roadmap" };
  }
  if (path === "/live") {
    return { view: "upload" };
  }
  return { view: "landing" };
}

/**
 * A browser refresh should start the assessment from a clean slate. In-app
 * navigation never triggers this because it does not reload the document, so
 * moving between Hub steps keeps its progress. Steps 2–4 (confirm/jobs/gaps)
 * only make sense while their in-memory data exists, so a reload sends the
 * visitor back to Step 1 instead of landing on an empty page.
 */
function resetAssessmentOnReload() {
  // Only the top document owns this session. A building loaded inside the
  // fantasy modal is a separate document; running its navigation check there
  // must never wipe the shared Hub/Explore state.
  if (window.parent !== window) return;
  let navType = "navigate";
  try {
    const entries = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    navType = entries[0]?.type ?? "navigate";
  } catch {
    // Navigation Timing isn't available; leave the session untouched.
    return;
  }
  if (navType !== "reload") return;

  try {
    sessionStorage.removeItem(LIVE_SESSION_KEY);
    sessionStorage.removeItem("plotos:runId");
    sessionStorage.removeItem("plotos:selectedJobId");
    sessionStorage.removeItem("plotos:inbox:v1");
    sessionStorage.removeItem("plotos:exploreResume");
    sessionStorage.removeItem("plotos:careerSearch:v1");
    sessionStorage.removeItem("plotos:lastStep");
    sessionStorage.removeItem("plotos:lastPath");
    sessionStorage.removeItem("plotos:maxStep");
    localStorage.removeItem("plotos:lastStep");
    localStorage.removeItem("plotos:lastPath");
  } catch {
    // Storage can be blocked; the reload still works with empty defaults.
  }

  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (["/confirm", "/jobs", "/gaps", "/roadmap"].includes(path)) {
    window.history.replaceState({}, "", IS_DUMMY_MODE ? "/upload" : "/upload?live=true");
  }
}

export function App() {
  // Run the reload reset exactly once, not on every re-render (OPT-006).
  useState(() => {
    resetAssessmentOnReload();
    return true;
  });
  const inbox = useInbox();
  const inboxItems = inbox.items;
  const worldInboxItems = useMemo(() => toWorldItems(inboxItems), [inboxItems]);
  const trackInbox = inbox.track;
  const completeInbox = inbox.complete;
  const markInboxRead = inbox.markRead;
  const [pendingInboxId, setPendingInboxId] = useState<string | null>(null);
  const [exploreResume, setExploreResume] = useState<ExploreResumeState | null>(readExploreResume);
  const [exploreBusy, setExploreBusy] = useState(false);
  const [roadmapBusy, setRoadmapBusy] = useState(false);
  const [savedLiveSession] = useState(readLiveSession);
  const [route, setRoute] = useState(readRouteFromUrl);
  const [liveMode, setLiveMode] = useState(isLiveRoute);
  const [liveBusy, setLiveBusy] = useState(false);
  // Parsed uploads are kept per File object so a retry after one failed upload
  // does not send the other (already parsed) PDF through the LLM again.
  const uploadCacheRef = useRef<{ cv?: { file: File; result: unknown }; curriculum?: { file: File; result: unknown } }>({});
  const [liveError, setLiveError] = useState("");
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchStatus, setSearchStatus] = useState("");
  const [searchError, setSearchError] = useState("");
  const [offlineHasSearched, setOfflineHasSearched] = useState(IS_DUMMY_MODE);
  const [cvName, setCvName] = useState(
    IS_DUMMY_MODE ? DESIGN_SNAPSHOT.cvName : (savedLiveSession.cvName ?? "Plotos user"),
  );
  const [backendJobs, setBackendJobs] = useState<JobPostingItem[] | null>(
    IS_DUMMY_MODE ? DESIGN_SNAPSHOT.jobs : (savedLiveSession.backendJobs ?? null),
  );
  const [backendMarket, setBackendMarket] = useState<MarketSnapshotMeta | null>(
    IS_DUMMY_MODE ? DESIGN_SNAPSHOT.market : (savedLiveSession.backendMarket ?? null),
  );
  const [backendSearchNotice, setBackendSearchNotice] = useState(savedLiveSession.searchNotice ?? "");
  const [intakeData, setIntakeData] = useState<IntakePayload | null>(
    IS_DUMMY_MODE ? DESIGN_SNAPSHOT.intakeData : (savedLiveSession.intakeData ?? null),
  );

  // Profile state is lifted here so edits made in Step 2 drive Step 3 scoring.
  const [skills, setSkills] = useState<SkillItem[]>(
    IS_DUMMY_MODE ? DESIGN_SNAPSHOT.skills : (savedLiveSession.skills ?? INITIAL_PARSED_SKILLS),
  );
  const [education, setEducation] = useState<ProfileEntry[]>(
    IS_DUMMY_MODE ? DESIGN_SNAPSHOT.education : (savedLiveSession.education ?? INITIAL_EDUCATION),
  );
  const [projects, setProjects] = useState<ProfileEntry[]>(savedLiveSession.projects ?? INITIAL_PROJECTS);
  const [experience, setExperience] = useState<ProfileEntry[]>(savedLiveSession.experience ?? INITIAL_EXPERIENCE);
  const [courses, setCourses] = useState<CourseItem[]>(
    IS_DUMMY_MODE ? DESIGN_SNAPSHOT.courses : (savedLiveSession.courses ?? INITIAL_COURSES),
  );
  const [selectedJobId, setSelectedJobId] = useState<string>(
    IS_DUMMY_MODE
      ? DESIGN_SNAPSHOT.selectedJobId
      : (savedLiveSession.selectedJobId ?? INITIAL_RANKED_JOBS[0].id),
  );
  const [gapJob, setGapJob] = useState<JobPostingItem | null>(null);
  const initialParams = new URLSearchParams(window.location.search);
  const [roadmapJobId, setRoadmapJobId] = useState<string>(
    initialParams.get("jobId") ??
      (IS_DUMMY_MODE
        ? DESIGN_SNAPSHOT.selectedJobId
        : (savedLiveSession.roadmapJobId ?? savedLiveSession.selectedJobId ?? "")),
  );
  const [roadmapSkill, setRoadmapSkill] = useState<string>(
    initialParams.get("skill") ??
      (IS_DUMMY_MODE ? DESIGN_SNAPSHOT.defaultRoadmapSkill : (savedLiveSession.roadmapSkill ?? "")),
  );
  const [roadmapRunId, setRoadmapRunId] = useState<string>(
    initialParams.get("roadmapRunId") ?? "",
  );
  const [reassessBusy, setReassessBusy] = useState(false);
  const [reassessSummary, setReassessSummary] = useState<ReassessSummary | null>(
    savedLiveSession.reassessSummary ?? null,
  );
  const [coaching, setCoaching] = useState<Coaching | null>(
    savedLiveSession.coaching ?? null,
  );

  useRefreshGuard(
    searchBusy ||
      liveBusy ||
      confirmBusy ||
      reassessBusy ||
      exploreBusy ||
      roadmapBusy ||
      inboxItems.some((item) => item.status === "running"),
  );

  // Mirror the Explore pointer into session storage so the /explore page loaded
  // inside the fantasy modal resumes the same run instead of starting fresh.
  // Hub/other copies share storage but have no Explore state, so only the
  // Explore copy may write (or clear) this key.
  useEffect(() => {
    if (route.view !== "explore") return;
    writeExploreResume(exploreResume);
  }, [exploreResume, route.view]);

  // Sessions created before coaching was persisted (or restored from an older
  // tab) have no summary in memory. Re-hydrate it from the stored run so the
  // card appears without forcing a brand-new assessment.
  useEffect(() => {
    if (!liveMode || coaching) return;
    let runId = "";
    try {
      runId = sessionStorage.getItem("plotos:runId") ?? "";
    } catch {
      runId = "";
    }
    if (!runId) return;
    let cancelled = false;
    void api<{ result?: Record<string, unknown> }>(`/runs/${runId}/jobs`)
      .then((payload) => {
        if (cancelled) return;
        const raw = payload.result?.coaching;
        if (raw && typeof raw === "object") {
          setCoaching(raw as unknown as Coaching);
        }
      })
      .catch(() => {
        // Older runs without coaching simply keep the card hidden.
      });
    return () => {
      cancelled = true;
    };
  }, [liveMode, coaching]);

  useEffect(() => {
    const onPopState = () => setRoute(readRouteFromUrl());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Remember the furthest real product step so the 3D Academy can resume it.
  useEffect(() => {
    const step = stepForView(route.view);
    if (!step) return;
    recordReachedStep(step, `${window.location.pathname}${window.location.search}`);
  }, [route]);

  useEffect(() => {
    if (!liveMode || !HUB_VIEWS.includes(route.view)) return;
    // OPT-020: debounce persistence so typing in ConfirmPage doesn't run a
    // synchronous JSON.stringify of the whole session on every keystroke.
    const handle = window.setTimeout(() => {
      try {
        const safeFile = (file: IntakePayload["cvFile"] | null) => file ? {
          name: file.name, sizeBytes: file.sizeBytes, isSample: file.isSample, inspection: file.inspection,
        } : null;
        const safeIntake = intakeData ? {
          ...intakeData,
          cvFile: safeFile(intakeData.cvFile),
          curriculumFile: safeFile(intakeData.curriculumFile),
        } : null;
        sessionStorage.setItem(LIVE_MODE_KEY, "1");
        sessionStorage.setItem(LIVE_SESSION_KEY, JSON.stringify({
          version: 3,
          intakeData: safeIntake, skills, education, projects, experience, courses,
          selectedJobId, backendJobs, backendMarket, cvName, searchNotice: backendSearchNotice,
          roadmapJobId, roadmapSkill, reassessSummary, coaching,
        } satisfies PersistedLiveSession));
      } catch {
        // Session persistence is best-effort; the current assessment remains usable.
      }
    }, 400);
    return () => window.clearTimeout(handle);
  }, [liveMode, route.view, intakeData, skills, education, projects, experience, courses, selectedJobId, backendJobs, backendMarket, backendSearchNotice, cvName, roadmapJobId, roadmapSkill, reassessSummary, coaching]);

  const runTransition = (update: () => void) => {
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { finished?: Promise<unknown> };
    };
    if (
      doc.startViewTransition &&
      document.visibilityState === "visible" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      let didUpdate = false;
      try {
        const transition = doc.startViewTransition(() => {
          didUpdate = true;
          update();
        });
        // Browsers may abort an active transition when the tab becomes hidden.
        // The route update already ran; consume that rejection and keep navigation.
        void transition.finished?.catch(() => undefined);
      } catch {
        if (!didUpdate) update();
      }
    } else {
      update();
    }
  };

  const resetProfile = () => {
    setSkills(IS_DUMMY_MODE ? DESIGN_SNAPSHOT.skills : INITIAL_PARSED_SKILLS);
    setEducation(IS_DUMMY_MODE ? DESIGN_SNAPSHOT.education : INITIAL_EDUCATION);
    setProjects(INITIAL_PROJECTS);
    setExperience(INITIAL_EXPERIENCE);
    setCourses(IS_DUMMY_MODE ? DESIGN_SNAPSHOT.courses : INITIAL_COURSES);
    setSelectedJobId(IS_DUMMY_MODE ? DESIGN_SNAPSHOT.selectedJobId : INITIAL_RANKED_JOBS[0].id);
    setGapJob(null);
  };

  const navigateToExplore = () => {
    window.history.pushState({}, "", "/explore");
    runTransition(() => {
      setRoute({ view: "explore" });
    });
    window.scrollTo({ top: 0 });
  };

  const navigateToWorld = () => {
    window.history.pushState({}, "", "/world");
    runTransition(() => {
      setRoute({ view: "world" });
    });
  };

  /** Navigate to any in-app product path (used by campus portals). */
  const navigateToPath = (path: string) => {
    if (path.startsWith("/account")) {
      window.location.assign(path);
      return;
    }
    const url = new URL(path, window.location.origin);
    let view: RouteView = "upload";
    if (url.pathname === "/explore") view = "explore";
    else if (url.pathname === "/browse-jobs") view = "browse-jobs";
    else if (url.pathname === "/sharewall") view = "sharewall";
    else if (url.pathname === "/upload" || url.pathname === "/live") view = "upload";
    else if (url.pathname === "/confirm") view = "confirm";
    else if (url.pathname === "/jobs") view = "jobs";
    else if (url.pathname === "/gaps") view = "gaps";
    else if (url.pathname === "/roadmap") view = "roadmap";
    else if (url.pathname === "/world") view = "world";
    else if (url.pathname === "/") view = "landing";

    if (view === "roadmap") {
      const jobId = url.searchParams.get("jobId");
      const skill = url.searchParams.get("skill");
      if (jobId) setRoadmapJobId(jobId);
      if (skill) setRoadmapSkill(skill);
      setRoadmapRunId(url.searchParams.get("roadmapRunId") ?? "");
    }

    window.history.pushState({}, "", `${url.pathname}${url.search}${url.hash}`);
    runTransition(() => {
      setRoute({ view });
    });
    window.scrollTo({ top: 0 });
  };

  const handlePortalEnter = (portal: PortalKey) => {
    // A ready message tells the portal which result to open. Option B has the
    // world teleport the visitor to the building; entering stays their choice.
    const pending = pendingInboxId ? inboxItems.find((item) => item.id === pendingInboxId) : null;
    setPendingInboxId(null);
    if (portal === "hub") {
      if (pending?.status === "ready") {
        if (pending.kind === "roadmap") navigateToPath(pending.href);
        else navigateToPath("/jobs");
        return;
      }
      navigateToPath(deriveAcademyResumePath());
      return;
    }
    if (portal === "explore") {
      if (pending?.kind === "career-search") {
        navigateToPath("/browse-jobs");
        return;
      }
      // Re-entering the building must reopen the run this visitor already has,
      // even when it was started from the fantasy modal or a previous visit.
      // The inbox survives app navigation, so it is the source of truth here.
      const latestExplore = inboxItems.find(
        (item) => item.kind === "explore" && item.status !== "failed",
      );
      if (pending?.kind === "explore" && pending.status === "ready") {
        setExploreResume({ exploreId: pending.runId, token: pending.token });
      } else if (latestExplore) {
        setExploreResume((prev) => ({
          ...prev,
          exploreId: latestExplore.runId,
          token: latestExplore.token,
          query: latestExplore.target,
        }));
      }
      navigateToExplore();
      return;
    }
    if (portal === "sharewall") {
      navigateToPath("/sharewall");
      return;
    }
    window.location.assign("/account");
  };

  const trackAssessment = useCallback((runId: string, label: string) => {
    trackInbox({
      id: `assessment:${runId}`,
      kind: "assessment",
      runId,
      title: label,
      href: "/jobs",
      portal: "hub",
    });
  }, [trackInbox]);

  const trackExplore = useCallback((info: {
    exploreId: string;
    runToken?: string;
    query: string;
    location: string;
  }) => {
    // Keep the run alive while the visitor walks around the world. Re-entering
    // the Explore building resumes this run instead of resetting the page.
    const nextResume: ExploreResumeState = {
      exploreId: info.exploreId,
      token: info.runToken,
      query: info.query,
      location: info.location,
    };
    writeExploreResume(nextResume);
    setExploreResume(nextResume);
    trackInbox({
      id: `explore:${info.exploreId}`,
      kind: "explore",
      runId: info.exploreId,
      token: info.runToken,
      title: `${info.query}${info.location ? ` · ${info.location}` : ""}`,
      target: info.query,
      href: `/explore?exploreId=${encodeURIComponent(info.exploreId)}`,
      portal: "explore",
    });
  }, [trackInbox]);

  const trackCareerSearch = useCallback((info: {
    id: string;
    query: string;
    location: string;
    searchMode: "standard" | "freelance";
  }) => {
    trackInbox({
      id: info.id,
      kind: "career-search",
      runId: info.id,
      title: `Career Search · ${info.query}${info.location ? ` · ${info.location}` : ""}`,
      target: info.query,
      href: "/browse-jobs",
      portal: "explore",
    });
  }, [trackInbox]);

  const completeCareerSearch = useCallback((info: {
    id: string;
    status: "ready" | "failed";
    totalFound?: number;
    error?: string;
  }) => {
    completeInbox(info.id, info.status, info.error);
  }, [completeInbox]);

  const trackRoadmap = useCallback((info: {
    runId: string;
    jobId: string;
    skill: string;
    jobTitle?: string;
  }) => {
    trackInbox({
      id: `roadmap:${info.runId}`,
      kind: "roadmap",
      runId: info.runId,
      title: `${info.skill} roadmap`,
      target: info.jobTitle,
      href: `/roadmap?jobId=${encodeURIComponent(info.jobId)}&skill=${encodeURIComponent(info.skill)}&roadmapRunId=${encodeURIComponent(info.runId)}`,
      portal: "hub",
    });
  }, [trackInbox]);

  const handleInboxRead = useCallback((id: string) => {
    markInboxRead(id);
    setPendingInboxId(id);
  }, [markInboxRead]);

  const requireSignedIn = (nextPath: string) => {
    if (IS_DUMMY_MODE) return true;
    const hasAccount = Boolean(getAccountId() && getAccessToken());
    if (hasAccount) return true;
    window.location.assign(`/account?next=${encodeURIComponent(nextPath)}`);
    return false;
  };

  const navigateToUpload = () => {
    const nextUrl = IS_DUMMY_MODE ? "/upload" : "/upload?live=true";
    if (!IS_DUMMY_MODE && !requireSignedIn(nextUrl)) return;
    setLiveMode(!IS_DUMMY_MODE);
    setLiveError("");
    if (!IS_DUMMY_MODE) {
      try {
        sessionStorage.setItem(LIVE_MODE_KEY, "1");
        sessionStorage.removeItem(LIVE_SESSION_KEY);
        if (!getAccountId()) clearAuthSession();
        sessionStorage.removeItem("plotos:runId");
      } catch { /* Session storage is optional. */ }
    } else {
      try {
        sessionStorage.removeItem(LIVE_MODE_KEY);
        sessionStorage.removeItem(LIVE_SESSION_KEY);
      } catch { /* Session storage is optional. */ }
    }
    window.history.pushState({}, "", nextUrl);
    runTransition(() => {
      resetProfile();
      setIntakeData(IS_DUMMY_MODE ? DESIGN_SNAPSHOT.intakeData : null);
      setBackendJobs(IS_DUMMY_MODE ? DESIGN_SNAPSHOT.jobs : null);
      setBackendMarket(IS_DUMMY_MODE ? DESIGN_SNAPSHOT.market : null);
      setBackendSearchNotice("");
      setConfirmError("");
      setSearchError("");
      setSearchStatus("");
      setOfflineHasSearched(IS_DUMMY_MODE);
      setRoute({ view: "upload" });
    });
    window.scrollTo({ top: 0 });
  };

  const navigateToConfirm = (payload: IntakePayload) => {
    window.history.pushState({}, "", "/confirm");
    runTransition(() => {
      setIntakeData(payload);
      setRoute({ view: "confirm" });
    });
    window.scrollTo({ top: 0 });
  };

  const continueFromIntake = async (payload: IntakePayload) => {
    if (!liveMode) {
      navigateToConfirm(payload);
      return;
    }
    setLiveBusy(true);
    setLiveError("");
    try {
      const cvFile = payload.cvFile?.file;
      const currFile = payload.curriculumFile?.file;
      if (!cvFile) {
        throw new Error("Please select a CV PDF to continue.");
      }

      type ParsedCv = {
        name?: string; skills?: Array<{ name: string; level?: string; evidenceType?: string; evidenceNote?: string }>;
        education?: Array<{ title: string; subtitle?: string; detail?: string }>;
        projects?: Array<{ title: string; subtitle?: string; detail?: string }>;
        experience?: Array<{ title: string; subtitle?: string; detail?: string }>;
        warnings?: string[];
      };
      type ParsedCurriculum = { courses?: Array<{ courseName: string; year?: string | null; sourcePage?: string | null }> };

      // Parse both PDFs at the same time (they are independent), reusing a
      // result from an earlier attempt when the same file is submitted again.
      const cache = uploadCacheRef.current;
      const cvPromise: Promise<ParsedCv> = cache.cv?.file === cvFile
        ? Promise.resolve(cache.cv.result as ParsedCv)
        : uploadPdf<ParsedCv>("/uploads/cv", cvFile).then((result) => {
            uploadCacheRef.current.cv = { file: cvFile, result };
            return result;
          });
      const curriculumPromise: Promise<ParsedCurriculum> = !currFile
        ? Promise.resolve({ courses: [] })
        : cache.curriculum?.file === currFile
          ? Promise.resolve(cache.curriculum.result as ParsedCurriculum)
          : uploadPdf<ParsedCurriculum>("/uploads/curriculum", currFile).then((result) => {
              uploadCacheRef.current.curriculum = { file: currFile, result };
              return result;
            });
      const [cvOutcome, curriculumOutcome] = await Promise.allSettled([cvPromise, curriculumPromise]);
      if (cvOutcome.status === "rejected") throw cvOutcome.reason;
      if (curriculumOutcome.status === "rejected") throw curriculumOutcome.reason;
      const parsedCv = cvOutcome.value;
      const parsedCurriculum = curriculumOutcome.value;

      setCvName(parsedCv.name || cvFile.name.replace(/\.pdf$/i, ""));
      setSkills((parsedCv.skills ?? []).map((skill, index) => ({
        id: `cv-skill-${index}`,
        name: skill.name,
        level: ["Beginner", "Intermediate", "Advanced"].includes(skill.level ?? "")
          ? skill.level as SkillItem["level"] : "Beginner",
        evidenceType: skill.evidenceType === "Project evidence" || skill.evidenceType === "Self-assessed"
          ? skill.evidenceType : "CV mention",
        confirmed: false,
        evidenceNote: skill.evidenceNote ?? "",
      })));
      const toEntries = (items: Array<{ title: string; subtitle?: string; detail?: string }> = []) =>
        items.map((item, index) => ({ id: `cv-entry-${index}`, title: item.title, subtitle: item.subtitle ?? "", detail: item.detail ?? "" }));
      setEducation(toEntries(parsedCv.education));
      setProjects(toEntries(parsedCv.projects));
      setExperience(toEntries(parsedCv.experience));

      setCourses((parsedCurriculum.courses ?? []).map((course, index) => ({
        id: `course-${index}`, courseName: course.courseName,
        year: (course.year as CourseItem["year"]) ?? null,
        sourcePage: course.sourcePage ?? payload.curriculumFile?.name ?? null,
      })));
      navigateToConfirm(payload);
    } catch (reason) {
      setLiveError((reason as Error).message);
    } finally {
      setLiveBusy(false);
    }
  };

  const navigateToJobs = () => {
    window.history.pushState({}, "", "/jobs");
    runTransition(() => {
      setRoute({ view: "jobs" });
    });
    window.scrollTo({ top: 0 });
  };

  const syncLiveUserProfile = async (intake: IntakePayload | null): Promise<string> => {
    const educationText = education
      .map((entry) => [entry.title, entry.subtitle, entry.detail].filter(Boolean).join(" · "))
      .join("\n");
    const projectPayload = projects.map((project) => ({
      name: project.title,
      description: [project.subtitle, project.detail].filter(Boolean).join(" · "),
      technologies: project.subtitle.split(/[·,]/).map((value) => value.trim()).filter(Boolean),
    }));
    const skillPayload = skills
      .filter((skill) => skill.name.trim())
      .map((skill) => ({
        name: skill.name.trim(),
        level: skill.level,
        evidenceType: skill.evidenceType,
        confidence: deriveSkillConfidence(skill),
        confirmed: skill.confirmed,
        evidenceNote: skill.evidenceNote,
      }));
    const coursePayload = intake?.curriculumFile
      ? courses.map((course) => ({
          courseName: course.courseName.trim(),
          year: course.year,
          sourcePage: course.sourcePage ?? intake.curriculumFile?.name ?? null,
        }))
      : [];
    const studyStatus = intake?.studyStatus ?? "studying";
    const currentYear = studyStatus === "studying" ? (intake?.studyYear ?? "Year 3") : null;
    const trimmedRole = intake?.targetRole?.trim() || "";
    const trimmedLocation = intake?.locationPreference?.trim() || "";
    const existingUserId = getUserId();

    if (existingUserId) {
      try {
        await Promise.all([
          api(`/users/${existingUserId}`, {
            method: "PATCH",
            body: JSON.stringify({
              name: cvName || "Plotos user",
              studyStatus,
              currentYear,
              education: educationText,
              ...(trimmedRole ? { targetRole: trimmedRole, roleFamily: trimmedRole.slice(0, 64) } : {}),
              ...(trimmedLocation ? { locationPreference: trimmedLocation } : {}),
            }),
          }),
          api(`/users/${existingUserId}/projects`, {
            method: "PUT",
            body: JSON.stringify({ projects: projectPayload }),
          }),
          api(`/users/${existingUserId}/skills`, {
            method: "PUT",
            body: JSON.stringify({ skills: skillPayload }),
          }),
          api(`/users/${existingUserId}/courses`, {
            method: "PUT",
            body: JSON.stringify({ courses: coursePayload }),
          }),
        ]);
        await api(`/users/${existingUserId}/confirm`, {
          method: "POST",
          body: JSON.stringify({ profile: skillPayload.length > 0, curriculum: Boolean(intake?.curriculumFile && coursePayload.length > 0) }),
        });
        return existingUserId;
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status !== 401 && status !== 403 && status !== 404) throw error;
        // Clear stale session/account state if the backend DB was reset or token expired.
        clearAuthSession();
        sessionStorage.removeItem("plotos:runId");
        setBackendJobs(null);
        setBackendMarket(null);
      }
    }

    const user = await api<{ id: string; accessToken: string }>("/users", {
      method: "POST",
      body: JSON.stringify({
        name: cvName || "Plotos user",
        studyStatus,
        currentYear,
        targetRole: trimmedRole || null,
        roleFamily: (trimmedRole || "ai-ml").slice(0, 64),
        locationPreference: trimmedLocation || null,
        education: educationText,
        projects: projectPayload,
        skills: skillPayload,
        courses: coursePayload,
      }),
    });
    storeAccessToken(user.accessToken);
    setUserId(user.id);
    await api(`/users/${user.id}/confirm`, {
      method: "POST",
      body: JSON.stringify({ profile: skillPayload.length > 0, curriculum: Boolean(intake?.curriculumFile && coursePayload.length > 0) }),
    });
    return user.id;
  };

  const confirmProfileAndContinue = async () => {
    if (!liveMode) {
      navigateToJobs();
      return;
    }
    if (intakeData?.curriculumFile && courses.some((course) => !course.courseName.trim() || !course.year)) {
      setConfirmError("Choose a study year for every course before continuing.");
      return;
    }
    setConfirmBusy(true);
    setConfirmError("");
    setSearchError("");
    try {
      await syncLiveUserProfile(intakeData);
      navigateToJobs();
    } catch (reason) {
      setConfirmError((reason as Error).message);
    } finally {
      setConfirmBusy(false);
    }
  };

  const searchRankedJobs = async (
    targetRole: string,
    locationPreference: string,
    searchMode: "standard" | "freelance" = "standard",
  ) => {
    const trimmedRole = targetRole.trim();
    const trimmedLocation = locationPreference.trim();
    if (!trimmedRole || !trimmedLocation) {
      setSearchError("Enter both a target role and a search location to search jobs.");
      return;
    }
    const nextIntake: IntakePayload = intakeData
      ? { ...intakeData, targetRole: trimmedRole, locationPreference: trimmedLocation }
      : {
          cvFile: { name: "Alex_Tan_Year3_AI_CV.pdf", sizeBytes: 412_000, isSample: !liveMode },
          studyStatus: "studying",
          studyYear: "Year 3",
          curriculumFile: null,
          targetRole: trimmedRole,
          locationPreference: trimmedLocation,
        };
    setIntakeData(nextIntake);
    setSearchError("");

    if (!liveMode) {
      setOfflineHasSearched(true);
      return;
    }
    if (!requireSignedIn("/jobs")) return;

    setSearchBusy(true);
    setSearchStatus("Starting live job search...");
    try {
      const userId = await syncLiveUserProfile(nextIntake);
      const run = await api<{ id: string }>(`/users/${userId}/target-role`, {
        method: "POST",
        body: JSON.stringify({
          targetRole: trimmedRole,
          roleFamily: trimmedRole.slice(0, 64),
          locationPreference: trimmedLocation,
          startAssessment: true,
          searchMode,
        }),
      });
      if (!run?.id) throw new Error("The backend did not return an assessment run.");
      sessionStorage.setItem("plotos:runId", run.id);
      recordReachedStep(3, "/jobs");
      try {
        const existingRaw = JSON.parse(sessionStorage.getItem(LIVE_SESSION_KEY) ?? "{}");
        sessionStorage.setItem(
          LIVE_SESSION_KEY,
          JSON.stringify({
            ...existingRaw,
            version: 1,
            intakeData: nextIntake
              ? {
                  ...nextIntake,
                  cvFile: nextIntake.cvFile
                    ? { name: nextIntake.cvFile.name, sizeBytes: nextIntake.cvFile.sizeBytes, isSample: nextIntake.cvFile.isSample }
                    : null,
                  curriculumFile: nextIntake.curriculumFile
                    ? { name: nextIntake.curriculumFile.name, sizeBytes: nextIntake.curriculumFile.sizeBytes, isSample: nextIntake.curriculumFile.isSample }
                    : null,
                }
              : existingRaw.intakeData,
          }),
        );
      } catch {
        // Best-effort session persistence.
      }
      trackAssessment(run.id, `${trimmedRole} · ranked jobs`);

      await waitForRunCompletion(run.id, (message) => setSearchStatus(message));
      await loadRunResults(run.id, nextIntake);
      setReassessSummary(null);
    } catch (reason) {
      setSearchError((reason as Error).message);
    } finally {
      setSearchBusy(false);
      setSearchStatus("");
    }
  };

  async function waitForRunCompletion(runId: string, onProgress?: (message: string) => void): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      // Polling is only a safety net for when the SSE stream is blocked or
      // dropped. Poll quickly until the first SSE event proves the stream works,
      // then back off so a live stream is not doubled by constant requests.
      let sseAlive = false;
      let pollTimer: number | undefined;
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        stopSse();
        window.clearTimeout(pollTimer);
        if (err) reject(err);
        else resolve();
      };

      const checkRun = async () => {
        try {
          const runResult = await api<{ status: string; error?: string | null }>(`/runs/${runId}`);
          if (runResult.status === "completed") finish();
          else if (runResult.status === "failed") finish(new Error(runResult.error || "The live assessment failed."));
        } catch {
          // Keep waiting; SSE or next poll will resolve or fail.
        }
      };

      const stopSse = streamSse(
        `/runs/${runId}/events`,
        (ev) => {
          sseAlive = true;
          try {
            const parsed = JSON.parse(ev.data) as { status?: string; message?: string };
            if (parsed.message) {
              onProgress?.(parsed.message);
            }
            if (parsed.status === "failed" && parsed.message) {
              void checkRun();
            }
          } catch {
            // Ignore malformed event chunk.
          }
        },
        () => {
          void checkRun().then(() => {
            if (!settled) finish();
          });
        },
        () => {
          void checkRun();
        },
      );

      const schedulePoll = () => {
        if (settled) return;
        pollTimer = window.setTimeout(() => {
          if (settled) return;
          void checkRun().finally(schedulePoll);
        }, sseAlive ? 10000 : 2500);
      };
      schedulePoll();

      window.setTimeout(() => {
        finish(new Error("The live assessment is taking longer than expected. Please try again shortly."));
      }, 360000);
    });
  }

  async function loadRunResults(runId: string, intake: IntakePayload | null): Promise<void> {
    const result = await api<{ jobs: Array<Record<string, unknown>>; result: Record<string, unknown> }>(`/runs/${runId}/jobs`);
    const jobs = result.jobs.map((job) => ({
      id: String(job.id), roleFamily: String(job.roleFamily ?? ""), title: String(job.title ?? ""),
      company: String(job.company ?? ""), location: String(job.location ?? ""),
      searchLocation: job.searchLocation ? String(job.searchLocation) : undefined,
      companyLogoUrl: job.companyLogoUrl ? String(job.companyLogoUrl) : undefined,
      employmentType: job.employmentType ? String(job.employmentType) : undefined,
      workMode: job.workMode ? (String(job.workMode) as JobPostingItem["workMode"]) : undefined,
      salaryRange: job.salaryRange ? String(job.salaryRange) : undefined,
      postedAgo: job.postedAgo ? String(job.postedAgo) : undefined,
      jobHighlights: Array.isArray(job.jobHighlights)
        ? (job.jobHighlights as JobPostingItem["jobHighlights"])
        : undefined,
      applyOptions: Array.isArray(job.applyOptions)
        ? (job.applyOptions as JobPostingItem["applyOptions"])
        : undefined,
      source: String(job.source ?? ""),
      dateFound: String(job.dateFound ?? ""),
      postingDate: job.postingDate ? String(job.postingDate) : undefined,
      description: job.description ? String(job.description) : undefined,
      originalUrl: String(job.originalUrl ?? ""),
      matchScore: Number(job.matchScore ?? 0), validationStatus: String(job.validationStatus ?? "Inaccessible") as JobPostingItem["validationStatus"],
      fromSavedRun: Boolean(job.fromSavedRun),
      matchedSkills: (job.matchedSkills as string[] | undefined) ?? [],
      missingSkills: (job.missingSkills as string[] | undefined) ?? [],
      unconfirmedSkills: (job.unconfirmedSkills as string[] | undefined) ?? [],
      experienceNote: String(job.experienceNote ?? ""),
      evidenceLevel: job.evidenceLevel ? (String(job.evidenceLevel) as JobPostingItem["evidenceLevel"]) : "full",
      sourceEngine: job.sourceEngine ? String(job.sourceEngine) : undefined,
      companyRating: typeof job.companyRating === "number" ? job.companyRating : null,
      platformTags: Array.isArray(job.platformTags) ? job.platformTags.map(String) : undefined,
      retrievedAt: job.retrievedAt ? String(job.retrievedAt) : undefined,
      isOlder: Boolean(job.isOlder),
    }));
    setBackendJobs(jobs);
    const meta = result.result;
    const rawCoaching = meta.coaching;
    setCoaching(
      rawCoaching && typeof rawCoaching === "object"
        ? (rawCoaching as unknown as Coaching)
        : null,
    );
    const provider = String(meta.provider ?? "");
    const sample = (meta.sample as Record<string, unknown> | undefined) ?? {};
    const searchLocation = String(meta.searchLocation ?? sample.scope ?? intake?.locationPreference ?? "worldwide");
    const searchedAt = String(meta.searchedAt ?? sample.period ?? "");
    const validator = (meta.validator as { confidence?: string; warnings?: string[] } | undefined) ?? {};
    const searchWarning = validator.warnings?.find((warning) =>
      /No search API key|Live search failed|no permitted results/i.test(warning),
    );
    if (provider === "Live search unavailable") {
      setBackendSearchNotice(searchWarning?.includes("No search API key")
        ? `Live job search is unavailable for ${searchLocation}: Tavily API key is not configured. Add PLOTOS_SEARCH_API_KEY to backend/.env.`
        : `Tavily search ran for ${searchLocation}, but it did not return accessible individual job pages with extracted requirements. Search-result/category pages and inaccessible postings were excluded. ${searchWarning ?? "Try a more specific target role or another location."}`);
    } else if (meta.byFixture) {
      setBackendSearchNotice(`Static sample data (offline snapshot, dated ${searchedAt || "N/A"}) shown for ${searchLocation}. Not a current or verified live listing.`);
    } else if (provider.startsWith("Saved run")) {
      setBackendSearchNotice(`Showing a saved search from ${searchedAt} for ${searchLocation}. It was not rechecked during this run, so postings are marked unverifiable.`);
    } else if (meta.reused) {
      setBackendSearchNotice(`Reused a recent assessment for ${searchLocation}: same normalized search and unchanged profile, so no new search credits were spent.`);
    } else {
      setBackendSearchNotice("");
    }
    const rawDemand = (meta.demand as Array<Record<string, unknown>> | undefined) ?? [];
    setBackendMarket({
      roleFamily: String(meta.roleFamily ?? jobs[0]?.roleFamily ?? intake?.targetRole ?? ""),
      roleLabel: String(meta.roleLabel ?? intake?.targetRole ?? ""),
      totalListings: Number(meta.validPostings ?? sample.n ?? 0),
      analyzedListings: Number(meta.jobCount ?? jobs.length),
      source: provider || String(sample.source ?? "Live search"),
      period: searchedAt,
      scope: searchLocation,
      byFixture: Boolean(meta.byFixture),
      validatorConfidence: validator.confidence ? String(validator.confidence) : undefined,
      validatorWarnings: Array.isArray(validator.warnings) ? validator.warnings.map(String) : [],
      searchTelemetry: meta.searchTelemetry as MarketSnapshotMeta["searchTelemetry"],
      stats: rawDemand.map((stat) => {
        const skillName = String(stat.skill ?? "");
        const lower = skillName.trim().toLowerCase();
        const foundSkill = skills.find((s) => s.name.trim().toLowerCase() === lower);
        const status =
          jobs[0]?.matchedSkills.some((s) => s.toLowerCase() === lower) || (foundSkill && deriveSkillConfidence(foundSkill) !== "Low")
            ? "matched"
            : jobs[0]?.unconfirmedSkills.some((s) => s.toLowerCase() === lower) || Boolean(foundSkill)
              ? "prove"
              : "learn";
        return {
          skill: skillName,
          demandPct: Number(stat.demandPct ?? 0),
          listingCount: Number(stat.listingCount ?? 0),
          status,
          requirementType: stat.requirementType ? String(stat.requirementType) : undefined,
          requiredCount: stat.requiredCount !== undefined ? Number(stat.requiredCount) : undefined,
          preferredCount: stat.preferredCount !== undefined ? Number(stat.preferredCount) : undefined,
        };
      }),
    });
    if (jobs[0]) setSelectedJobId(jobs[0].id);
    if (meta.reassessSummary || Array.isArray(meta.newPostings) || Array.isArray(meta.promotedSkills)) {
      const newPostings = ((meta.newPostings as Array<Record<string, unknown>> | undefined) ?? []).map((p) => ({
        id: String(p.id ?? ""),
        title: String(p.title ?? ""),
        company: String(p.company ?? ""),
        url: String(p.url ?? ""),
      }));
      const promotedSkills = ((meta.promotedSkills as unknown[] | undefined) ?? []).map(String);
      if (meta.reassessSummary) {
        setReassessSummary({
          summary: String(meta.reassessSummary),
          newPostings,
          promotedSkills,
          searchedAt,
        });
      }
    }
  }

  const hydratedRunRef = useRef<string | null>(null);
  useEffect(() => {
    if (!liveMode || route.view !== "jobs" || backendJobs !== null || searchBusy) return;
    const latestInboxAssessment = inboxItems.find(
      (item) => item.kind === "assessment" && item.status !== "failed",
    );
    const pendingRunId = sessionStorage.getItem("plotos:runId") || latestInboxAssessment?.runId || "";
    if (!pendingRunId || hydratedRunRef.current === pendingRunId) return;

    hydratedRunRef.current = pendingRunId;
    let cancelled = false;
    setSearchBusy(true);
    setSearchError("");
    setSearchStatus("Loading your job search results...");

    void (async () => {
      try {
        const runResult = await api<{ status: string; error?: string | null }>(`/runs/${pendingRunId}`);
        if (cancelled) return;
        if (runResult.status === "failed") {
          setSearchError(runResult.error || "The live assessment failed.");
          return;
        }
        if (runResult.status !== "completed") {
          setSearchStatus("Resuming live job search...");
          await waitForRunCompletion(pendingRunId, (message) => {
            if (!cancelled) setSearchStatus(message);
          });
        }
        if (cancelled) return;
        await loadRunResults(pendingRunId, intakeData);
      } catch (reason) {
        if (!cancelled) {
          setSearchError((reason as Error).message);
        }
      } finally {
        if (!cancelled) {
          setSearchBusy(false);
          setSearchStatus("");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [liveMode, route.view, backendJobs, searchBusy, inboxItems]);

  const runReassess = async () => {
    const userId = getUserId();
    if (!liveMode || !userId) return;
    setReassessBusy(true);
    try {
      const run = await api<{ id: string }>(`/users/${userId}/reassess`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (!run?.id) throw new Error("The backend did not return a reassessment run.");
      sessionStorage.setItem("plotos:runId", run.id);
      trackAssessment(run.id, `${intakeData?.targetRole ?? "Assessment"} · reassessed jobs`);
      await waitForRunCompletion(run.id);
      await loadRunResults(run.id, intakeData);
      navigateToJobs();
    } catch (reason) {
      setBackendSearchNotice((reason as Error).message);
    } finally {
      setReassessBusy(false);
    }
  };

  const navigateToGaps = (job: JobPostingItem) => {
    if (liveMode) {
      const userId = getUserId();
      if (userId) {
        void api(`/users/${userId}/target-job`, {
          method: "POST",
          body: JSON.stringify({ jobId: job.id }),
        }).catch(() => undefined);
      }
    }
    window.history.pushState({}, "", "/gaps");
    runTransition(() => {
      setGapJob(job);
      setSelectedJobId(job.id);
      setRoute({ view: "gaps" });
    });
    window.scrollTo({ top: 0 });
  };

  const navigateToRoadmap = (jobId: string, skill: string) => {
    const nextUrl = `/roadmap?jobId=${encodeURIComponent(jobId)}&skill=${encodeURIComponent(skill)}`;
    if (liveMode && !requireSignedIn(nextUrl)) return;
    window.history.pushState({}, "", nextUrl);
    runTransition(() => {
      setRoadmapJobId(jobId);
      setRoadmapSkill(skill);
      setRoadmapRunId("");
      setRoute({ view: "roadmap" });
    });
    window.scrollTo({ top: 0 });
  };

  const navigateHome = () => {
    window.history.pushState({}, "", "/");
    runTransition(() => {
      setRoute({ view: "landing" });
    });
    window.scrollTo({ top: 0 });
  };

  const navigateStep = (step: 1 | 2 | 3 | 4 | 5) => {
    if (step === 1) {
      window.history.pushState({}, "", liveMode ? "/upload?live=true" : "/upload");
      runTransition(() => setRoute({ view: "upload" }));
    } else if (step === 2) {
      window.history.pushState({}, "", "/confirm");
      runTransition(() => setRoute({ view: "confirm" }));
    } else if (step === 3) {
      window.history.pushState({}, "", "/jobs");
      runTransition(() => setRoute({ view: "jobs" }));
    } else if (step === 4) {
      window.history.pushState({}, "", "/gaps");
      runTransition(() => setRoute({ view: "gaps" }));
    } else if (step === 5 && roadmapJobId && roadmapSkill) {
      const nextUrl = `/roadmap?jobId=${encodeURIComponent(roadmapJobId)}&skill=${encodeURIComponent(roadmapSkill)}`;
      window.history.pushState({}, "", nextUrl);
      runTransition(() => {
        setRoadmapRunId("");
        setRoute({ view: "roadmap" });
      });
    }
    window.scrollTo({ top: 0 });
  };

  const confirmSkill = async (skillName: string, targetLevel?: string) => {
    const targetLower = skillName.trim().toLowerCase();
    const resolvedLevel: SkillItem["level"] =
      targetLevel === "Advanced"
        ? "Advanced"
        : targetLevel === "Beginner"
          ? "Beginner"
          : "Intermediate";
    const levelRank = (lvl: string) =>
      lvl === "Advanced" ? 3 : lvl === "Intermediate" ? 2 : lvl === "Beginner" ? 1 : 0;

    let found = false;
    const nextSkills: SkillItem[] = skills.map((skill) => {
      if (skill.name.trim().toLowerCase() !== targetLower) return skill;
      found = true;
      return {
        ...skill,
        level: levelRank(skill.level) >= levelRank(resolvedLevel) ? skill.level : resolvedLevel,
        confirmed: true,
        evidenceNote: skill.evidenceNote.includes("Confirmed by student")
          ? skill.evidenceNote
          : `${skill.evidenceNote} Confirmed by student during review.`.trim(),
      };
    });
    if (!found && skillName.trim()) {
      nextSkills.push({
        id: `sk-confirm-${Date.now()}`,
        name: skillName.trim(),
        level: resolvedLevel,
        evidenceType: "Self-assessed",
        confirmed: true,
        evidenceNote: "Confirmed by student during review.",
      });
    }
    setSkills(nextSkills);
    if (liveMode) {
      const userId = getUserId();
      if (userId) {
        try {
          await api(`/users/${userId}/skills`, {
            method: "PUT",
            body: JSON.stringify({
              skills: nextSkills.filter((s) => s.name.trim()).map((s) => ({
                name: s.name.trim(),
                level: s.level,
                evidenceType: s.evidenceType,
                confidence: deriveSkillConfidence(s),
                confirmed: s.confirmed,
                evidenceNote: s.evidenceNote,
              })),
            }),
          });
        } catch {
          // Best-effort sync; keep local confirmation state.
        }
      }
      setBackendJobs((prev) =>
        prev
          ? prev.map((job) => {
              const promoted = job.unconfirmedSkills.filter((s) => s.toLowerCase() === targetLower);
              const missingPromoted = job.missingSkills.filter((s) => s.toLowerCase() === targetLower);
              if (!promoted.length && !missingPromoted.length) return job;
              return {
                ...job,
                matchedSkills: [...job.matchedSkills, ...promoted, ...missingPromoted],
                unconfirmedSkills: job.unconfirmedSkills.filter((s) => s.toLowerCase() !== targetLower),
                missingSkills: job.missingSkills.filter((s) => s.toLowerCase() !== targetLower),
              };
            })
          : prev,
      );
    }
  };

  const deleteCvData = async () => {
    if (liveMode) {
      const userId = getUserId();
      if (userId) {
        try {
          await api(`/users/${userId}/cv?scope=all`, { method: "DELETE" });
        } catch {
          // Proceed with clearing client session state even if profile was not yet saved.
        }
      }
    }
    setSkills([]);
    setEducation([]);
    setProjects([]);
    setExperience([]);
    setBackendJobs(null);
    setBackendMarket(null);
    setBackendSearchNotice("");
    setReassessSummary(null);
    setCoaching(null);
    setIntakeData((prev) => (prev ? { ...prev, cvFile: { name: "CV deleted", sizeBytes: 0 } } : null));
    try {
      sessionStorage.removeItem(LIVE_SESSION_KEY);
      if (!getAccountId()) clearAuthSession();
      sessionStorage.removeItem("plotos:runId");
      sessionStorage.removeItem("plotos:selectedJobId");
    } catch { /* ignore */ }
    setSearchError("");
    setSearchStatus("");
    setOfflineHasSearched(false);
    navigateToUpload();
  };

  if (route.view === "world") {
    return (
      <Suspense fallback={<RouteFallback />}>
        <WorldPage
          onExit={navigateHome}
          onEnterPortal={handlePortalEnter}
          inboxItems={worldInboxItems}
          onInboxRead={handleInboxRead}
        />
      </Suspense>
    );
  }

  if (route.view === "sharewall") {
    return (
      <Suspense fallback={<RouteFallback />}>
        <ShareWallPage onBackHome={navigateHome} />
      </Suspense>
    );
  }

  if (route.view === "explore" || route.view === "browse-jobs") {
    return (
      <Suspense fallback={<RouteFallback />}>
        <ExplorePage
          key={route.view}
          initialTab={route.view === "browse-jobs" ? "search" : "explore"}
          onBackHome={navigateHome}
          onUploadCv={() => navigateToUpload()}
          resumeExplore={exploreResume}
          onExploreStart={trackExplore}
          onCareerSearchStart={trackCareerSearch}
          onCareerSearchComplete={completeCareerSearch}
          onExploreReset={() => {
            writeExploreResume(null);
            setExploreResume(null);
            if (window.location.search.includes("exploreId=")) {
              window.history.replaceState({}, "", "/explore");
            }
          }}
          onBusyChange={setExploreBusy}
          onFindPostings={() => {
            navigateToUpload();
          }}
          onCompareProfile={() => {
            navigateToUpload();
          }}
        />
      </Suspense>
    );
  }

  if (route.view === "roadmap") {
    const roadmapJobs = (backendJobs ?? (liveMode ? [] : INITIAL_RANKED_JOBS)).map((j) =>
      backendJobs ? j : computeJobMatch(j, skills),
    );
    const activeJob =
      roadmapJobs.find((j) => j.id === (roadmapJobId || selectedJobId)) ??
      roadmapJobs[0] ??
      gapJob ??
      null;
    return (
      <Suspense fallback={<RouteFallback />}>
        <RoadmapPage
          jobId={roadmapJobId || activeJob?.id || ""}
          skillName={roadmapSkill}
          liveMode={liveMode}
          roadmapRunId={roadmapRunId}
          onRoadmapRun={trackRoadmap}
          onBusyChange={setRoadmapBusy}
          jobTitleHint={activeJob?.title}
          companyHint={activeJob?.company}
          jobs={roadmapJobs}
          onNavigateStep={navigateStep}
          onBackToGaps={() => navigateStep(4)}
          onBackHome={navigateHome}
          onReassess={liveMode ? () => void runReassess() : undefined}
          reassessBusy={reassessBusy}
        />
      </Suspense>
    );
  }

  if (route.view === "gaps") {
    const baseJob =
      backendJobs?.find((j) => j.id === selectedJobId) ??
      (liveMode ? null : INITIAL_RANKED_JOBS.find((j) => j.id === selectedJobId)) ??
      gapJob ??
      null;
    const fallbackJob = baseJob ? (backendJobs ? baseJob : computeJobMatch(baseJob, skills)) : null;
    return (
      <Suspense fallback={<RouteFallback />}>
        <GapsPage
          job={fallbackJob}
          confirmedSkills={skills}
          courses={courses}
          studyYear={intakeData?.studyYear ?? "Year 3"}
          targetRole={intakeData?.targetRole}
          hasCurriculum={IS_DUMMY_MODE ? DESIGN_SNAPSHOT.courses.length > 0 : (intakeData ? Boolean(intakeData.curriculumFile) : true)}
          liveMode={liveMode}
          onNavigateStep={navigateStep}
          onOpenRoadmap={navigateToRoadmap}
          onReassess={liveMode ? () => void runReassess() : undefined}
          reassessBusy={reassessBusy}
          reassessSummary={reassessSummary}
          onConfirmSkill={confirmSkill}
          onBackHome={navigateHome}
          coaching={coaching}
        />
      </Suspense>
    );
  }

  if (route.view === "jobs") {
    return (
      <Suspense fallback={<RouteFallback />}>
        <RankedJobsPage
          targetRole={intakeData?.targetRole}
          locationPreference={intakeData?.locationPreference}
          confirmedSkills={skills}
          selectedJobId={selectedJobId}
          jobsOverride={liveMode || IS_DUMMY_MODE ? backendJobs : undefined}
          marketOverride={liveMode || IS_DUMMY_MODE ? backendMarket ?? undefined : undefined}
          emptyResultsMessage={liveMode ? backendSearchNotice : undefined}
          onSelectJobId={setSelectedJobId}
          onNavigateStep={navigateStep}
          onOpenRoadmap={navigateToRoadmap}
          onSearchJobs={searchRankedJobs}
          searchBusy={searchBusy}
          searchStatus={searchStatus}
          searchError={searchError}
          hasSearched={liveMode ? backendJobs !== null : offlineHasSearched}
          liveMode={liveMode}
          onAnalyzeGaps={navigateToGaps}
          onReassess={liveMode ? () => void runReassess() : undefined}
          reassessBusy={reassessBusy}
          reassessSummary={reassessSummary}
          onConfirmSkill={confirmSkill}
          onBackHome={navigateHome}
          coaching={coaching}
          sampleNotice={liveMode
            ? backendSearchNotice || null
            : "Static sample data · these examples are not current or verified vacancies."}
        />
      </Suspense>
    );
  }

  if (route.view === "confirm") {
    const fallbackIntake: IntakePayload = intakeData ?? {
      cvFile: { name: "Alex_Tan_Year3_AI_CV.pdf", sizeBytes: 412_000, isSample: true },
      studyStatus: "studying",
      studyYear: "Year 3",
      curriculumFile: { name: "University_Curriculum_Sample.pdf", sizeBytes: 685_000, isSample: true },
      targetRole: "",
      locationPreference: "",
    };
    return (
      <Suspense fallback={<RouteFallback />}>
        <ConfirmPage
          intake={fallbackIntake}
          skills={skills}
          education={education}
          projects={projects}
          experience={experience}
          courses={courses}
          onUpdateSkills={setSkills}
          onUpdateEducation={setEducation}
          onUpdateProjects={setProjects}
          onUpdateExperience={setExperience}
          onUpdateCourses={setCourses}
          onNavigateStep={navigateStep}
          onConfirm={confirmProfileAndContinue}
          onDeleteCvData={deleteCvData}
          onBackHome={navigateHome}
          confirmBusy={confirmBusy}
          confirmError={confirmError}
          extractionNotice={liveMode ? "This profile was extracted from your uploaded CV. Review and edit it, then click Next to search matching jobs." : "Preview extraction loaded from the offline snapshot. Edit, add, or remove any item below, then click Next."}
          sampleNotice={
            intakeData || IS_DUMMY_MODE
              ? null
              : "No CV session found. Start from Step 1 to upload your file."
          }
        />
      </Suspense>
    );
  }

  if (route.view === "upload") {
    return (
      <Suspense fallback={<RouteFallback />}>
        <IntakePage
          key="upload"
          initialData={intakeData}
          onContinue={continueFromIntake}
          onBackHome={navigateHome}
          busy={liveMode && liveBusy}
          error={liveMode ? liveError : ""}
        />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<RouteFallback />}>
      <LandingPage
        onStart={() => navigateToUpload()}
        onExplore={() => {
          setExploreResume(null);
          navigateToExplore();
        }}
        onEnterWorld={navigateToWorld}
      />
    </Suspense>
  );
}
