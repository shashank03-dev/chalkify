// The speaker's own ink in Playback and the video: typed text (tldraw exports it with a <foreignObject>) and a straight
// arrow (its SVG is 0 px tall). Both broke the download ("The video could not be made.") and the arrow dropped out of
// the last frame. The check reads pixels where the arrow is, in the in-app frame and in the MP4's last frame.
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "./fixtures";
import { fakeDeepgram, mockRoutes, startListening } from "./harness";

test.use({ viewport: { width: 1280, height: 720 } });

type Ed = { createShape(s: object): void; pageToViewport(p: { x: number; y: number }): { x: number; y: number } };
const TALK = "board-ink";

/** Records a talk with only hand-made ink: a text and a straight arrow. Returns where the arrow's middle is on screen. */
async function recordInk(page: Page) {
  await page.addInitScript((talk) => { if (!sessionStorage.getItem("chalkify:talk")) sessionStorage.setItem("chalkify:talk", talk); }, TALK);
  await fakeDeepgram(page);
  await mockRoutes(page, []);
  await startListening(page);
  const mid = await page.evaluate(() => {
    const ed = (window as unknown as { __chalkEditor: Ed }).__chalkEditor;
    ed.createShape({ type: "text", x: 200, y: 150, props: { richText: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Fraud check" }] }] } } });
    ed.createShape({ type: "arrow", x: 200, y: 400, props: { start: { x: 0, y: 0 }, end: { x: 500, y: 0 } } });
    return ed.pageToViewport({ x: 450, y: 400 });
  });
  await page.waitForTimeout(2500);
  await page.getByTestId("mic-toggle").click(); // the last chunk is written
  await page.waitForTimeout(800);
  return { x: Math.round(mid.x), y: Math.round(mid.y) };
}

/** The darkest grey level in a small column around (x, y) of a W-wide grey image. */
const darkest = (grey: Uint8Array, w: number, x: number, y: number) => Math.min(...Array.from({ length: 13 }, (_, i) => grey[(y - 6 + i) * w + x]!));

test("typed text and a straight arrow: the video downloads, and its last frame still shows the arrow", async ({ page }) => {
  test.setTimeout(180_000);
  const mid = await recordInk(page);
  await page.goto(`/playback?s=${TALK}`);
  await expect(page.getByTestId("playback-board")).toBeVisible({ timeout: 20_000 });
  // The end of the talk, in the app: the arrow is drawn.
  const end = await page.getByTestId("playback-seek").getAttribute("max");
  await page.getByTestId("playback-seek").fill(end!);
  await page.waitForTimeout(1500);
  const inApp = await page.evaluate(({ x, y }) => {
    const c = document.querySelector<HTMLCanvasElement>("[data-testid=playback-board]")!;
    const d = c.getContext("2d")!.getImageData(x, y - 6, 1, 13).data;
    return Math.min(...Array.from({ length: 13 }, (_, i) => (d[i * 4]! + d[i * 4 + 1]! + d[i * 4 + 2]!) / 3));
  }, mid);
  expect(inApp).toBeLessThan(128);
  // The download.
  const dl = page.waitForEvent("download", { timeout: 120_000 });
  await page.getByTestId("playback-download").click();
  const file = "test-results/playback-ink.mp4";
  await (await dl).saveAs(file);
  await expect(page.getByText("The video could not be made", { exact: false })).toHaveCount(0);
  const grey = new Uint8Array(execFileSync("ffmpeg", ["-v", "error", "-sseof", "-0.2", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"]));
  expect(grey.length).toBe(1280 * 720);
  expect(darkest(grey, 1280, mid.x, mid.y)).toBeLessThan(128);
});
