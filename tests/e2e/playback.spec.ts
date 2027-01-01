// Playback end to end: record a talk with the fake mic, play it back in the app, seek,
// click a drawing, download the MP4 and check it with ffprobe; cancel an export; no VideoEncoder; no AAC (Opus).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { expect, test, type Page } from "./fixtures";
import { aiShapes, draw, fakeDeepgram, mockRoutes, plan, say, startListening } from "./harness";

test.use({ viewport: { width: 1280, height: 720 } });

/** Records a short talk: three drawings, one of them covering a roadmap item, and a shape drawn by hand. */
async function recordTalk(page: Page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("chalkify:talk", "board-e2e");
    sessionStorage.setItem("chalkify:roadmap:board-e2e", JSON.stringify({ title: "Water", items: [{ id: "r1", title: "Evaporation", from: "plan", state: "todo" }] }));
    sessionStorage.setItem("seeded", "1");
  });
  await fakeDeepgram(page);
  await mockRoutes(page, [
    plan(0.95, draw({ kind: "note", style: "heading", text: "The water cycle" })),
    { ...plan(0.95, draw({ kind: "doodle", doodle: "water-cycle", title: "Water rising" })), covers: ["r1"] },
    plan(0.95, draw({ kind: "note", style: "text", text: "vapour" })),
  ]);
  await startListening(page);
  for (const [i, line] of ["Today, the water cycle.", "The sun warms the sea and water rises.", "That is vapour."].entries()) {
    await say(page, line);
    await expect.poll(() => aiShapes(page)).toHaveLength(i + 1);
    await page.waitForTimeout(1200);
  }
  // The teacher draws a box by hand: tldraw's own shape, drawn in the video by tldraw's own SVG.
  await page.evaluate(() => { (window as unknown as { __chalkEditor: { createShape(s: object): void } }).__chalkEditor.createShape({ type: "geo", x: -400, y: 0, props: { w: 120, h: 80 } }); });
  await page.waitForTimeout(1500);
  await page.getByTestId("mic-toggle").click(); // the last chunk is written
  await page.waitForTimeout(800);
}

const openPlayback = async (page: Page) => {
  await page.goto("/playback?s=board-e2e");
  await expect(page.getByTestId("playback-board")).toBeVisible({ timeout: 20_000 });
};

test("record, play back, seek, click a drawing, download the MP4: H.264 1280x720 30 fps with sound, the length of the talk", async ({ page, browserName }) => {
  test.setTimeout(180_000);
  await recordTalk(page);
  const head = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open("chalkify-playback", 1); r.onsuccess = () => ok(r.result); });
    return await new Promise<{ durationMs: number }>((ok) => { const r = db.transaction("headers").objectStore("headers").get("board-e2e"); r.onsuccess = () => ok(r.result); });
  });
  await openPlayback(page);
  await page.screenshot({ path: "test-results/playback-start.png" });
  // Topic markers from the roadmap: Evaporation was covered.
  await expect(page.getByRole("button", { name: "Jump to Evaporation" })).toBeVisible();
  // Play: the time moves.
  await page.getByTestId("playback-play").click();
  await expect.poll(async () => (await page.getByTestId("playback-time").textContent())!.split(" / ")[0]).not.toBe("0:00");
  await page.getByTestId("playback-play").click(); // pause
  // Seek to the end: the drawings are all there; a click on one jumps to just before it was said.
  await page.getByTestId("playback-seek").fill(String(head.durationMs - 200));
  await page.waitForTimeout(800);
  await page.screenshot({ path: "test-results/playback-end.png" });
  const before = await page.getByTestId("playback-seek").inputValue();
  const box = (await page.getByTestId("playback-board").boundingBox())!;
  let jumped = false;
  for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.3], [0.4, 0.5], [0.6, 0.6], [0.5, 0.7]]) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    if ((await page.getByTestId("playback-seek").inputValue()) !== before) { jumped = true; break; }
  }
  expect(jumped).toBe(true);
  // The download.
  const dl = page.waitForEvent("download");
  await page.getByTestId("playback-download").click();
  const file = "test-results/playback.mp4";
  await (await dl).saveAs(file);
  const p = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" })) as { streams: { codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string }[]; format: { duration: string } };
  const v = p.streams.find((s) => s.codec_type === "video")!, a = p.streams.find((s) => s.codec_type === "audio");
  fs.writeFileSync("test-results/playback-ffprobe.json", JSON.stringify(p, null, 2));
  expect([v.codec_name, v.width, v.height, v.r_frame_rate]).toEqual(["h264", 1280, 720, "30/1"]);
  // Firefox has no AAC encoder: the app falls back to Opus (and says so on the page).
  expect(a?.codec_name).toBe(browserName === "firefox" ? "opus" : "aac");
  expect(Math.abs(Number(p.format.duration) - head.durationMs / 1000)).toBeLessThanOrEqual(0.1);
});

