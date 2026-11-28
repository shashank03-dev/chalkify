// Shared by the live co-presenter smoke (live-lesson.spec.ts, live-demo.spec.ts). Live smoke of the co-presenter build (spec section 11): one lesson and one demo, spoken by macOS `say` through
// Chromium's fake mic, with real Deepgram and the real model; each recorded, played back in the app and exported.
// The MP4 is checked with ffprobe (H.264, 1280x720, 30 fps, the length of the recording within 0.1 s, sound) and 10
// frames are compared with in-app playback. Run: LIVE=1 E2E_PORT=3001 pnpm exec playwright test tests/e2e/live-lesson.spec.ts tests/e2e/live-demo.spec.ts --workers=1
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { expect, type Page } from "@playwright/test";
import { canSay, talkWav } from "./audio";

export const log = (s: string) => process.stdout.write(`${s}\n`);

export const LESSON = ["Today we will learn the water cycle.", "The sun heats the sea and the water turns into vapour that rises.", "High up, the vapour cools and forms clouds.", "Let me put it differently: think of it as a giant loop of water.", "When the drops get heavy they fall as rain."];
export const DEMO = ["Hi everyone, this is Chalkify.", "Your voice goes from the browser to Deepgram, which turns it into text.", "Then the app server asks Gemini what to draw.", "Finally the board draws it by hand."];
export const SCRIPT = "Hi, this is Chalkify. Your voice goes from the browser to Deepgram, which turns it into text. Then the app server asks Gemini what to draw. Finally the board draws it by hand and the camera follows.";
export const wav = { lesson: canSay ? talkWav("live-lesson", LESSON) : "", demo: canSay ? talkWav("live-demo", DEMO) : "" };

/** After the talk: Playback plays it, 10 frames match the MP4, and ffprobe checks the file. */
export async function playbackAndExport(page: Page, name: string) {
  const talk = new URL(page.url()).searchParams.get("s")!;
  const head = await page.evaluate(async (talk) => {
    const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open("chalkify-playback", 1); r.onsuccess = () => ok(r.result); });
    return await new Promise<{ durationMs: number }>((ok) => { const r = db.transaction("headers").objectStore("headers").get(talk); r.onsuccess = () => ok(r.result); });
  }, talk);
  await page.goto(`/playback?s=${encodeURIComponent(talk)}`);
  await expect(page.getByTestId("playback-board")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("playback-play").click();
  await page.waitForTimeout(1500);
  await page.getByTestId("playback-play").click();
  const dl = page.waitForEvent("download", { timeout: 300_000 });
  await page.getByTestId("playback-download").click();
  const file = `test-results/live-${name}.mp4`;
  await (await dl).saveAs(file);
  const p = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" })) as { streams: { codec_type: string; codec_name: string; profile?: string; width?: number; height?: number; r_frame_rate?: string }[]; format: { duration: string } };
  fs.writeFileSync(`test-results/live-${name}-ffprobe.json`, JSON.stringify(p, null, 2));
  const v = p.streams.find((s) => s.codec_type === "video")!, a = p.streams.find((s) => s.codec_type === "audio");
  log(`${name} ffprobe: ${v.codec_name} ${v.profile} ${v.width}x${v.height} ${v.r_frame_rate}; audio ${a?.codec_name}; duration ${p.format.duration} s vs recording ${head.durationMs / 1000} s`);
  expect([v.codec_name, v.width, v.height, v.r_frame_rate]).toEqual(["h264", 1280, 720, "30/1"]);
  expect(a).toBeTruthy();
  expect(Math.abs(Number(p.format.duration) - head.durationMs / 1000)).toBeLessThanOrEqual(0.1);
  // 10 frames: in-app playback (its canvas) against the same moment of the MP4.
  const ssims: number[] = [];
  for (let i = 0; i < 10; i++) {
    const t = Math.round((head.durationMs * (i + 0.5)) / 10 / 100) * 100;
    await page.getByTestId("playback-seek").fill(String(t));
    await page.waitForTimeout(700);
    const png = await page.evaluate(() => (document.querySelector("[data-testid=playback-board]") as HTMLCanvasElement).toDataURL("image/png"));
    const ref = `test-results/live-${name}-app-${i}.png`, out = `test-results/live-${name}-mp4-${i}.png`;
    fs.writeFileSync(ref, Buffer.from(png.split(",")[1]!, "base64"));
    execFileSync("ffmpeg", ["-y", "-v", "error", "-ss", String(t / 1000 + 0.001), "-i", file, "-frames:v", "1", out]);
    const cmp = String(spawnSync("ffmpeg", ["-i", ref, "-i", out, "-lavfi", "[0:v]format=rgb24[a];[1:v]format=rgb24[b];[a][b]ssim", "-f", "null", "-"], { encoding: "utf8" }).stderr);
    ssims.push(Number(/All:([\d.]+)/.exec(cmp)?.[1]));
  }
  log(`${name} frames vs in-app playback, SSIM: ${ssims.join(", ")}`);
  for (const s of ssims) expect(s).toBeGreaterThan(0.95);
}

