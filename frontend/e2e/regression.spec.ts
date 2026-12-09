import { test, expect, type Page, type Route } from "@playwright/test";

/**
 * Layer 1 - deterministic regression E2E.
 *
 * Nothing here touches the real backend, an LLM or a search provider. Every
 * `/api/**` call is fulfilled by the mock router below, so the whole suite is
 * fast and repeatable. These tests assert real user-visible outcomes (not
 * console logs), so a broken selector or state transition fails the run.
 */

const USER_ID = "user-e2e";
const RUN_ID = "run-e2e";
const EXPLORE_ID = "explore-e2e";
const TOKEN = "e2e-token";

const JOB = {
  id: "job-e2e-1",
  roleFamily: "ai-engineer",
  title: "Senior AI Engineer",
  company: "Example Labs",
  location: "Kuala Lumpur",
  searchLocation: "Malaysia",
  employmentType: "Full time",
  workMode: "Hybrid",
  salaryRange: "RM 8,000 - RM 12,000 / month",
  postedAgo: "1d ago",
  source: "Example Jobs",
  dateFound: "08 Dec 2026",
  postingDate: "2026-12-07",
  description: "Build and ship production AI agents.",
  originalUrl: "https://example.com/jobs/senior-ai-engineer",
  matchScore: 82,
  validationStatus: "Verified active",
  matchedSkills: ["Python"],
  missingSkills: ["Docker", "FastAPI"],
  unconfirmedSkills: ["SQL"],
  experienceNote: "2+ years building production ML services",
  evidenceLevel: "full",
  sourceEngine: "serpapi",
  companyRating: 4.5,
  platformTags: ["Full time", "Hybrid"],
  retrievedAt: "2026-12-08T08:00:00Z",
  isOlder: false,
};

const JOBS_RESPONSE = {
  runId: RUN_ID,
  result: {
    provider: "Example Jobs",
    searchLocation: "Malaysia",
    searchedAt: "08 Dec 2026",
    validPostings: 1,
    jobCount: 1,
    roleFamily: "ai-engineer",
    roleLabel: "AI Engineer",
    byFixture: false,
    validator: { confidence: "High", warnings: [] },
    demand: [
      { skill: "Python", demandPct: 90, listingCount: 9 },
      { skill: "Docker", demandPct: 55, listingCount: 6 },
      { skill: "SQL", demandPct: 45, listingCount: 5 },
    ],
  },
  jobs: [JOB],
};

const GAPS_RESPONSE = {
  jobId: JOB.id,
  jobTitle: JOB.title,
  company: JOB.company,
  matchScore: 82,
  gaps: [
    {
      gapId: "gap-docker",
      skill: "Docker",
      currentLevel: "None",
      targetLevel: "Working proficiency",
      gapSize: 2,
      priority: "High",
      priorityScore: 80,
      priorityReason: "55% demand x required x gap",
      gapType: "learn",
      requirementType: "Required",
      requirementKind: "skill",
      demandPct: 55,
      demandCitation: "55% of 10 postings (live sample)",
      coverage: "Not found in the provided curriculum",
      coverageConfidence: "Low",
      coverageReason: "No course title matched Docker.",
    },
    {
      gapId: "gap-sql",
      skill: "SQL",
      currentLevel: "CV only",
      targetLevel: "Working proficiency",
      gapSize: 1,
      priority: "Medium",
      priorityScore: 50,
      priorityReason: "45% demand x required x gap",
      gapType: "prove",
      requirementType: "Required",
      requirementKind: "skill",
      demandPct: 45,
      demandCitation: "45% of 10 postings (live sample)",
    },
  ],
  counts: { total: 2, learn: 1, prove: 1 },
  evidenced: [
    { skill: "Python", level: "Intermediate", evidenceType: "Project evidence", confidence: "High", note: "Portfolio project" },
  ],
  validator: { confidence: "High", warnings: [] },
  sample: { n: 10, source: "Example Jobs", period: "08 Dec 2026", scope: "Malaysia" },
};