test("an export can be cancelled midway", async ({ page }) => {
  test.setTimeout(120_000);
  await recordTalk(page);
  await openPlayback(page);
  await page.getByTestId("playback-download").click();
  await page.getByTestId("playback-cancel").click();
  await expect(page.getByTestId("playback-note")).toHaveText("Video cancelled.");
  await expect(page.getByTestId("playback-download")).toBeEnabled();
});

test("no VideoEncoder: the download is a WebM recorded as it plays, and the page says so", async ({ page }) => {
  test.setTimeout(150_000);
  await recordTalk(page);
  await page.addInitScript(() => { delete (window as { VideoEncoder?: unknown }).VideoEncoder; });
  await openPlayback(page);
  const dl = page.waitForEvent("download", { timeout: 90_000 });
  await page.getByTestId("playback-download").click();
  const file = "test-results/playback.webm";
  await (await dl).saveAs(file);
  await expect(page.getByTestId("playback-note")).toContainText("WebM");
  const p = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" })) as { format: { format_name: string }; streams: { codec_type: string }[] };
  expect(p.format.format_name).toContain("webm");
  expect(p.streams.some((s) => s.codec_type === "video")).toBe(true);
});

test("neither VideoEncoder nor MediaRecorder: the download says why; playback still works", async ({ page }) => {
  test.setTimeout(120_000);
  await recordTalk(page);
  await page.addInitScript(() => { delete (window as { VideoEncoder?: unknown }).VideoEncoder; delete (window as { MediaRecorder?: unknown }).MediaRecorder; });
  await openPlayback(page);
  await expect(page.getByTestId("playback-download")).toBeDisabled();
  await expect(page.getByTestId("playback-why")).toContainText("can't make videos");
  await page.getByTestId("playback-play").click();
  await expect.poll(async () => (await page.getByTestId("playback-time").textContent())!.split(" / ")[0]).not.toBe("0:00");
});

test("opened for one talk, Playback shows only that talk: it never asks for the list of the others", async ({ page }) => {
  test.setTimeout(120_000);
  await recordTalk(page);
  const lists: string[] = [];
  page.on("request", (r) => { if (new URL(r.url()).pathname === "/api/recordings") lists.push(r.url()); });
  await openPlayback(page);
  await expect(page.getByRole("combobox")).toHaveCount(0);
  expect(lists).toEqual([]);
});

test("no AAC encoder: the sound is Opus, and the page says so", async ({ page }) => {
  test.setTimeout(150_000);
  await recordTalk(page);
  await page.addInitScript(() => {
    const real = AudioEncoder.isConfigSupported.bind(AudioEncoder);
    AudioEncoder.isConfigSupported = (c: AudioEncoderConfig) => (c.codec.startsWith("mp4a") ? Promise.resolve({ supported: false, config: c }) : real(c));
  });
  await openPlayback(page);
  const dl = page.waitForEvent("download");
  await page.getByTestId("playback-download").click();
  const file = "test-results/playback-opus.mp4";
  await (await dl).saveAs(file);
  await expect(page.getByTestId("playback-note")).toContainText("Opus");
  const p = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", file], { encoding: "utf8" })) as { streams: { codec_type: string; codec_name: string }[] };
  expect(p.streams.find((s) => s.codec_type === "audio")!.codec_name).toBe("opus");
});

