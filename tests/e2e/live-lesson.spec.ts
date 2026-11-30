// Live smoke: a lesson (see livePlayback.ts).
import { expect, test } from "./fixtures";
import { canSay } from "./audio";
import { log, playbackAndExport, wav } from "./livePlayback";
import { pptx } from "./files";

test.skip(!process.env.LIVE || !canSay, "live test: set LIVE=1 on macOS");
test.skip(({ browserName }) => browserName !== "chromium", "uses Chrome's fake audio file and its H.264 encoder");
test.use({ permissions: ["microphone"], launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav.lesson}%noloop`] } });


test("set up from dropped notes (a real deck, the real analysis), taught out loud: drawings, roadmap covered, recorded, played back, exported", async ({ page }) => {
  test.setTimeout(420_000);
  await page.goto("/start/new");
  await page.getByTestId("drop-text").fill("Water cycle lesson for Year 7, 15 minutes.");
  await page.getByTestId("drop-files").setInputFiles([{ name: "water-cycle.pptx", mimeType: "application/octet-stream", buffer: pptx(["Evaporation", "Condensation", "Precipitation"], "Start from a puddle drying in the sun") }]);
  await expect(page.getByTestId("drop-status")).toContainText("Lesson:", { timeout: 60_000 });
  log(`lesson setup: ${await page.getByTestId("drop-status").textContent()}`);
  await page.getByTestId("setup-open").click();
  await expect(page).toHaveURL(/\/board\?s=/, { timeout: 30_000 });
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await page.getByTestId("mic-toggle").click();
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", /listening|thinking/, { timeout: 20_000 });
  await page.waitForTimeout(32_000); // the talk
  const shapes = await page.evaluate(() => (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { meta: Record<string, unknown> }[] } }).__chalkEditor.getCurrentPageShapes().filter((s) => s.meta.origin === "ai").map((s) => `${s.meta.ai_kind}: ${s.meta.title}${s.meta.take_of ? " (take)" : ""}`));
  const covered = await page.getByTestId("roadmap").getByRole("listitem").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  log(`lesson drew: ${shapes.join(" | ")}`);
  log(`lesson roadmap: ${covered.join(" | ")}`);
  await page.screenshot({ path: "test-results/live-lesson-board.png" });
  expect(shapes.length).toBeGreaterThanOrEqual(2);
  expect(covered.some((c) => c?.startsWith("Covered") || c?.startsWith("Now"))).toBe(true);
  await page.getByTestId("mic-toggle").click();
  await page.waitForTimeout(1500);
  await playbackAndExport(page, "lesson");
});
