import { test, expect, type APIRequestContext } from "@playwright/test";
import fs from "node:fs";

const API = process.env.E2E_API_URL ?? "http://localhost:8000";
const MIN_JOBS = Number(process.env.E2E_MIN_JOBS ?? 5);
const ALLOW_FALLBACK = process.env.E2E_ALLOW_FALLBACK === "1";
const RUN_TIMEOUT = Number(process.env.E2E_RUN_TIMEOUT_MS ?? 240_000);
// ADAPTED: backend AnalysisRun.status values are queued / running / completed / failed.
const TERMINAL = ["completed", "failed"];
const pick = (o: any, ...k: string[]) => k.map((x) => o?.[x]).find((v) => v != null && v !== "");

/**
 * Auth is required for the live assessment flow. Register a throwaway account
 * through the real API, then seed the same keys the product stores, so the test
 * starts signed-in without hand-driving the account page.
 */
async function registerTestUser(request: APIRequestContext) {
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@plotos.test`;
  const password = "e2e-password-123";
  const response = await request.post(`${API}/api/auth/register`, {
    data: { email, password },
  });
  const raw = await response.text();
  expect(response.ok(), `Register failed (${response.status()}): ${raw}`).toBeTruthy();
  const body = JSON.parse(raw) as { id: string; accessToken: string };
  expect(body.id, "Register response missing user id").toBeTruthy();
  expect(body.accessToken, "Register response missing access token").toBeTruthy();
  return body;
}

test("live job search returns usable postings", async ({ page, request }) => {
  test.setTimeout(RUN_TIMEOUT + 120_000);
  const user = await registerTestUser(request);
  const auth = { Authorization: `Bearer ${user.accessToken}` };
  await page.addInitScript(
    ([id, token]) => {
      localStorage.setItem("plotos:userId", id);
      localStorage.setItem("plotos:account", id);
      localStorage.setItem("plotos:accessToken", token);
    },
    [user.id, user.accessToken],
  );
  const consoleErrors: string[] = [];
  const badResponses: string[] = [];
  let runId: string | undefined;

  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
  page.on("response", async (r) => {
    if (!r.url().includes("/api/")) return;
    if (r.status() >= 400) badResponses.push(`${r.status()} ${r.request().method()} ${r.url()}`);
    // ADAPTED: /live creates the run via POST /api/users/{id}/target-role,
    // not POST /api/runs. Keep the generic matcher as a fallback.
    const url = r.url();
    const isRunStart =
      r.request().method() === "POST" &&
      (/\/api\/users\/[^/]+\/target-role\/?$/.test(url) || /\/api\/runs\/?$/.test(url));
    if (isRunStart && r.ok()) {
      const b = await r.json().catch(() => ({}));
      runId = pick(b, "id", "runId", "run_id");
    }
  });

  // --- ADAPTED UI flow for /live -------------------------------------------
  await page.goto("/live");

  // IntakePage: upload the CV. The parse happens when "Continue to Confirmation" is pressed.
  await page.locator('input[type="file"]').first().setInputFiles("e2e/fixtures/sample-cv.pdf");
  await page.getByRole("button", { name: /continue to confirmation/i }).click({ timeout: 120_000 });

  // ConfirmPage: saves & confirms the profile, then advances to Step 3.
  await page.getByRole("button", { name: /^next$/i }).click({ timeout: 120_000 });

  // RankedJobsPage: fill Target Role & Search location, then trigger Search.
  await page.getByRole("textbox", { name: /target role/i }).fill("AI Engineer");
  await page.getByRole("textbox", { name: /search location/i }).fill("Indonesia");
  await page.getByRole("button", { name: /^search$/i }).click({ timeout: 120_000 });
  // -------------------------------------------------------------------------

  let run: any;
  const t0 = Date.now();
  while (Date.now() - t0 < RUN_TIMEOUT) {
    if (runId) {
      const r = await request.get(`${API}/api/runs/${runId}`, { headers: auth });
      if (r.ok()) {
        run = await r.json();
        if (TERMINAL.includes(String(run.status).toLowerCase())) break;
      }
    }
    await page.waitForTimeout(2_000);
  }

  const problems: string[] = [];
  if (!runId) problems.push("Run tidak pernah dibuat (POST /api/users/{id}/target-role tidak terjadi atau gagal)");
  else if (!run) problems.push("Status run tidak bisa dibaca");
  else if (!TERMINAL.includes(String(run.status).toLowerCase()))
    problems.push(`Run tidak selesai dalam ${RUN_TIMEOUT} ms (status: ${run.status})`);
  else if (String(run.status).toLowerCase() === "failed") problems.push("Run berstatus failed");

  let jobs: any[] = [];
  if (runId) {
    const jr = await request.get(`${API}/api/runs/${runId}/jobs`, { headers: auth });
    if (jr.ok()) {
      const b = await jr.json();
      jobs = Array.isArray(b) ? b : b.jobs ?? [];
    } else problems.push(`GET /jobs mengembalikan ${jr.status()}`);
  }

  const fromFallback = jobs.filter((j) => pick(j, "fromSavedRun", "from_saved_run") === true);
  if (jobs.length < MIN_JOBS) problems.push(`Hanya ${jobs.length} lowongan (minimal ${MIN_JOBS})`);
  if (!ALLOW_FALLBACK && fromFallback.length)
    problems.push(`${fromFallback.length} lowongan berasal dari fallback, bukan pencarian live`);
  const incomplete = jobs.filter(
    (j) =>
      !pick(j, "company") ||
      !pick(j, "title") ||
      !/^https?:\/\//.test(String(pick(j, "originalUrl", "original_url", "url") ?? "")) ||
      !pick(j, "source") ||
      !pick(j, "dateFound", "date_found"),
  );
  if (incomplete.length) problems.push(`${incomplete.length} lowongan kehilangan company/title/url/source/tanggal`);
  const urls = jobs.map((j) => pick(j, "originalUrl", "original_url", "url"));
  if (new Set(urls).size !== urls.length) problems.push("Ada URL lowongan ganda");

  // --- laporan untuk AI ----------------------------------------------------
  const get = async (p: string) => {
    const r = await request.get(`${API}${p}`, { headers: auth }).catch(() => null);
    return r?.ok() ? r.json() : `GET ${p} gagal`;
  };
  const hist = (key: string[]) =>
    jobs.reduce((a: any, j) => {
      const k = String(pick(j, ...key) ?? "?");
      a[k] = (a[k] ?? 0) + 1;
      return a;
    }, {});
  const logFile = process.env.E2E_BACKEND_LOG ?? "../backend/backend.log";
  const logTail = fs.existsSync(logFile)
    ? fs.readFileSync(logFile, "utf8").split("\n").slice(-80).join("\n")
    : "(backend.log tidak ada)";
  const result = (run?.result ?? {}) as Record<string, any>;
  const report = {
    problems,
    runId,
    runStatus: run?.status,
    jobCount: jobs.length,
    bySource: hist(["source"]),
    byRetrievalStatus: hist(["validationStatus", "validation_status"]),
    marketMeta: {
      provider: result.provider,
      searchedAt: result.searchedAt,
      byFixture: result.byFixture,
      query: result.query,
      warnings: result.warnings,
    },
    runEventsTail: (run?.events ?? []).slice(-30),
    runErrors: run?.errors ?? run?.error ?? null,
    runWarnings: run?.warnings ?? null,
    health: await get("/api/health"),
    cost: await get("/api/cost"),
    consoleErrors,
    badResponses,
    backendLogTail: logTail,
  };
  fs.mkdirSync("e2e-report", { recursive: true });
  fs.writeFileSync("e2e-report/job-search.json", JSON.stringify(report, null, 2));
  fs.writeFileSync(
    "e2e-report/job-search.md",
    `# Job search check: ${problems.length ? "GAGAL" : "LULUS"}\n\n` +
      (problems.length ? problems.map((p) => `- ${p}`).join("\n") : "Semua pemeriksaan lulus.") +
      "\n\nDetail lengkap: job-search.json. Trace Playwright: test-results/.\n",
  );

  expect(problems, problems.join("\n")).toEqual([]);
});
