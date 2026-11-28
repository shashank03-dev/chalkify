// Live end-to-end: a spoken lecture through Chromium's fake mic, real Deepgram and real Gemini.
// Run with LIVE=1 (needs DEEPGRAM_API_KEY with the Member role and GEMINI_API_KEY in .env.local, macOS `say`).
import { expect, test } from "@playwright/test";
import { canSay, lectureWav } from "./audio";

const log = (s: string) => process.stdout.write(`${s}\n`);

test.skip(!process.env.LIVE || !canSay, "live test: set LIVE=1 on macOS");

test.skip(({ browserName }) => browserName !== "chromium", "uses Chrome's fake audio file and its H.264 encoder");
test.use({
  permissions: ["microphone"],
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${canSay ? lectureWav() : ""}%noloop`] },
});

interface Probe {
  shapes: { type: string; kind: unknown; title: unknown; x: number; y: number }[];
  camera: { x: number; y: number; z: number };
  lastInView: boolean;
}

test("teaching out loud draws the lesson, animates it and follows it with the camera", async ({ page }) => {
  test.setTimeout(150_000);
  // Count stroke draw-ins (stroke-dashoffset keyframes) as they start.
  await page.addInitScript(() => {
    const w = window as unknown as { __drawIns: number };
    w.__drawIns = 0;
    const orig = Element.prototype.animate;
    Element.prototype.animate = function (k, o) {
      if (Array.isArray(k) && k.some((f) => f && "strokeDashoffset" in f)) w.__drawIns++;
      return orig.call(this, k, o);
    };
  });
  page.on("response", async (r) => {
    if (!r.url().endsWith("/api/board/decide")) return;
    const fresh = (JSON.parse(r.request().postData() ?? "{}") as { fresh?: string }).fresh;
    log(`decide ${r.status()} fresh=${JSON.stringify(fresh)} -> ${(await r.text().catch(() => "")).slice(0, 900)}`);
  });
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") log(`console.${m.type()}: ${m.text().slice(0, 300)}`); });
  page.on("pageerror", (e) => log(`pageerror: ${e.message.slice(0, 300)}`));
  await page.goto("/board");
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  const camera0 = await page.evaluate(() => (window as unknown as { __chalkEditor: { getCamera(): { x: number; y: number; z: number } } }).__chalkEditor.getCamera());

  await page.getByTestId("mic-toggle").click();
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", /listening|thinking/, { timeout: 15_000 });

  const probe = () =>
    page.evaluate((): Probe => {
      type S = { id: string; type: string; x: number; y: number; meta: Record<string, unknown> };
      const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): S[]; getCamera(): { x: number; y: number; z: number }; getViewportPageBounds(): { x: number; y: number; w: number; h: number }; getShapePageBounds(s: S): { x: number; y: number; w: number; h: number } } }).__chalkEditor;
      const ai = ed.getCurrentPageShapes().filter((s) => s.meta.origin === "ai").sort((a, b) => Number(a.meta.appear_at) - Number(b.meta.appear_at));
      const v = ed.getViewportPageBounds();
      const last = ai.at(-1);
      const b = last ? ed.getShapePageBounds(last) : null;
      return {
        shapes: ai.map((s) => ({ type: s.type, kind: s.meta.ai_kind, title: s.meta.title, x: s.x, y: s.y })),
        camera: ed.getCamera(),
        lastInView: !!b && b.x >= v.x - 1 && b.y >= v.y - 1 && b.x + b.w <= v.x + v.w + 1 && b.y + b.h <= v.y + v.h + 1,
      };
    });

  // The lecture is ~35 s; decisions take 1–7 s each.
  await expect.poll(async () => (await probe()).shapes.map((s) => s.type).sort().join(","), { timeout: 110_000, intervals: [2000] }).toContain("chalk-component");
  await page.waitForTimeout(8000); // let the last sentences ("does anyone have a question?") be decided too
  const p = await probe();
  log(`board: ${JSON.stringify(p.shapes)}`);
  log(`pill: ${await page.getByTestId("mic-status").getAttribute("data-status")} "${await page.getByTestId("mic-status").textContent()}" activity: ${(await page.getByTestId("activity").allTextContents()).join(" ")}`);
  await page.screenshot({ path: "test-results/live-board.png" });
  await page.evaluate(() => (window as unknown as { __chalkEditor: { zoomToFit(): unknown } }).__chalkEditor.zoomToFit() && undefined);
  await page.waitForTimeout(400);
  await page.screenshot({ path: "test-results/live-board-all.png" });
  // Re-showing drawings that went off screen must not replay their animation.
  const replaying = await page.evaluate(() => document.getAnimations().filter((a) => String((a as CSSAnimation).animationName ?? "").startsWith("chalk-hand")).length);
  expect(replaying).toBe(0);

  const types = p.shapes.map((s) => s.type);
  expect(p.shapes.some((s) => s.type === "chalk-hand" && /newton/i.test(String(s.title)))).toBe(true); // heading for the topic
  expect(types).toContain("chalk-formula"); // F = ma
  expect(p.shapes.some((s) => s.type === "chalk-component")).toBe(true); // block on an incline
  expect(p.shapes.length).toBeLessThanOrEqual(4); // greetings and "any questions?" draw nothing
  // Reading order: each drawing below the one before (single column for this short lesson).
  for (let i = 1; i < p.shapes.length; i++) expect(p.shapes[i]!.y).toBeGreaterThan(p.shapes[i - 1]!.y);
  // Camera followed: it moved, and the newest drawing is fully on screen.
  expect(p.camera).not.toEqual(camera0);
  expect(p.lastInView).toBe(true);
  // Draw-in ran.
  expect(await page.evaluate(() => (window as unknown as { __drawIns: number }).__drawIns)).toBeGreaterThan(0);
});
