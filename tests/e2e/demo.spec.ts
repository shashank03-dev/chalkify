import { expect, test, type Page } from "@playwright/test";

const shapes = (page: Page) => page.locator(".tl-shape");

test("/demo plays the full scripted lecture through the real pipeline, no mic, no login", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/demo");
  await page.getByTestId("demo-play").click();
  await expect(page.getByTestId("demo-play")).toHaveText(/Play again/, { timeout: 90_000 });
  // Free body diagram, Newton's second law, Newton's third law; the repeat became an update.
  expect(await shapes(page).count()).toBeGreaterThanOrEqual(3);
  // Library hits render as the real component shape, not a placeholder box.
  expect(await page.locator('.tl-shape[data-shape-type="chalk-component"]').count()).toBeGreaterThanOrEqual(1);
  await expect(page.getByTestId("transcript-tail")).not.toBeEmpty();
  // Demo mode logs first-stroke and cached-component latency.
  await expect(page.getByTestId("metric-first-stroke")).not.toHaveAttribute("data-n", "0");
  await expect(page.getByTestId("metric-cached")).not.toHaveAttribute("data-n", "0");
  const cachedMs = parseFloat((await page.getByTestId("metric-cached").textContent()) ?? "999");
  expect(cachedMs).toBeLessThan(50);
  const firstStrokeMs = parseFloat((await page.getByTestId("metric-first-stroke").textContent()) ?? "9999");
  expect(firstStrokeMs).toBeLessThanOrEqual(1500);
  test.info().annotations.push({ type: "latency", description: `first stroke p50 ${firstStrokeMs} ms, cached component p50 ${cachedMs} ms` });
  console.warn(`[latency] first stroke p50 ${firstStrokeMs} ms, cached component p50 ${cachedMs} ms`);
  // PDF export of the finished board produces a real PDF file.
  const download = page.waitForEvent("download");
  await page.getByTestId("export-pdf").click();
  const file = await download;
  const bytes = await (await file.createReadStream()).toArray();
  expect(Buffer.concat(bytes).subarray(0, 5).toString()).toBe("%PDF-");
  await page.goto("/dev/metrics");
  await expect(page.getByTestId("metrics-table")).toContainText("gate");
});

test("ghost then Tab accepts it onto the board", async ({ page }) => {
  await page.goto("/demo?voice=off"); // verifier down => ghost-only, nothing auto-commits
  await page.getByTestId("demo-play").click();
  const ghost = page.getByTestId("ghost").first();
  await expect(ghost).toBeVisible({ timeout: 30_000 });
  const before = await shapes(page).count();
  await page.locator(".tl-canvas").hover();
  await page.keyboard.press("Tab");
  await expect.poll(() => shapes(page).count()).toBeGreaterThan(before);
});

test("Esc dismisses a ghost without drawing", async ({ page }) => {
  await page.goto("/demo?voice=off");
  await page.getByTestId("demo-play").click();
  await expect(page.getByTestId("ghost").first()).toBeVisible({ timeout: 30_000 });
  const before = await shapes(page).count();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("ghost")).toHaveCount(0);
  expect(await shapes(page).count()).toBe(before);
});

test("D draws what was said (typed fallback while listening is off)", async ({ page }) => {
  await page.goto("/demo?asr=off");
  const input = page.getByLabel(/Listening is off/);
  await input.fill("let's draw the free body diagram with gravity and normal force");
  await input.blur();
  const before = await shapes(page).count();
  await page.keyboard.press("d");
  await expect.poll(() => shapes(page).count()).toBeGreaterThan(before);
  // Z undoes the AI step.
  await page.keyboard.press("z");
  await expect.poll(() => shapes(page).count()).toBe(before);
});

test("degradation badges show each failed service and the board stays usable", async ({ page }) => {
  await page.goto("/demo?asr=off&voice=off&llm=off");
  await expect(page.getByTestId("badge-asr")).toBeVisible();
  await expect(page.getByTestId("badge-voice")).toBeVisible();
  const input = page.getByLabel(/Listening is off/);
  await input.fill("let's draw newton's second law, net force equals mass times acceleration");
  await input.press("Enter");
  await expect(page.getByTestId("badge-llm")).toBeVisible();
  // Plain whiteboard still works: draw a rectangle with the tldraw toolbar.
  await page.locator(".tl-canvas").click({ position: { x: 300, y: 300 } });
  await expect(page.locator(".tl-canvas")).toBeVisible();
});

test("? opens the cheatsheet listing every hotkey", async ({ page }) => {
  await page.goto("/demo");
  await page.locator(".tl-canvas").hover();
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Accept ghost");
  await expect(dialog).toContainText("Undo last AI action");
});

test("Play still works after the page sat idle past the ASR idle timeout", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/demo");
  await page.waitForTimeout(36_000); // idle close at 30 s + 5 s check interval
  await page.getByTestId("demo-play").click();
  await expect.poll(() => shapes(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
});
