import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  api,
  clearAuthSession,
  getAccountId,
  getUserId,
  IS_DUMMY_MODE,
  setAccountId,
  setUserId,
  storeAccessToken,
  type ApiError,
} from "../api/client";
import { CapstoneReviewModal, type CapstoneReviewResponse } from "../components/CapstoneReviewModal";
import { JobDetailDrawer } from "../components/JobDetailDrawer";
import { PlotosMark } from "../components/PlotosMark";
import { RoadmapPage } from "./RoadmapPage";
import type { JobPostingItem } from "../types/assessment";
import { safeHttpUrl } from "../utils/url";

type ApplicationStatus = "interested" | "applied" | "interview";

interface SavedJobSummary {
  id: string;
  runId: string | null;
  title: string;
  company: string;
  location: string;
  url: string;
  matchScore: number;
  applicationStatus: ApplicationStatus;
  savedAt: string | null;
}

interface SavedRoadmapSummary {
  id: string;
  jobId: string;
  skill: string | null;
  title: string;
  company: string;
  summary: string;
  runId: string | null;
  totalSteps: number;
  completedSteps: number;
  remainingHours: number;
  evidenceCount: number;
  nextStepIndex: number;
  nextStepTitle: string;
  capstoneReview?: CapstoneReviewResponse | null;
}

interface WorkspaceProfile {
  name: string;
  targetRole: string;
  studyYear: string;
  skills: { id: string; name: string; level: "Beginner" | "Intermediate" | "Advanced" }[];
}

interface WorkspaceProgress {
  totalSteps: number;
  completedSteps: number;
  remainingHours: number;
  evidenceCount: number;
  proofs?: {
    id: string;
    skill: string;
    taskTitle: string;
    url: string;
    roadmapId: string;
    jobId: string;
    capstoneReview?: CapstoneReviewResponse | null;
  }[];
}

interface NextStep {
  kind: "roadmap" | "job" | "assessment";
  title: string;
  reason: string;
  ctaLabel: string;
  roadmapId?: string;
  jobId?: string;
  skill?: string;
}

interface HistoryItem {
  id: string;
  kind: "explore" | "assessment";
  title: string;
  location: string;
  createdAt: string;
}

interface Library {
  jobs: SavedJobSummary[];
  roadmaps: SavedRoadmapSummary[];
  profile: WorkspaceProfile;
  progress: WorkspaceProgress;
  nextStep: NextStep;
  history: HistoryItem[];
}

function clearSession() {
  clearAuthSession();
  for (const store of [localStorage, sessionStorage]) {
    for (const key of Object.keys(store)) {
      if (key.startsWith("plotos:")) store.removeItem(key);
    }
  }
}

