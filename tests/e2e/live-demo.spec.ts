// Live smoke: a product demo (see livePlayback.ts).
import { expect, test } from "./fixtures";
import { canSay } from "./audio";
import { log, playbackAndExport, SCRIPT, wav } from "./livePlayback";

test.skip(!process.env.LIVE || !canSay, "live test: set LIVE=1 on macOS");
test.skip(({ browserName }) => browserName !== "chromium", "uses Chrome's fake audio file and its H.264 encoder");
test.use({ permissions: ["microphone"], launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav.demo}%noloop`] } });


test("set up from a dropped script and their website (the real analysis, the real site), presented out loud: its parts drawn, recorded, played back, exported", async ({ page }) => {
  test.setTimeout(420_000);
  await page.goto("/start/new");
  await page.getByTestId("drop-text").fill(`Product demo of Chalkify, a whiteboard that draws what you say. 3 minutes. Brand: supabase.com\n\n${SCRIPT}`);
  await expect(page.getByTestId("drop-status")).toContainText("Product demo:", { timeout: 90_000 });
  log(`demo setup: ${await page.getByTestId("drop-status").textContent()}`);
  await page.getByTestId("review").locator("summary").click();
  await expect(page.getByTestId("demo-brief")).toBeVisible();
  await expect(page.getByTestId("demo-brand")).toBeVisible(); // supabase.com's colours, read live
  log(`demo brand: ${await page.getByTestId("demo-brand").textContent()}`);
  const parts = await page.getByTestId("demo-pictures").locator("> li > div[role=img]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  log(`demo pack parts: ${parts.join(", ")}`);
  await page.screenshot({ path: "test-results/live-demo-setup.png", fullPage: true });
  await page.getByTestId("setup-open").click();
  await expect(page).toHaveURL(/\/board\?s=/, { timeout: 30_000 });
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await expect(page.getByTestId("mic-pill")).toContainText("Showcase: Chalkify", { timeout: 15_000 });
  await page.getByTestId("mic-toggle").click();
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", /listening|thinking/, { timeout: 20_000 });
  await page.waitForTimeout(26_000);
  const shapes = await page.evaluate(() => (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { meta: Record<string, unknown> }[] } }).__chalkEditor.getCurrentPageShapes().filter((s) => s.meta.origin === "ai").map((s) => `${s.meta.ai_kind}: ${s.meta.title}`));
  log(`demo drew: ${shapes.join(" | ")}`);
  await page.screenshot({ path: "test-results/live-demo-board.png" });
  expect(shapes.length).toBeGreaterThanOrEqual(1);
  await page.getByTestId("mic-toggle").click();
  await page.waitForTimeout(1500);
  await playbackAndExport(page, "demo");
});