const ROADMAP_RESPONSE = {
  id: "roadmap-e2e",
  userId: USER_ID,
  jobId: JOB.id,
  jobTitle: JOB.title,
  company: JOB.company,
  skillName: "Docker",
  gapId: "gap-docker",
  version: 1,
  summary: "A focused Docker path for the Senior AI Engineer role.",
  changeNote: "",
  totalHours: 12,
  saved: true,
  estimateSource: "llm_estimate",
  createdAt: "2026-12-08T08:00:00Z",
  steps: [],
  tasks: [
    {
      id: "task-1",
      phase: "Docker fundamentals",
      orderIndex: 0,
      title: "Docker core foundations",
      topic: "Images, containers, volumes and networking",
      exercise: "Containerise a small FastAPI service.",
      taskType: "prerequisite",
      isPrerequisite: true,
      status: "not_started",
      currentLevel: "None",
      targetLevel: "Working proficiency",
      priority: "High",
      objective: "Learn",
      milestone: "Explain images vs containers.",
      advice: "Start with the container lifecycle.",
      estHours: 4,
      estimateSource: "llm_estimate",
      links: [],
      resourceNote: "",
      suggestedSearch: "",
    },
    {
      id: "task-2",
      phase: "Applied Docker",
      orderIndex: 1,
      title: "Docker workflows and patterns",
      topic: "Compose, multi-stage builds and debugging",
      exercise: "Write a multi-stage build for the API.",
      taskType: "target_skill",
      isPrerequisite: false,
      status: "not_started",
      currentLevel: "None",
      targetLevel: "Working proficiency",
      priority: "High",
      objective: "Build",
      milestone: "Ship a reproducible image.",
      advice: "Practise debugging failing builds.",
      estHours: 8,
      estimateSource: "llm_estimate",
      links: [],
      resourceNote: "",
      suggestedSearch: "",
    },
  ],
};

const EXPLORE_PROFILE = {
  exploreId: EXPLORE_ID,
  role: "AI Engineer",
  location: "Malaysia",
  mode: "quick",
  coverage: { found: 6, total: 6, missing: [] },
  warnings: [],
  dimensions: [
    {
      id: "D1",
      status: "ok",
      summary: "AI Engineers design, build and operate machine-learning systems.",
      facts: [
        {
          factId: "D1-f1",
          dimension: "D1",
          claim: "AI Engineers build production ML and LLM systems [F1].",
          geography: "Malaysia",
          sourceUrl: "https://example.com/d1",
          sourceDomain: "example.com",
          sourceTier: 1,
          quote: "They build production AI systems.",
          retrievedAt: "2026-12-08",
        },
      ],
    },
    { id: "D2", status: "ok", summary: "Entry usually needs a computing degree and a portfolio.", facts: [] },
    { id: "D3", status: "ok", summary: "Python and cloud tooling dominate demand.", facts: [] },
    { id: "D4", status: "ok", summary: "Pay bands vary by seniority.", facts: [] },
    { id: "D5", status: "ok", summary: "Demand is growing across the region.", facts: [] },
    {
      id: "D6",
      status: "ok",
      summary: "Work is demanding and responsibility-heavy.",
      facts: [],
      d6Reality: {
        occupation: "AI Engineer",
        location: "Malaysia",
        dimension: "D6",
        title: "The reality behind the role",
        subtitle: "Challenges, trade-offs and risks",
        overall_evidence_status: "SUPPORTED",
        challenges: [
          {
            id: "c1",
            title: "Production reliability pressure",
            description: "Model failures can affect live customer workflows.",
            why_it_occurs: "Models degrade after deployment.",
            impact: "Engineers carry on-call responsibility.",
            claim_type: "FACT",
            evidence_status: "SUPPORTED",
            source_ids: ["s1"],
          },
        ],
        trade_offs: [
          {
            id: "t1",
            title: "Deep work vs stakeholder speed",
            description: "Careful evaluation competes with fast delivery.",
            claim_type: "FACT",
            evidence_status: "SUPPORTED",
            source_ids: ["s1"],
          },
        ],
        risks_and_responsibilities: [
          {
            id: "r1",
            title: "Accountable for model safety",
            description: "Engineers must document and monitor model behaviour.",
            claim_type: "FACT",
            evidence_status: "SUPPORTED",
            source_ids: ["s1"],
          },
        ],
        career_fit: {
          may_thrive: [{ description: "People who enjoy debugging ambiguous systems.", basis: ["c1"], claim_type: "INTERPRETATION" }],
          may_find_challenging: [{ description: "People who dislike on-call rotations.", basis: ["c1"], claim_type: "INTERPRETATION" }],
        },
        sources: [
          {
            id: "s1",
            title: "Working as an AI Engineer",
            domain: "example.com",
            url: "https://example.com/d6",
            supporting_excerpt: "Engineers own reliability and safety.",
            retrieved_at: "2026-12-08",
          },
        ],
        generated_at: "2026-12-08T08:00:00Z",
      },
    },
  ],
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  });
}

function sse(route: Route, frames: Array<{ event?: string; data: unknown }>) {
  const body = frames
    .map(({ event, data }) => `${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(data)}\n\n`)
    .join("");
  return route.fulfill({
    status: 200,
    contentType: "text/event-stream",
    headers: { "cache-control": "no-cache" },
    body,
  });
}

