/**
 * Shared portal + resume logic for the Plotos 3D campus.
 *
 * The 3D world (TES3D) is embedded in an iframe. It asks the host React app to
 * open a portal, and the host decides which product route the visitor resumes.
 */

export type PortalKey = "academy" | "explore" | "hub" | "sharewall";

export interface PortalDefinition {
  key: PortalKey;
  label: string;
  shortLabel: string;
  description: string;
  route: string;
  accent: string;
}

export const PORTALS: Record<PortalKey, PortalDefinition> = {
  academy: {
    key: "academy",
    label: "Career Academy",
    shortLabel: "Workspace",
    description:
      "Open your workspace: saved roles, assessment progress, and the next useful step in one place.",
    route: "/account",
    accent: "#7c5cff",
  },
  explore: {
    key: "explore",
    label: "Explore Pavilion",
    shortLabel: "Explore",
    description:
      "Browse career deep dives, compare role families, and see what the market asks for before you commit.",
    route: "/explore",
    accent: "#2fb8a6",
  },
  hub: {
    key: "hub",
    label: "Plotos Hub",
    shortLabel: "Intake",
    description:
      "Run the evidence-based skill assessment, compare real postings, inspect gaps, and build a focused roadmap.",
    route: "/upload?live=true",
    accent: "#e38b4d",
  },
  sharewall: {
    key: "sharewall",
    label: "Share Wall",
    shortLabel: "Share",
    description:
      "Post your profile to the Plotos wall and browse other builders — name, headline, university, skills, links and achievements.",
    route: "/sharewall",
    accent: "#8b6ce0",
  },
};

export const PORTAL_KEYS: PortalKey[] = ["academy", "explore", "hub", "sharewall"];

export const LAST_STEP_KEY = "plotos:lastStep";
export const LAST_PATH_KEY = "plotos:lastPath";
export const MAX_STEP_KEY = "plotos:maxStep";

export interface PersistedLiveSessionLike {
  version?: number;
  intakeData?: unknown;
  backendJobs?: unknown[] | null;
  selectedJobId?: string;
  roadmapJobId?: string;
  roadmapSkill?: string;
  cvName?: string;
}

export interface WorldResumeState {
  lastStep: number;
  lastPath: string;
  resumePath: string;
  resumeLabel: string;
  completedAssessment: boolean;
  targetRole: string;
}

function safeSession(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function safeLocal(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readLiveSession(): PersistedLiveSessionLike {
  const session = safeSession();
  if (!session) return {};
  try {
    return JSON.parse(session.getItem("plotos:liveAssessment") ?? "{}") as PersistedLiveSessionLike;
  } catch {
    return {};
  }
}

export function readLastStep(): number {
  const session = safeSession();
  const raw = session?.getItem(LAST_STEP_KEY) ?? "0";
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 5) : 0;
}

export function readMaxStep(): number {
  const session = safeSession();
  const raw = session?.getItem(MAX_STEP_KEY) ?? "0";
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 5) : 0;
}

export function recordReachedStep(step: number, path: string): void {
  if (step < 1 || step > 5) return;
  const session = safeSession();
  try {
    // Step progress is intentionally session-only: a reload or a new tab starts
    // fresh instead of resurrecting a half-finished assessment.
    session?.setItem(LAST_STEP_KEY, String(step));
    session?.setItem(LAST_PATH_KEY, path);
    const prevMax = readMaxStep();
    if (step > prevMax) {
      session?.setItem(MAX_STEP_KEY, String(step));
    }
  } catch {
    // Resume metadata is best-effort; never break navigation for it.
  }
}

export function stepForView(view: string): number {
  switch (view) {
    case "upload":
      return 1;
    case "confirm":
      return 2;
    case "jobs":
      return 3;
    case "gaps":
      return 4;
    case "roadmap":
      return 5;
    default:
      return 0;
  }
}

/**
 * Derive a route the Academy can safely resume to. Only routes whose required
 * state still exists in this browser session are returned, so a stale step
 * never lands the visitor on an empty screen.
 */
export function deriveAcademyResumePath(): string {
  const session = safeSession();
  const saved = readLiveSession();
  const lastStep = readLastStep();
  const lastPath = session?.getItem(LAST_PATH_KEY) ?? "";

  if (saved.roadmapJobId && saved.roadmapSkill) {
    return `/roadmap?jobId=${encodeURIComponent(saved.roadmapJobId)}&skill=${encodeURIComponent(saved.roadmapSkill)}`;
  }

  if (
    lastStep >= 4 &&
    saved.selectedJobId &&
    (saved.backendJobs?.length || lastPath.startsWith("/gaps"))
  ) {
    // Gaps can rebuild the selected job from the persisted session.
    return "/gaps";
  }

  if (lastPath.startsWith("/jobs") || lastStep >= 3) {
    const storedRunId = session?.getItem("plotos:runId");
    if (saved.backendJobs?.length || saved.intakeData || storedRunId) {
      return "/jobs";
    }
  }

  if (lastPath.startsWith("/confirm") || lastStep >= 2) {
    if (saved.intakeData || saved.cvName) {
      return "/confirm";
    }
  }

  return "/upload?live=true";
}

export function readWorldResumeState(): WorldResumeState {
  const session = safeSession();
  const saved = readLiveSession();
  const lastStep = readLastStep();
  const resumePath = deriveAcademyResumePath();
  const targetRole =
    (saved.intakeData as { targetRole?: string } | undefined)?.targetRole?.trim() ||
    safeLocal()?.getItem("plotos:targetRole") ||
    "";
  const labels: Record<number, string> = {
    1: "Step 1 · Upload CV",
    2: "Step 2 · Confirm profile",
    3: "Step 3 · Ranked jobs",
    4: "Step 4 · Skill gaps",
    5: "Step 5 · Roadmap",
  };

  return {
    lastStep,
    lastPath: session?.getItem(LAST_PATH_KEY) ?? "",
    resumePath,
    resumeLabel: labels[lastStep] ?? "Start at Step 1 · Upload CV",
    completedAssessment: Boolean(resumePath.startsWith("/gaps") || resumePath.startsWith("/roadmap")),
    targetRole,
  };
}