function formatShortDate(iso: string | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const STATUS_LABELS: Record<ApplicationStatus, string> = {
  interested: "Interested",
  applied: "Applied",
  interview: "Interview",
};

export function AccountPage() {
  const [account, setAccount] = useState(getAccountId());
  const [register, setRegister] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [library, setLibrary] = useState<Library | null>(null);
  const [active, setActive] = useState<{ job: JobPostingItem; skill: string; roadmapId: string } | null>(null);
  const [detailJob, setDetailJob] = useState<JobPostingItem | null>(null);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [draftTargetRole, setDraftTargetRole] = useState("");
  const [draftStudyYear, setDraftStudyYear] = useState("");
  const [draftSkills, setDraftSkills] = useState<WorkspaceProfile["skills"]>([]);
  const [newSkillName, setNewSkillName] = useState("");
  const [capstoneTarget, setCapstoneTarget] = useState<SavedRoadmapSummary | null>(null);
  const [deleteRoadmapTarget, setDeleteRoadmapTarget] = useState<SavedRoadmapSummary | null>(null);
  const [showProofs, setShowProofs] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const capstoneDeepLink = useRef(false);

  // Mira's "submit capstone" option opens /account?capstone=1 inside the world.
  // Once the library is in, jump straight to the newest saved roadmap; the
  // modal still requires the user to review and confirm.
  useEffect(() => {
    if (capstoneDeepLink.current || !library?.roadmaps.length) return;
    if (new URLSearchParams(window.location.search).get("capstone") !== "1") return;
    capstoneDeepLink.current = true;
    setCapstoneTarget(library.roadmaps[0]);
  }, [library]);

  useEffect(() => {
    if (!account) return;
    let current = true;
    api<Library>(`/users/${account}/library`)
      .then((result) => {
        if (current) setLibrary(result);
      })
      .catch((err: ApiError) => {
        if (!current) return;
        if (err.status === 401 || err.status === 403 || err.status === 404) {
          clearSession();
          setAccount(null);
        }
        setError(err.message);
      });
    return () => {
      current = false;
    };
  }, [account, refresh]);

  // OPT-026: Escape closes whichever dialog is open (never while busy).
  useEffect(() => {
    if (!editProfileOpen && !deleteRoadmapTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busy) return;
      if (deleteRoadmapTarget) setDeleteRoadmapTarget(null);
      else if (editProfileOpen) setEditProfileOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [editProfileOpen, deleteRoadmapTarget, busy]);

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<{ id: string; accessToken: string }>(
        register ? "/auth/register" : "/auth/login",
        {
          method: "POST",
          body: JSON.stringify({ email: email.trim(), password }),
        },
      );
      if (result.id !== getUserId()) clearSession();
      storeAccessToken(result.accessToken);
      setUserId(result.id);
      setAccountId(result.id);
      setAccount(result.id);
      setPassword("");
      const nextParam = new URLSearchParams(window.location.search).get("next");
      if (nextParam) {
        try {
          const nextUrl = new URL(nextParam, window.location.origin);
          if (nextUrl.origin === window.location.origin) {
            window.location.replace(nextUrl.pathname + nextUrl.search + nextUrl.hash);
          }
        } catch {
          /* ignore malformed redirect targets */
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function action(work: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (active) {
    const back = () => {
      setActive(null);
      setRefresh((n) => n + 1);
    };
    return (
      <RoadmapPage
        libraryRoadmapId={active.roadmapId || undefined}
        jobs={[active.job]}
        jobId={active.job.id}
        skillName={active.skill}
        liveMode
        onBackHome={back}
        onBackToGaps={back}
        onNavigateStep={back}
      />
    );
  }

  return (
    <div
      className="workspace-screen min-h-screen flex flex-col"
      style={{ backgroundColor: "var(--color-fog)" }}
    >
      {/* Top Navigation Bar */}
      <header
        className="sticky top-0 z-30 border-b"
        style={{
          backgroundColor: "var(--color-paper)",
          borderColor: "var(--color-mist)",
        }}
      >
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <a
            href="/"
            className="flex items-center gap-2 text-sm sm:text-base font-semibold tracking-tight rounded focus-visible:outline-2 focus-visible:outline-offset-4"
            style={{ color: "var(--color-ink)", outlineColor: "var(--color-ember)" }}
          >
            <PlotosMark />
            <span className="workspace-wordmark">plotos</span>
          </a>

          <div className="flex items-center gap-2.5">
            {account && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void action(async () => {
                    try {
                      await api("/auth/logout", { method: "POST" });
                    } catch (err) {
                      if ((err as ApiError).status !== 401) throw err;
                    }
                    clearSession();
                    window.location.replace("/");
                  })
                }
                className="text-xs font-medium px-3.5 py-2 rounded-[12px] border transition-colors cursor-pointer disabled:opacity-45"
                style={{
                  backgroundColor: "var(--color-fog)",
                  borderColor: "var(--color-mist)",
                  color: "var(--color-graphite)",
                }}
              >
                Sign out
              </button>
            )}
            {!(typeof window !== "undefined" && window.self !== window.top) && (
              <a
                href="/"
                className="text-xs font-medium px-3.5 py-2 rounded-[12px] border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  backgroundColor: "var(--color-paper)",
                  borderColor: "var(--color-mist)",
                  color: "var(--color-ink)",
                  outlineColor: "var(--color-ember)",
                }}
              >
                Back to Overview
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col justify-center py-10 sm:py-14">
        {!account ? (
          /* Unauthenticated Sign In / Create Account */
          <div className="w-full max-w-[440px] mx-auto px-5 sm:px-6 space-y-6">
            <div className="space-y-2">
              <p
                className="text-xs font-semibold uppercase tracking-[0.06em]"
                style={{ color: "var(--color-ember)" }}
              >
                Workspace Access
              </p>
              <h1
                className="text-3xl sm:text-4xl font-semibold leading-[1.12]"
                style={{ color: "var(--color-ink)", letterSpacing: "-0.025em" }}
              >
                {register ? "Create your account" : "Sign in to Plotos"}
              </h1>
              <p className="text-sm leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                {register
                  ? "Save your bookmarked job postings and skill roadmaps across sessions."
                  : "Access your saved job postings, gap analyses, and learning roadmaps."}
              </p>
            </div>

            <section
              className="rounded-[12px] overflow-hidden border"
              style={{
                backgroundColor: "var(--color-paper)",
                borderColor: "var(--color-mist)",
              }}
            >
              {/* Segmented Mode Switcher */}
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="grid grid-cols-2 p-1.5 gap-1.5 border-b"
                style={{
                  backgroundColor: "var(--color-fog)",
                  borderColor: "var(--color-mist)",
                }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={!register}
                  disabled={busy}
                  onClick={() => {
                    setRegister(false);
                    setError("");
                  }}
                  className="py-2 rounded-[8px] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: !register ? "var(--color-carbon)" : "transparent",
                    color: !register ? "var(--color-on-action)" : "var(--color-graphite)",
                  }}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={register}
                  disabled={busy}
                  onClick={() => {
                    setRegister(true);
                    setError("");
                  }}
                  className="py-2 rounded-[8px] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: register ? "var(--color-carbon)" : "transparent",
                    color: register ? "var(--color-on-action)" : "var(--color-graphite)",
                  }}
                >
                  Create account
                </button>
              </div>

              <form onSubmit={authenticate} className="p-6 sm:p-7 space-y-5">
                {IS_DUMMY_MODE && (
                  <div
                    role="status"
                    className="rounded-[10px] px-3.5 py-2.5 border text-xs leading-relaxed"
                    style={{
                      backgroundColor: "var(--color-warning-50)",
                      borderColor: "var(--color-warning-100)",
                      color: "var(--color-warning)",
                    }}
                  >
                    Preview mode is active (<code>VITE_ENABLE_LIVE_API=false</code>). Run Vite without <code>--mode dummy</code> to sign in against the backend.
                  </div>
                )}
                {error && (
                  <div
                    role="alert"
                    className="rounded-[10px] px-3.5 py-2.5 border text-xs font-medium leading-relaxed"
                    style={{
                      backgroundColor: "var(--color-danger-50)",
                      borderColor: "var(--color-danger-100)",
                      color: "var(--color-danger)",
                    }}
                  >
                    {error}
                  </div>
                )}

                <div className="space-y-2">
                  <label
                    htmlFor="auth-email"
                    className="block text-sm font-semibold"
                    style={{ color: "var(--color-ink)" }}
                  >
                    Email address
                  </label>
                  <input
                    id="auth-email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    maxLength={254}
                    disabled={busy}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@university.edu"
                    className="w-full rounded-[12px] px-3.5 py-2.5 text-sm border focus:outline-none focus:border-[var(--color-ember)] disabled:opacity-60"
                    style={{
                      backgroundColor: "var(--color-fog)",
                      borderColor: "var(--color-mist)",
                      color: "var(--color-ink)",
                    }}
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="auth-password"
                      className="block text-sm font-semibold"
                      style={{ color: "var(--color-ink)" }}
                    >
                      Password
                    </label>
                    {register && (
                      <span className="text-xs" style={{ color: "var(--color-pewter)" }}>
                        10+ characters
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="auth-password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={10}
                      maxLength={256}
                      disabled={busy}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete={register ? "new-password" : "current-password"}
                      placeholder="Enter your password"
                      className="w-full rounded-[12px] pl-3.5 pr-16 py-2.5 text-sm border focus:outline-none focus:border-[var(--color-ember)] disabled:opacity-60"
                      style={{
                        backgroundColor: "var(--color-fog)",
                        borderColor: "var(--color-mist)",
                        color: "var(--color-ink)",
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-2 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-[8px] text-xs font-medium cursor-pointer"
                      style={{ color: "var(--color-pewter)" }}
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy || !email.trim() || password.length < 10}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-[12px] border transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  style={{
                    backgroundColor: "var(--color-action)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-on-action)",
                  }}
                >
                  {busy ? (
                    <>
                      <span
                        className="inline-block w-3.5 h-3.5 border-2 border-transparent border-t-current rounded-full animate-spin"
                        aria-hidden="true"
                      />
                      <span>{register ? "Creating account…" : "Signing in…"}</span>
                    </>
                  ) : (
                    <span>{register ? "Create account" : "Sign in"}</span>
                  )}
                </button>
              </form>
            </section>
          </div>
        ) : (
          /* Authenticated Workspace */
          <div className="w-full max-w-[1060px] mx-auto px-5 sm:px-8 space-y-6 self-start">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-1.5">
                <p
                  className="text-xs font-semibold uppercase tracking-[0.06em]"
                  style={{ color: "var(--color-ember)" }}
                >
                  Account · Saved Library
                </p>
                <h1
                  className="text-3xl sm:text-4xl font-semibold leading-[1.12]"
                  style={{ color: "var(--color-ink)", letterSpacing: "-0.025em" }}
                >
                  My workspace
                </h1>
                <p className="text-sm leading-relaxed max-w-[60ch]" style={{ color: "var(--color-graphite)" }}>
                  Resume a saved learning roadmap or open any job posting you bookmarked.
                </p>
              </div>

              {(!library || library.nextStep.kind !== "assessment") && (
                <a
                  href="/live"
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-[12px] border transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: "var(--color-action)",
                    borderColor: "var(--color-mist)",
                    color: "var(--color-on-action)",
                  }}
                >
                  <span>Start new assessment</span>
                  <span aria-hidden="true">→</span>
                </a>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-[12px] px-4 py-3 border flex flex-wrap items-center justify-between gap-3 text-xs font-medium"
                style={{
                  backgroundColor: "var(--color-danger-50)",
                  borderColor: "var(--color-danger-100)",
                  color: "var(--color-danger)",
                }}
              >
                <span>{error}</span>
                {!library && (
                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setRefresh((n) => n + 1);
                    }}
                    className="underline underline-offset-2 font-semibold cursor-pointer"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            {!library && !error ? (
              <div className="space-y-6" role="status" aria-label="Loading workspace">
                <div className="h-24 w-full rounded-[12px] border animate-pulse" style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }} />
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {[0, 1, 2].map((idx) => (
                    <div key={idx} className="h-32 rounded-[12px] border animate-pulse" style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }} />
                  ))}
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {[0, 1].map((idx) => (
                    <div key={idx} className="h-48 rounded-[12px] border animate-pulse" style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }} />
                  ))}
                </div>
              </div>
            ) : !library ? null : (
              <div className="space-y-6">
                {/* 2. Next Step */}
                <section
                  aria-label="Next step"
                  className="rounded-[12px] p-5 border flex flex-wrap items-center justify-between gap-4"
                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                >
                  <div className="space-y-1 min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-ember)" }}>
                      Next step
                    </p>
                    <h2 className="text-base sm:text-lg font-semibold leading-snug" style={{ color: "var(--color-ink)" }}>
                      {library.nextStep.title}
                    </h2>
                    <p className="text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                      {library.nextStep.reason}
                    </p>
                  </div>

                  {library.nextStep.kind === "roadmap" && library.nextStep.roadmapId && library.nextStep.jobId ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void action(async () => {
                          const job = await api<JobPostingItem>(`/jobs/${library.nextStep.jobId}`);
                          setActive({
                            job,
                            skill: library.nextStep.skill || job.title,
                            roadmapId: library.nextStep.roadmapId!,
                          });
                        })
                      }
                      className="btn-glass-primary shrink-0 px-5 py-2.5 text-xs sm:text-sm font-semibold rounded-[12px] cursor-pointer disabled:opacity-45"
                    >
                      {library.nextStep.ctaLabel}
                    </button>
                  ) : library.nextStep.kind === "job" && library.nextStep.jobId ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void action(async () => {
                          const job = await api<JobPostingItem>(`/jobs/${library.nextStep.jobId}`);
                          setDetailJob(job);
                        })
                      }
                      className="btn-glass-primary shrink-0 px-5 py-2.5 text-xs sm:text-sm font-semibold rounded-[12px] cursor-pointer disabled:opacity-45"
                    >
                      {library.nextStep.ctaLabel}
                    </button>
                  ) : (
                    <a
                      href="/live"
                      className="btn-glass-primary shrink-0 px-5 py-2.5 text-xs sm:text-sm font-semibold rounded-[12px]"
                    >
                      {library.nextStep.ctaLabel}
                    </a>
                  )}
                </section>

                {/* 3, 4, 5. Three-Card Summary Row: Profile, Learning Progress, Jobs */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
                  {/* 3. My Profile */}
                  <section
                    className="rounded-[12px] p-5 border flex flex-col justify-between gap-3"
                    style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-pewter)" }}>
                          My profile
                        </h2>
                        <button
                          type="button"
                          onClick={() => {
                            setDraftTargetRole(library.profile.targetRole);
                            setDraftStudyYear(library.profile.studyYear);
                            setDraftSkills(library.profile.skills.map((s) => ({ ...s })));
                            setEditProfileOpen(true);
                          }}
                          className="text-xs font-semibold underline underline-offset-2 cursor-pointer"
                          style={{ color: "var(--color-ember)" }}
                        >
                          Edit
                        </button>
                      </div>

                      {library.profile.skills.length === 0 && !library.profile.targetRole ? (
                        <div className="space-y-2">
                          <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                            No confirmed profile yet.
                          </p>
                          <a
                            href="/upload?live=true"
                            className="inline-flex items-center gap-1 text-xs font-semibold underline underline-offset-2"
                            style={{ color: "var(--color-ember)" }}
                          >
                            Upload CV →
                          </a>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div>
                            <p className="text-sm font-semibold truncate" style={{ color: "var(--color-ink)" }}>
                              {library.profile.targetRole || "Target role not set"}
                            </p>
                            {library.profile.studyYear && (
                              <p className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                                {library.profile.studyYear}
                              </p>
                            )}
                          </div>
                          {library.profile.skills.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {library.profile.skills.slice(0, 4).map((sk) => (
                                <span
                                  key={sk.id || sk.name}
                                  className="inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 text-[11px]"
                                  style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                                >
                                  <span>{sk.name}</span>
                                  <span style={{ color: "var(--color-pewter)" }}>· {sk.level}</span>
                                </span>
                              ))}
                              {library.profile.skills.length > 4 && (
                                <span className="text-[11px] self-center" style={{ color: "var(--color-pewter)" }}>
                                  +{library.profile.skills.length - 4} more
                                </span>
                              )}
                            </div>
                          ) : (
                            <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                              Upload CV to confirm skills
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </section>

                  {/* 4. Learning Progress */}
                  <section
                    className="rounded-[12px] p-5 border flex flex-col justify-between gap-3"
                    style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                  >
                    <div className="space-y-2.5">
                      <h2 className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-pewter)" }}>
                        Learning progress
                      </h2>
                      {library.progress.totalSteps === 0 ? (
                        <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                          No roadmap yet
                        </p>
                      ) : (
                        <>
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-xl font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>
                              {library.progress.completedSteps}/{library.progress.totalSteps} steps
                            </span>
                            <span className="text-[11px] tabular-nums" style={{ color: "var(--color-pewter)" }}>
                              {library.progress.remainingHours}h left (AI estimate)
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full overflow-hidden" style={{ backgroundColor: "var(--color-fog)" }}>
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${Math.round((library.progress.completedSteps / Math.max(library.progress.totalSteps, 1)) * 100)}%`,
                                backgroundColor: "var(--color-positive)",
                              }}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs tabular-nums" style={{ color: "var(--color-graphite)" }}>
                              {library.progress.evidenceCount} project {library.progress.evidenceCount === 1 ? "proof" : "proofs"} attached
                            </p>
                            {(library.progress.proofs?.length ?? 0) > 0 && (
                              <button
                                type="button"
                                onClick={() => setShowProofs((prev) => !prev)}
                                className="text-xs font-medium cursor-pointer hover:underline underline-offset-2"
                                style={{ color: "var(--color-ember)" }}
                              >
                                {showProofs ? "Hide ↑" : "View ↓"}
                              </button>
                            )}
                          </div>
                          {showProofs && (library.progress.proofs?.length ?? 0) > 0 && (
                            <ul className="space-y-1.5 pt-1.5 border-t" style={{ borderColor: "var(--color-mist)" }}>
                              {library.progress.proofs!.map((proof) => (
                                <li
                                  key={proof.id}
                                  className="flex items-center justify-between gap-2 text-xs rounded-[8px] px-2.5 py-1.5"
                                  style={{ backgroundColor: "var(--color-surface)" }}
                                >
                                  <div className="min-w-0">
                                    <p className="font-medium truncate" style={{ color: "var(--color-ink)" }}>
                                      {proof.taskTitle}
                                    </p>
                                    <p className="text-[11px] truncate" style={{ color: "var(--color-pewter)" }}>
                                      {proof.skill}
                                    </p>
                                  </div>
                                  <div className="shrink-0 flex items-center gap-2">
                                    {proof.url ? (
                                      <a
                                        href={safeHttpUrl(proof.url)}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="text-[11px] font-medium hover:underline underline-offset-2"
                                        style={{ color: "var(--color-ember)" }}
                                      >
                                        Open ↗
                                      </a>
                                    ) : (
                                      <span className="text-[11px]" style={{ color: "var(--color-positive)" }}>
                                        Verified
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => {
                                        const matchedPlan = library.roadmaps.find((r) => r.id === proof.roadmapId);
                                        setCapstoneTarget(
                                          matchedPlan ?? {
                                            id: proof.roadmapId,
                                            jobId: proof.jobId,
                                            skill: proof.skill,
                                            title: proof.taskTitle,
                                            company: "",
                                            summary: "",
                                            runId: null,
                                            totalSteps: 0,
                                            completedSteps: 0,
                                            remainingHours: 0,
                                            evidenceCount: 1,
                                            nextStepIndex: 1,
                                            nextStepTitle: proof.taskTitle,
                                            capstoneReview: proof.capstoneReview ?? null,
                                          },
                                        );
                                      }}
                                      className="text-[11px] font-medium cursor-pointer hover:underline underline-offset-2 disabled:opacity-45"
                                      style={{ color: "var(--color-ink)" }}
                                    >
                                      View review →
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        void action(async () => {
                                          const job = await api<JobPostingItem>(`/jobs/${proof.jobId}`);
                                          setActive({
                                            job,
                                            skill: proof.skill,
                                            roadmapId: proof.roadmapId,
                                          });
                                        })
                                      }
                                      className="text-[11px] font-medium cursor-pointer hover:underline underline-offset-2 disabled:opacity-45"
                                      style={{ color: "var(--color-pewter)" }}
                                    >
                                      Roadmap →
                                    </button>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </>
                      )}
                    </div>
                  </section>

                  {/* 5. Jobs Summary (click scrolls to Saved jobs) */}
                  <button
                    type="button"
                    onClick={() => document.getElementById("saved-jobs")?.scrollIntoView({ behavior: "smooth", block: "start" })}
                    className="rounded-[12px] p-5 border text-left flex flex-col justify-between gap-3 cursor-pointer transition-colors hover:border-[var(--color-ember)]"
                    style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                  >
                    <div className="space-y-2.5 w-full">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-pewter)" }}>
                          Jobs
                        </h2>
                        {library.jobs.length > 0 && (
                          <span className="text-xs font-medium" style={{ color: "var(--color-ember)" }}>
                            View ↓
                          </span>
                        )}
                      </div>
                      {library.jobs.length === 0 ? (
                        <p className="text-xs" style={{ color: "var(--color-graphite)" }}>
                          Bookmark a job first
                        </p>
                      ) : (
                        <div className="space-y-1">
                          <p className="text-xl font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>
                            {library.jobs.length} saved
                          </p>
                          <p className="text-xs tabular-nums" style={{ color: "var(--color-graphite)" }}>
                            {library.jobs.filter((j) => j.applicationStatus === "applied").length} applied ·{" "}
                            {library.jobs.filter((j) => j.applicationStatus === "interview").length} interview
                          </p>
                        </div>
                      )}
                    </div>
                  </button>
                </div>

                {/* 6 & 7. Saved Jobs & Saved Roadmaps */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                  {/* 6. Saved Jobs */}
                  <section
                    id="saved-jobs"
                    className="rounded-[12px] p-6 border space-y-4"
                    style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-lg font-semibold" style={{ color: "var(--color-ink)" }}>
                        Saved jobs
                      </h2>
                      <span
                        className="text-xs font-semibold px-2.5 py-0.5 rounded-[6px] tabular-nums"
                        style={{ backgroundColor: "var(--color-fog)", color: "var(--color-graphite)" }}
                      >
                        {library.jobs.length}
                      </span>
                    </div>

                    {!library.jobs.length ? (
                      <div
                        className="rounded-[10px] p-5 border text-xs leading-relaxed space-y-1.5"
                        style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}
                      >
                        <p className="font-semibold" style={{ color: "var(--color-ink)" }}>
                          Bookmark a job first
                        </p>
                        <p>Run an assessment and bookmark job postings to track your applications here.</p>
                      </div>
                    ) : (
                      <ul className="space-y-3">
                        {library.jobs.map((job) => (
                          <li
                            key={job.id}
                            className="rounded-[10px] p-4 border space-y-3"
                            style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)" }}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-sm font-semibold truncate" style={{ color: "var(--color-ink)" }}>
                                  {job.title}
                                </p>
                                <p className="text-xs truncate" style={{ color: "var(--color-graphite)" }}>
                                  {job.company}
                                  {job.location ? ` · ${job.location}` : ""}
                                  {job.savedAt ? ` · Saved ${formatShortDate(job.savedAt)}` : ""}
                                </p>
                              </div>
                              <span
                                className="shrink-0 text-xs font-semibold tabular-nums px-2 py-0.5 rounded-[6px] border"
                                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                              >
                                {job.matchScore}%
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <select
                                aria-label={`Application status for ${job.title}`}
                                value={job.applicationStatus}
                                disabled={busy}
                                onChange={(e) => {
                                  const nextStatus = e.target.value as ApplicationStatus;
                                  void action(async () => {
                                    await api(`/users/${account}/saved-jobs/${job.id}/status`, {
                                      method: "PATCH",
                                      body: JSON.stringify({ status: nextStatus }),
                                    });
                                    setRefresh((n) => n + 1);
                                  });
                                }}
                                className="rounded-[8px] border px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                              >
                                {(["interested", "applied", "interview"] as const).map((st) => (
                                  <option key={st} value={st}>
                                    {STATUS_LABELS[st]}
                                  </option>
                                ))}
                              </select>

                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void action(async () => {
                                      const fullJob = await api<JobPostingItem>(`/jobs/${job.id}`);
                                      setDetailJob(fullJob);
                                    })
                                  }
                                  className="text-xs font-medium px-2.5 py-1.5 rounded-[8px] border cursor-pointer"
                                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                                >
                                  Detail
                                </button>
                                <a
                                  href={safeHttpUrl(job.url)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-xs font-semibold px-2.5 py-1.5 rounded-[8px] border"
                                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ember)" }}
                                >
                                  Apply ↗
                                </a>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void action(async () => {
                                      await api(`/users/${account}/saved-jobs/${job.id}`, { method: "DELETE" });
                                      setRefresh((n) => n + 1);
                                    })
                                  }
                                  className="text-xs font-medium px-2 py-1.5 cursor-pointer hover:underline underline-offset-2"
                                  style={{ color: "var(--color-pewter)" }}
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  {/* 7. Saved Roadmaps */}
                  <section
                    className="rounded-[12px] p-6 border space-y-4"
                    style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-lg font-semibold" style={{ color: "var(--color-ink)" }}>
                        Saved roadmaps
                      </h2>
                      <span
                        className="text-xs font-semibold px-2.5 py-0.5 rounded-[6px] tabular-nums"
                        style={{ backgroundColor: "var(--color-fog)", color: "var(--color-graphite)" }}
                      >
                        {library.roadmaps.length}
                      </span>
                    </div>

                    {!library.roadmaps.length ? (
                      <div
                        className="rounded-[10px] p-5 border text-xs leading-relaxed space-y-1.5"
                        style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}
                      >
                        <p className="font-semibold" style={{ color: "var(--color-ink)" }}>
                          No roadmap yet
                        </p>
                        <p>Pick a skill gap in Step 04, open its skill tree in Step 05, and click Save roadmap.</p>
                      </div>
                    ) : (
                      <ul className="space-y-3">
                        {library.roadmaps.map((plan) => {
                          const rmPct = Math.round((plan.completedSteps / Math.max(plan.totalSteps, 1)) * 100);
                          return (
                            <li
                              key={plan.id}
                              className="rounded-[10px] p-4 border space-y-3"
                              style={{ backgroundColor: "var(--color-warm-fog)", borderColor: "var(--color-mist)" }}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 space-y-0.5">
                                  <p className="text-sm font-semibold truncate" style={{ color: "var(--color-ink)" }}>
                                    {plan.skill || plan.title}
                                  </p>
                                  <p className="text-xs truncate" style={{ color: "var(--color-graphite)" }}>
                                    {plan.title}{plan.company ? ` · ${plan.company}` : ""}
                                  </p>
                                </div>
                                <span className="text-xs font-semibold tabular-nums shrink-0" style={{ color: "var(--color-ink)" }}>
                                  {plan.completedSteps}/{plan.totalSteps}
                                </span>
                              </div>

                              <div className="h-1.5 w-full rounded-full overflow-hidden" style={{ backgroundColor: "var(--color-fog)" }}>
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{ width: `${rmPct}%`, backgroundColor: "var(--color-positive)" }}
                                />
                              </div>

                              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void action(async () => {
                                      const job = await api<JobPostingItem>(`/jobs/${plan.jobId}`);
                                      setActive({
                                        job,
                                        skill: plan.skill || plan.title,
                                        roadmapId: plan.id,
                                      });
                                    })
                                  }
                                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-1.5 rounded-[10px] border cursor-pointer disabled:opacity-45"
                                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                                >
                                  <span>Continue</span>
                                  <span aria-hidden="true">→</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setCapstoneTarget(plan)}
                                  className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-[10px] border cursor-pointer disabled:opacity-45"
                                  style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ember)" }}
                                >
                                  {plan.capstoneReview ? "View review" : "Review capstone"}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setDeleteRoadmapTarget(plan)}
                                  className="ml-auto text-xs font-medium px-2 py-1.5 cursor-pointer hover:underline underline-offset-2 disabled:opacity-45"
                                  style={{ color: "var(--color-danger)" }}
                                >
                                  Remove
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                </div>

                {/* 8. History (hidden when empty, max 3 newest) */}
                {library.history.length > 0 && (
                  <section
                    className="rounded-[12px] p-5 border space-y-3"
                    style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
                  >
                    <h2 className="text-xs font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--color-pewter)" }}>
                      Recent history
                    </h2>
                    <div className="divide-y divide-[var(--color-fog)]">
                      {library.history.slice(0, 3).map((item) => (
                        <div key={`${item.kind}-${item.id}`} className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-medium truncate" style={{ color: "var(--color-ink)" }}>
                              {item.title}
                            </p>
                            <p className="text-[11px]" style={{ color: "var(--color-pewter)" }}>
                              {item.location}
                              {item.createdAt ? ` · ${formatShortDate(item.createdAt)}` : ""}
                            </p>
                          </div>
                          <a
                            href={item.kind === "explore" ? `/explore?runId=${encodeURIComponent(item.id)}` : `/jobs?runId=${encodeURIComponent(item.id)}`}
                            className="shrink-0 text-xs font-semibold px-3 py-1.5 rounded-[8px] border"
                            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                          >
                            Open →
                          </a>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Job Detail Drawer (from Saved jobs Detail button) */}
      <JobDetailDrawer
        job={detailJob}
        open={Boolean(detailJob)}
        onClose={() => setDetailJob(null)}
        isSaved={Boolean(detailJob && library?.jobs.some((j) => j.id === detailJob.id))}
        onOpenRoadmap={(_jobId, skill) => {
          const target = detailJob;
          setDetailJob(null);
          if (target) {
            setActive({ job: target, skill, roadmapId: "" });
          }
        }}
      />

      {/* Edit Profile Modal */}
      {editProfileOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-profile-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditProfileOpen(false);
          }}
        >
          <div
            className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-[16px] border p-6 space-y-5 shadow-xl"
            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 id="edit-profile-title" className="text-lg font-semibold" style={{ color: "var(--color-ink)" }}>
                Edit profile
              </h2>
              <button
                type="button"
                onClick={() => setEditProfileOpen(false)}
                className="text-xs font-medium px-2.5 py-1 rounded-[8px] border cursor-pointer"
                style={{ borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: "var(--color-graphite)" }}>
                  Target role
                </label>
                <input
                  type="text"
                  value={draftTargetRole}
                  onChange={(e) => setDraftTargetRole(e.target.value)}
                  placeholder="e.g. Data Analyst"
                  className="w-full rounded-[10px] border px-3 py-2 text-xs"
                  style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1" style={{ color: "var(--color-graphite)" }}>
                  Study year / status
                </label>
                <input
                  type="text"
                  value={draftStudyYear}
                  onChange={(e) => setDraftStudyYear(e.target.value)}
                  placeholder="e.g. Year 3"
                  className="w-full rounded-[10px] border px-3 py-2 text-xs"
                  style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <p className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                Confirmed skills
              </p>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {draftSkills.map((sk, idx) => (
                  <div key={`${sk.name}-${idx}`} className="flex items-center gap-2">
                    <span className="flex-1 text-xs font-medium truncate" style={{ color: "var(--color-ink)" }}>
                      {sk.name}
                    </span>
                    <select
                      value={sk.level}
                      onChange={(e) => {
                        const lvl = e.target.value as "Beginner" | "Intermediate" | "Advanced";
                        setDraftSkills((prev) => prev.map((item, i) => (i === idx ? { ...item, level: lvl } : item)));
                      }}
                      className="rounded-[8px] border px-2 py-1 text-xs"
                      style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
                    >
                      <option value="Beginner">Beginner</option>
                      <option value="Intermediate">Intermediate</option>
                      <option value="Advanced">Advanced</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setDraftSkills((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-xs px-2 py-1 cursor-pointer"
                      style={{ color: "var(--color-pewter)" }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={newSkillName}
                  onChange={(e) => setNewSkillName(e.target.value)}
                  placeholder="Add a skill (e.g. SQL)"
                  className="flex-1 rounded-[10px] border px-3 py-1.5 text-xs"
                  style={{ borderColor: "var(--color-mist)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
                />
                <button
                  type="button"
                  onClick={() => {
                    const name = newSkillName.trim();
                    if (!name) return;
                    setDraftSkills((prev) => [...prev, { id: `new-${Date.now()}`, name, level: "Beginner" }]);
                    setNewSkillName("");
                  }}
                  className="rounded-[10px] border px-3 py-1.5 text-xs font-semibold cursor-pointer"
                  style={{ borderColor: "var(--color-mist)", color: "var(--color-ink)" }}
                >
                  Add
                </button>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: "var(--color-fog)" }}>
              <button
                type="button"
                onClick={() => setEditProfileOpen(false)}
                className="rounded-[10px] border px-4 py-2 text-xs font-medium cursor-pointer"
                style={{ borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void action(async () => {
                    await api(`/users/${account}/profile`, {
                      method: "PATCH",
                      body: JSON.stringify({
                        targetRole: draftTargetRole,
                        studyYear: draftStudyYear,
                        skills: draftSkills.map((s) => ({ name: s.name, level: s.level })),
                      }),
                    });
                    setEditProfileOpen(false);
                    setRefresh((n) => n + 1);
                  })
                }
                className="btn-glass-primary rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-45"
              >
                Save profile
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Saved Roadmap Confirmation Modal */}
      {deleteRoadmapTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-roadmap-title"
          onClick={(e) => {
            if (!busy && e.target === e.currentTarget) setDeleteRoadmapTarget(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-[16px] border p-6 space-y-4 shadow-xl"
            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-mist)" }}
          >
            <div className="space-y-1.5">
              <p
                className="text-[11px] font-semibold uppercase tracking-[0.06em]"
                style={{ color: "var(--color-danger)" }}
              >
                Confirm removal
              </p>
              <h2
                id="delete-roadmap-title"
                className="text-lg font-semibold leading-snug"
                style={{ color: "var(--color-ink)" }}
              >
                Delete saved roadmap for {deleteRoadmapTarget.skill || deleteRoadmapTarget.title}?
              </h2>
              <p className="text-xs leading-relaxed" style={{ color: "var(--color-graphite)" }}>
                This will permanently remove the{" "}
                <strong style={{ color: "var(--color-ink)" }}>
                  {deleteRoadmapTarget.title}
                  {deleteRoadmapTarget.company ? ` · ${deleteRoadmapTarget.company}` : ""}
                </strong>{" "}
                roadmap along with its {deleteRoadmapTarget.totalSteps} step(s), notes, and completed progress.
              </p>
            </div>

            <div
              className="flex items-center justify-end gap-2 pt-3 border-t"
              style={{ borderColor: "var(--color-fog)" }}
            >
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteRoadmapTarget(null)}
                className="rounded-[10px] border px-4 py-2 text-xs font-medium cursor-pointer disabled:opacity-45"
                style={{ borderColor: "var(--color-mist)", color: "var(--color-graphite)" }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const target = deleteRoadmapTarget;
                  void action(async () => {
                    await api(`/users/${account}/roadmaps/${target.id}`, { method: "DELETE" });
                    setDeleteRoadmapTarget(null);
                    setRefresh((n) => n + 1);
                  });
                }}
                className="rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-45"
                style={{
                  backgroundColor: "var(--color-danger)",
                  color: "#FFFFFF",
                }}
              >
                {busy ? "Deleting…" : "Delete roadmap"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Capstone Reviewer (Screen 1 & Screen 2) */}
      {capstoneTarget && (
        <CapstoneReviewModal
          open={Boolean(capstoneTarget)}
          roadmapId={capstoneTarget.id}
          skillName={capstoneTarget.skill || capstoneTarget.title}
          backLabel="Back to My workspace"
          initialReview={capstoneTarget.capstoneReview ?? null}
          onClose={() => setCapstoneTarget(null)}
          onConfirmed={() => {
            setRefresh((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