// Match only the real backend namespace (`<origin>/api/...`). A glob such as
// `**/api/**` would also swallow the app's own module `/src/api/client.ts`,
// which left the page blank.
const API_ROUTE = /^https?:\/\/[^/]+\/api\//;

async function installApiMocks(page: Page) {
  await page.route(API_ROUTE, async (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname.replace(/^\/api/, "");

    // Uploads
    if (path === "/uploads/cv" && method === "POST") {
      return json(route, {
        filename: "sample-cv.pdf",
        name: "Alex Tan",
        skills: [
          { name: "Python", level: "Intermediate", evidenceType: "Project evidence", evidenceNote: "Portfolio project" },
          { name: "SQL", level: "Beginner", evidenceType: "CV mention", evidenceNote: "Listed under skills" },
        ],
        education: [{ title: "BSc Computer Science", subtitle: "2027", detail: "AI focus" }],
        projects: [{ title: "Retention Classifier", subtitle: "Python, scikit-learn", detail: "Classification project" }],
        experience: [],
        warnings: [],
        persisted: false,
      });
    }
    if (path === "/uploads/curriculum" && method === "POST") {
      return json(route, { filename: "curriculum.pdf", courses: [], warnings: [], persisted: false });
    }

    // User/profile lifecycle
    if (path === "/users" && method === "POST") {
      return json(route, { id: USER_ID, accessToken: TOKEN }, 201);
    }
    if (path === `/users/${USER_ID}` && method === "PATCH") return json(route, {});
    if (path === `/users/${USER_ID}/projects` && method === "PUT") return json(route, []);
    if (path === `/users/${USER_ID}/skills` && method === "PUT") return json(route, []);
    if (path === `/users/${USER_ID}/courses` && method === "PUT") return json(route, []);
    if (path === `/users/${USER_ID}/confirm` && method === "POST") {
      return json(route, { profile: true, curriculum: false });
    }
    if (path === `/users/${USER_ID}/learner-preferences` && method === "PUT") {
      return json(route, { learningStyle: [], freeOnly: true });
    }
    if (path === `/users/${USER_ID}/library` && method === "GET") {
      return json(route, { jobs: [], roadmaps: [], learnerPreferences: null });
    }
    if (path === `/users/${USER_ID}/target-job` && method === "POST") {
      return route.fulfill({ status: 204 });
    }
    if (path.startsWith(`/users/${USER_ID}/saved-jobs/`)) {
      return route.fulfill({ status: 204 });
    }
    if (path === `/users/${USER_ID}/target-role` && method === "POST") {
      return json(route, { id: RUN_ID, status: "queued" }, 201);
    }
    if (path === `/users/${USER_ID}/reassess` && method === "POST") {
      return json(route, { id: RUN_ID, status: "queued" }, 201);
    }

    // Run lifecycle
    if (path === `/runs/${RUN_ID}` && method === "GET") {
      return json(route, { id: RUN_ID, status: "completed", error: null });
    }
    if (path === `/runs/${RUN_ID}/events` && method === "GET") {
      return sse(route, [
        { event: "progress", data: { status: "running", message: "Ranking postings..." } },
        { event: "done", data: {} },
      ]);
    }
    if (path === `/runs/${RUN_ID}/jobs` && method === "GET") {
      return json(route, JOBS_RESPONSE);
    }

    // Gaps and roadmap
    if (path === `/jobs/${JOB.id}/gaps` && method === "GET") return json(route, GAPS_RESPONSE);
    if (path === `/jobs/${JOB.id}/roadmap` && method === "GET") return json(route, ROADMAP_RESPONSE);
    if (path === `/jobs/${JOB.id}/roadmap` && method === "POST") return json(route, ROADMAP_RESPONSE);
    if (path === `/jobs/${JOB.id}/roadmap/save` && method === "POST") {
      return json(route, { roadmapId: ROADMAP_RESPONSE.id, version: 1, saved: true }, 201);
    }

    // Explore
    if (path === "/explore" && method === "POST") {
      return json(route, { exploreId: EXPLORE_ID, runToken: "explore-token" }, 202);
    }
    if (path === `/explore/${EXPLORE_ID}/events` && method === "GET") {
      return sse(route, [
        { event: "progress", data: { status: "dimension_started", id: "D6", message: "Researching D6" } },
        { event: "progress", data: { status: "dimension_done", id: "D6", factCount: 3 } },
        { event: "progress", data: { status: "done" } },
        { event: "done", data: {} },
      ]);
    }
    if (path === `/explore/${EXPLORE_ID}` && method === "GET") return json(route, EXPLORE_PROFILE);

    // Health/cost, if any UI calls them.
    if (path === "/health" || path === "/cost") return json(route, {});

    return json(route, { detail: `Unmocked endpoint: ${method} ${path}` }, 404);
  });
}