test("no recording yet: Playback says how to make one", async ({ page }) => {
  await page.goto("/playback");
  await expect(page.getByTestId("playback-empty")).toBeVisible({ timeout: 20_000 });
});

test("a code run plays back step by step, and the MP4 shows each step as the board did", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "the export frames are checked once; the export itself runs in every browser above");
  test.setTimeout(180_000);
  const lines = ["s = []", "s.append(3)", "s.append(5)", "s.pop()"];
  const item = { kind: "code", title: "A small stack", language: "Python", lines, notes: [] };
  const v = (items: string[]) => [{ view: "s", items }];
  const trace = { input: "push 3, push 5, pop", result: "3 is left.", views: [{ id: "s", kind: "stack", label: "s" }], steps: [
    { line: 1, say: "s starts empty.", set: v([]) }, { line: 2, say: "3 goes on top.", set: v(["3"]) }, { line: 3, say: "5 goes on top.", set: v(["3", "5"]) }, { line: 4, say: "5 comes off.", set: v(["3"]) },
  ] };
  await page.addInitScript(() => { sessionStorage.setItem("chalkify:talk", "code-e2e"); });
  await fakeDeepgram(page);
  await page.route("**/api/board/trace", (r) => r.fulfill({ json: { trace } }));
  await mockRoutes(page, [plan(0.95, draw(item, { ref: "c" }), { do: "animate", target: { ref: "c" }, motion: "run" })]);
  await startListening(page);
  await say(page, "Write a small stack in Python and run it.");
  // The whole run plays (about 2.7 s a step), then the mic stops.
  await expect.poll(() => page.evaluate(() => {
    const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { type: string; meta: Record<string, unknown> }[] } }).__chalkEditor;
    return (ed.getCurrentPageShapes().find((s) => s.type === "chalk-code")?.meta.run as { at: number } | undefined)?.at ?? null;
  }), { timeout: 10_000 }).not.toBeNull();
  const runAt = await page.evaluate(() => ((window as unknown as { __chalkEditor: { getCurrentPageShapes(): { type: string; meta: Record<string, unknown> }[] } }).__chalkEditor.getCurrentPageShapes().find((s) => s.type === "chalk-code")!.meta.run as { at: number }).at);
  await page.waitForTimeout(13_000);
  await page.getByTestId("mic-toggle").click();
  await page.waitForTimeout(800);
  const head = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open("chalkify-playback", 1); r.onsuccess = () => ok(r.result); });
    return await new Promise<{ startedAt: number; durationMs: number }>((ok) => { const r = db.transaction("headers").objectStore("headers").get("code-e2e"); r.onsuccess = () => ok(r.result); });
  });
  // Mid step 2 and mid step 3 (each step shows at least 2.2 s; its new parts have drawn in by 1.6 s).
  const at = (step: number) => runAt - head.startedAt + step * 2600 + 1900;
  await page.goto("/playback?s=code-e2e");
  await expect(page.getByTestId("playback-board")).toBeVisible({ timeout: 20_000 });
  for (const step of [1, 2]) {
    await page.getByTestId("playback-seek").fill(String(Math.round(at(step))));
    await page.waitForTimeout(1200);
    await page.getByTestId("playback-board").screenshot({ path: `test-results/playback-code-step${step + 1}.png` });
  }
  const dl = page.waitForEvent("download");
  await page.getByTestId("playback-download").click();
  const file = "test-results/playback-code.mp4";
  await (await dl).saveAs(file);
  const frames = [1, 2].map((step) => {
    const out = `test-results/playback-code-video-step${step + 1}.png`;
    execFileSync("ffmpeg", ["-y", "-v", "error", "-ss", (at(step) / 1000).toFixed(3), "-i", file, "-frames:v", "1", out]);
    return fs.readFileSync(out);
  });
  // The two steps look different in the video (the stack and the marked line changed).
  expect(frames[0]!.equals(frames[1]!)).toBe(false);
  const p = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_format", "-of", "json", file], { encoding: "utf8" })) as { format: { duration: string } };
  expect(Math.abs(Number(p.format.duration) - head.durationMs / 1000)).toBeLessThanOrEqual(0.1);
});
