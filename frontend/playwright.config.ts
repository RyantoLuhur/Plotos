import { defineConfig, devices } from "@playwright/test";

/**
 * Two Playwright layers, deliberately separated:
 *
 *  - `regression`: deterministic, backend-free. Every `/api/**` call is mocked in
 *    the spec, so it runs fast and never depends on network, LLM or search keys.
 *  - `live`: real backend + real frontend. Serial, long timeout, tolerated retry.
 *    This is a manual/verification layer, not a CI gate.
 *
 * Run layer 1:  npm run test:e2e
 * Run layer 2:  npm run test:e2e:live   (starts backend + frontend automatically)
 */

const liveRun =
  process.env.E2E_LIVE === "1" ||
  process.argv.some((arg) => arg === "--project=live");

const webServers = [
  {
    command: "npm run dev",
    url: "http://localhost:5173",
    reuseExistingServer: true,
    timeout: 120_000,
  },
];

if (liveRun) {
  webServers.push({
    command:
      '.venv\\Scripts\\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000',
    cwd: "../backend",
    url: "http://127.0.0.1:8000/api/health",
    reuseExistingServer: true,
    timeout: 120_000,
  });
}

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  retries: 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: webServers,
  projects: [
    {
      name: "regression",
      testMatch: /regression\.spec\.ts/,
      timeout: 60_000,
      retries: 0,
      use: { baseURL: "http://localhost:5173" },
    },
    {
      name: "live",
      testMatch: /live-.*\.spec\.ts|job-search\.spec\.ts/,
      timeout: 600_000,
      retries: 1,
      workers: 1,
      use: { baseURL: "http://localhost:5173" },
    },
  ],
});