async function seedSignedIn(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("plotos:account", JSON.stringify({ email: "e2e@example.com" }));
    localStorage.setItem("plotos:accessToken", "seed-token");
  });
}

test.describe("Layer 1 - mocked regression", () => {
  test.beforeEach(async ({ page }) => {
    await seedSignedIn(page);
    await installApiMocks(page);
  });

  test("landing page navigates to Explore", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /build your next/i })).toBeVisible();
    await page.getByRole("button", { name: /explore a career/i }).click();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(page.getByRole("heading", { name: /what is it like to be/i })).toBeVisible();
  });

  test("upload gate requires a CV before continuing", async ({ page }) => {
    await page.goto("/upload?live=true");
    const continueButton = page.getByRole("button", { name: /continue to confirmation/i });
    await expect(continueButton).toBeVisible();
    await expect(continueButton).toBeDisabled();
    await expect(page.getByText(/upload your cv \(pdf\) to continue/i)).toBeVisible();
  });

  test("full assessment journey: upload -> confirm -> search -> gaps -> roadmap", async ({ page }) => {
    await page.goto("/upload?live=true");
    await page.locator('input[type="file"]').first().setInputFiles("e2e/fixtures/sample-cv.pdf");

    await page.getByRole("button", { name: /continue to confirmation/i }).click();
    await expect(page).toHaveURL(/\/confirm$/);
    await expect(page.getByRole("heading", { name: /confirm your profile/i })).toBeVisible();
    await expect(page.getByRole("tab", { name: /skills \(2\)/i })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Skill name" }).first()).toHaveValue("Python");

    await page.getByRole("button", { name: /^next$/i }).click();
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.getByRole("heading", { name: /ranked job postings/i })).toBeVisible();

    await page.getByRole("textbox", { name: /target role/i }).fill("AI Engineer");
    await page.getByRole("textbox", { name: /search location/i }).fill("Malaysia");
    await page.getByRole("button", { name: /^search$/i }).click();

    await expect(page.getByText("Senior AI Engineer").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Analyze gaps for this job" })).toBeVisible();
    await expect(page.getByText(/market snapshot/i).first()).toBeVisible();

    await page.getByRole("button", { name: "Analyze gaps for this job" }).click();
    await expect(page).toHaveURL(/\/gaps$/);
    await expect(page.getByRole("heading", { name: /career gap analysis/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Docker", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "SQL", exact: true })).toBeVisible();

    const dockerGap = page
      .locator("article")
      .filter({ has: page.getByRole("heading", { name: "Docker", exact: true }) });
    await dockerGap.getByRole("button", { name: /roadmap/i }).click();
    await expect(page).toHaveURL(/\/roadmap\?jobId=job-e2e-1&skill=Docker$/);
    await expect(page.getByText("Docker core foundations").first()).toBeVisible();
  });

  test("Explore renders all six dimensions after a mocked run", async ({ page }) => {
    await page.goto("/explore");
    await page.getByLabel("Occupation").fill("AI Engineer");
    await page.getByLabel("Location").fill("Malaysia");
    await page.getByRole("button", { name: /explore this role/i }).click();

    await expect(page.getByRole("heading", { name: "AI Engineer", level: 1 })).toBeVisible();
    await expect(page.getByText("6/6 ready")).toBeVisible();
    await expect(page.getByRole("tab", { name: /d1 role/i })).toBeVisible();
    await expect(page.getByText(/AI Engineers design, build and operate machine-learning systems/i)).toBeVisible();
    await page.getByRole("button", { name: /view 1 source/i }).click();
    await expect(page.getByText(/AI Engineers build production ML and LLM systems/i).first()).toBeVisible();

    await page.getByRole("tab", { name: /d6 reality/i }).click();
    await expect(page.getByText("Production reliability pressure")).toBeVisible();
    await expect(page.getByText("Who might thrive in this career?")).toBeVisible();
  });

  test("Explore surfaces a failed run as a retryable error", async ({ page }) => {
    await page.unroute(API_ROUTE);
    await page.route(API_ROUTE, async (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api/, "");
      if (path === "/explore" && route.request().method() === "POST") {
        return json(route, { detail: "Explore provider unavailable" }, 500);
      }
      return json(route, {}, 200);
    });

    await page.goto("/explore");
    await page.getByLabel("Occupation").fill("AI Engineer");
    await page.getByLabel("Location").fill("Malaysia");
    await page.getByRole("button", { name: /explore this role/i }).click();

    await expect(page.getByText("Could not complete the research.")).toBeVisible();
    await expect(page.getByRole("button", { name: /try another occupation/i })).toBeVisible();
  });
});
