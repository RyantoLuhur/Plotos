import { test, expect } from "@playwright/test";

/**
 * Layer 2 - live Explore end-to-end.
 *
 * This runs against the real backend, real search provider and real LLM. It is
 * intentionally serial (workers: 1) and generous with time, because research
 * latency is outside our control. It is a verification layer, not a CI gate.
 *
 * Unlike the old diagnostic spec, every step asserts a user-visible outcome.
 * A timeout or blank panel fails the test instead of being logged and ignored.
 */

test("live Explore produces a sourced six-dimension profile", async ({ page }) => {
  test.setTimeout(600_000);

  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  await page.goto("/explore");
  await expect(page.getByLabel("Occupation")).toBeVisible();

  await page.getByLabel("Occupation").fill("AI Engineer");
  await page.getByLabel("Location").fill("Malaysia");
  await page.getByRole("button", { name: /explore this role/i }).click();

  // A broad role may ask for a specialization. Either pick the first suggestion
  // or force the broad term; both continue into the same research run.
  const clarifyHeading = page.getByRole("heading", { name: /Which .* role interests you\?/i });
  const directButton = page.getByRole("button", { name: /continue with .* directly/i });
  await Promise.race([
    clarifyHeading.waitFor({ state: "visible", timeout: 90_000 }).catch(() => {}),
    page.getByRole("heading", { name: /researching/i }).waitFor({ state: "visible", timeout: 90_000 }).catch(() => {}),
  ]);
  if (await clarifyHeading.isVisible().catch(() => false)) {
    await directButton.click();
  }

  // The research stream should show progress and then the profile. The profile
  // header is the role as a level-1 heading; coverage appears once dimensions land.
  const profileHeading = page.getByRole("heading", { level: 1 });
  await expect(profileHeading).toContainText(/engineer/i, { timeout: 480_000 });

  const failed = page.getByText("Could not complete the research.");
  if (await failed.isVisible().catch(() => false)) {
    throw new Error(
      `Live Explore failed: ${(await page.locator("body").innerText()).slice(0, 600)}`,
    );
  }

  // Coverage must be rendered and at least one dimension must have data.
  await expect(page.getByText(/\d+\/\d+ ready/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("tab", { name: /d1 role/i })).toBeVisible();
  await expect(page.getByRole("tab", { name: /d6 reality/i })).toBeVisible();

  const panel = page.getByRole("tabpanel");
  await expect(panel).toBeVisible();
  await expect
    .poll(async () => (await panel.innerText()).trim().length, { timeout: 20_000 })
    .toBeGreaterThan(80);

  // D6 is the most expensive dimension; it must render a real section, not a placeholder.
  await page.getByRole("tab", { name: /d6 reality/i }).click();
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(/reality|challenge|trade-off|risk|thrive/i);

  expect(pageErrors, pageErrors.join("\n")).toEqual([]);
});
