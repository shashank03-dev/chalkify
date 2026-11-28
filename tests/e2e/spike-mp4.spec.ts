// MP4 export go/no-go spike (spec section 7, build step 10). Runs only with SPIKE=1, headed (Chrome for Testing: the
// hardware H.264 encoder is not in headless). It records a real talk of 40 drawings on the board, stretches it to 10
// minutes with three sync markers (a black square and a beep at the same moment), exports it, and measures:
// export time (go: at most 10 min), 10 sampled frames against the board showing the same moment (go: close match),
// and audio/video sync at the markers (go: within 40 ms). Numbers go to test-results/spike-mp4.json.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { aiShapes, draw, fakeDeepgram, mockRoutes, plan, say, startListening } from "./harness";

test.skip(!process.env.SPIKE, "the MP4 spike runs with SPIKE=1");
test.skip(({ browserName }) => browserName !== "chromium", "uses Chrome's fake audio file and its H.264 encoder");
test.use({ headless: false, viewport: { width: 1280, height: 720 }, permissions: ["microphone"], launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });
test.setTimeout(40 * 60_000);

/** SPIKE_S: seconds to export (default the full 10 minutes); the markers stay inside it. */
/** SPIKE_BITRATE / SPIKE_KEY_S: try another video bitrate (bits per second) or key-frame gap (seconds). */
const BITRATE = Number(process.env.SPIKE_BITRATE ?? 0), KEY_S = Number(process.env.SPIKE_KEY_S ?? 0);
const LEN = Number(process.env.SPIKE_S ?? 600) * 1000, MARKERS = [0.2, 0.5, 0.9].map((f) => Math.round(LEN * f));
const icons = ["server", "database", "browser", "phone", "cloud", "lock", "chart", "mail"];
/** 40 drawings of the kinds a talk has: headings, notes, picture diagrams, doodles, formulas, shapes. */
const items = Array.from({ length: 40 }, (_, i) => {
  switch (i % 6) {
    case 0: return { kind: "note", style: "heading", text: `Topic number ${i}` };
    case 1: return { kind: "note", style: "text", text: `a short note ${i}` };
    case 2: return { kind: "diagram", title: `Flow ${i}`, nodes: [0, 1, 2].map((k) => ({ id: `n${k}`, label: `${icons[(i + k) % icons.length]} ${i}`, icon: icons[(i + k) % icons.length] })), edges: [{ from: "n0", to: "n1" }, { from: "n1", to: "n2" }] };
    case 3: return { kind: "doodle", doodle: ["heart", "plant-cell", "lungs", "water-cycle"][i % 4], title: `Doodle ${i}` };
    case 4: return { kind: "formula", tex: `F_{${i}} = m a`, variables: [], title: `Formula ${i}` };
    default: return { kind: "shape", shape: ["circle", "square", "star", "triangle"][i % 4], title: `shape ${i}` };
  }
});

const sh = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
/** ffmpeg's report (it writes to stderr). */
const ffErr = (args: string[]) => String(spawnSync("ffmpeg", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).stderr);

/** The recording in this browser: events (time order), when it started, and its length. */
const readRecording = (page: Page) => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((ok, fail) => { const r = indexedDB.open("chalkify-playback", 1); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
  const all = <T,>(s: string) => new Promise<T[]>((ok) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => ok(r.result as T[]); });
  const [head] = await all<{ startedAt: number; durationMs: number }>("headers");
  const chunks = (await all<{ seg: number; seq: number; events: { t: number }[] }>("chunks")).sort((a, b) => a.seg - b.seg || a.seq - b.seq);
  db.close();
  return { startedAt: head!.startedAt, events: chunks.flatMap((c) => c.events as { t: number; k: string; [x: string]: unknown }[]) };
});

test("MP4 export spike: 10 minutes, 40 drawings", async ({ page }) => {
  await fakeDeepgram(page);
  await mockRoutes(page, items.map((it) => plan(0.95, draw(it))));
  await startListening(page);
  for (const [i] of items.entries()) {
    await say(page, `Line number ${i}.`);
    await expect.poll(() => aiShapes(page), { timeout: 15_000 }).toHaveLength(i + 1);
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(1700); // the last draw-in and camera glide
  await page.getByTestId("mic-toggle").click(); // stop: the rest is written
  await page.waitForTimeout(1500);
  const rec = await readRecording(page);
  expect(rec.events.length).toBeGreaterThan(40);

  // Stretch the talk to 10 minutes (same frames to make as a real 10-minute talk), add the sync markers and the voice.
  const background = await page.evaluate(() => getComputedStyle(document.querySelector(".tl-background") ?? document.body).backgroundColor);
  // Memory while it exports: every Chrome process's resident memory (bitmaps and encoder buffers live outside the JS
  // heap), and the page's JS heap, every 2 s.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const mem: { s: number; rssMB: number; heapMB: number }[] = [];
  const t0 = Date.now();
  const poll = setInterval(() => {
    const rss = sh("ps", ["-A", "-o", "rss=,command="]).split("\n").filter((l) => /Chrome for Testing|chrome-headless|Chromium/.test(l)).reduce((n, l) => n + Number(l.trim().split(/\s+/)[0] ?? 0), 0);
    void cdp.send("Performance.getMetrics").then((m) => mem.push({ s: Math.round((Date.now() - t0) / 1000), rssMB: Math.round(rss / 1024), heapMB: Math.round((m.metrics.find((x) => x.name === "JSHeapUsedSize")?.value ?? 0) / 2 ** 20) })).catch(() => undefined);
  }, 2000);
  const result = await page.evaluate(async ({ rec, LEN, MARKERS, background, BITRATE, KEY_S }) => {
    const [ex, rp] = await (window as unknown as { __chalkPlayback: () => Promise<[typeof import("../../src/playback/export"), typeof import("../../src/playback/replay")]> }).__chalkPlayback();
    type E = { t: number; k: string; [x: string]: unknown };
    const last = Math.max(...rec.events.map((e: E) => e.t)), f = (LEN - 10_000) / last;
    const stretch = (r: { meta?: { appear_at?: number } }) => (r.meta?.appear_at ? { ...r, meta: { ...r.meta, appear_at: rec.startedAt + (r.meta.appear_at - rec.startedAt) * f } } : r);
    const events: E[] = rec.events.map((e: E) => ({ ...e, t: e.t * f, ...(e.k === "store" ? { added: (e.added as never[]).map(stretch), updated: (e.updated as never[]).map(stretch) } : {}), ...(e.k === "snapshot" ? { records: (e.records as never[]).map(stretch) } : {}) }));
    // Markers: a black square at the top left of the screen for 1 s, and a beep, at the same moment.
    const replay = new rp.Replay(events);
    MARKERS.forEach((m: number, i: number) => {
      const s = replay.at(m), c = s.camera ?? { x: 0, y: 0, z: 1 };
      const id = `shape:marker${i}`;
      const rec2 = { id, typeName: "shape", type: "chalk-freeform", parentId: s.page, index: "zzzz", x: 20 / c.z - c.x, y: 20 / c.z - c.y, rotation: 0, isLocked: false, opacity: 1, props: { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" fill="#000"/></svg>`, w: 100 / c.z, h: 100 / c.z, ai: false }, meta: {} };
      events.push({ t: m, k: "store", added: [rec2], updated: [], removed: [] }, { t: m + 1000, k: "store", added: [], updated: [], removed: [id] });
    });
    events.sort((a, b) => a.t - b.t);
    const rate = 48_000, audio = new AudioBuffer({ length: (LEN / 1000) * rate, numberOfChannels: 1, sampleRate: rate });
    const ch = audio.getChannelData(0);
    for (const m of MARKERS) for (let i = 0; i < rate * 0.2; i++) ch[Math.round((m / 1000) * rate) + i] = 0.6 * Math.sin((2 * Math.PI * 1000 * i) / rate);
    const r = await ex.exportVideo({ events, startedAt: rec.startedAt, durationMs: LEN, audio, background, ...(BITRATE ? { bitrate: BITRATE } : {}), ...(KEY_S ? { keyFrameS: KEY_S } : {}) });
    (window as unknown as { __spikeEvents: E[] }).__spikeEvents = events;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(r.blob);
    a.download = "spike.mp4";
    document.body.append(a);
    return { ms: r.ms, times: r.times, video: r.video, audio: r.audio, frames: r.frames, looks: r.looks, skipped: r.skipped, bytes: r.blob.size };
  }, { rec, LEN, MARKERS, background, BITRATE, KEY_S }).finally(() => clearInterval(poll));
  const peak = { rssMB: Math.max(...mem.map((m) => m.rssMB)), heapMB: Math.max(...mem.map((m) => m.heapMB)) };
  fs.mkdirSync("logs/spike", { recursive: true });
  fs.writeFileSync(`logs/spike/export-${LEN / 1000}s${BITRATE ? `-${BITRATE}bps` : ""}${KEY_S ? `-k${KEY_S}` : ""}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify({ ...result, peak, mem }, null, 2)); // kept even if a later step fails

  // The link sits under the board (never clickable for a user): click it from script.
  const dl = page.waitForEvent("download");
  await page.evaluate(() => (document.querySelector("a[download]") as HTMLAnchorElement).click());
  fs.mkdirSync("test-results/spike", { recursive: true });
  const file = "test-results/spike/spike.mp4";
  await (await dl).saveAs(file);

  // ffprobe: codec, size, rate, duration, audio.
  const probe = JSON.parse(sh("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file])) as { streams: { codec_type: string; codec_name: string; profile?: string; width?: number; height?: number; r_frame_rate?: string }[]; format: { duration: string } };

  // Sync: when each square appears in the picture, and when each beep starts in the sound.
  const yavg = ffErr(["-i", file, "-vf", "crop=60:60:30:30,signalstats,metadata=print:key=lavfi.signalstats.YAVG", "-an", "-f", "null", "-"]);
  const frames = [...yavg.matchAll(/pts_time:([\d.]+)[\s\S]*?YAVG=([\d.]+)/g)].map((m) => ({ t: Number(m[1]), y: Number(m[2]) }));
  const silence = ffErr(["-i", file, "-af", "silencedetect=noise=-30dB:d=0.5", "-vn", "-f", "null", "-"]);
  const onsets = [...silence.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const sync = MARKERS.map((m) => {
    const v = frames.find((x) => x.t >= m / 1000 - 0.5 && x.y < 40)?.t ?? NaN;
    const a = onsets.find((x) => Math.abs(x - m / 1000) < 1) ?? NaN;
    return { marker: m / 1000, videoAt: v, audioAt: a, diffMs: Math.round(Math.abs(v - a) * 1000) };
  });

  // 10 frames against the board showing the same moment (store, camera and boil clock from the recording).
  await page.addStyleTag({ content: ".tlui-layout, main > div.pointer-events-none, [data-testid=side-panel], [data-testid=panel-tab] { display: none !important; }" });
  // Sampled clear of the markers' 1 s windows (at 0.2, 0.5 and 0.9 of the length).
  const times = Array.from({ length: 10 }, (_, i) => Math.round(LEN * (0.04 + i * 0.1)));
  const diffs: { t: number; ssim: number; psnr: number }[] = [];
  for (const t of times) {
    const ref = `test-results/spike/ref-${t}.png`, out = `test-results/spike/out-${t}.png`;
    await page.evaluate(async (t) => {
      const [, rp, fa, boil] = await (window as unknown as { __chalkPlayback: () => Promise<[unknown, typeof import("../../src/playback/replay"), typeof import("../../src/canvas/animation/frameAt"), typeof import("../../src/canvas/animation/boil")]> }).__chalkPlayback();
      const events = (window as unknown as { __spikeEvents: { t: number; k: string }[] }).__spikeEvents;
      const s = new rp.Replay(events).at(t);
      const ed = (window as unknown as { __chalkEditor: { store: { put(r: unknown[]): void; remove(ids: string[]): void; allRecords(): { id: string; typeName: string }[] }; setCamera(c: unknown): void; setCurrentPage(p: string): void } }).__chalkEditor;
      const shapes = [...s.records.values()].map((l) => ({ ...l.rec, meta: { ...(l.rec.meta as object), appear_at: 1 } }));
      ed.store.remove(ed.store.allRecords().filter((r) => r.typeName === "shape").map((r) => r.id));
      ed.store.put(shapes.filter((r) => r.typeName !== "shape"));
      ed.store.put(shapes.filter((r) => r.typeName === "shape"));
      ed.setCurrentPage(s.page);
      ed.setCamera(s.camera);
      document.documentElement.setAttribute(boil.BOIL_CLOCK, String(fa.boilAt(t, boil.BOIL_CLOCK_FRAMES)));
    }, t);
    await page.waitForTimeout(400);
    await page.screenshot({ path: ref });
    sh("ffmpeg", ["-y", "-v", "error", "-ss", String(t / 1000 + 0.001), "-i", file, "-frames:v", "1", out]);
    const cmp = ffErr(["-i", ref, "-i", out, "-lavfi", "[0:v]format=rgb24[a];[1:v]format=rgb24[b];[a][b]ssim;[0:v][1:v]psnr", "-f", "null", "-"]);
    diffs.push({ t, ssim: Number(/All:([\d.]+)/.exec(cmp)?.[1]), psnr: Number(/average:([\d.inf]+)/.exec(cmp)?.[1]) });
  }

  const report = { exportMs: Math.round(result.ms), exportMin: +(result.ms / 60000).toFixed(2), ...result, probe: { streams: probe.streams.map((s) => ({ type: s.codec_type, codec: s.codec_name, profile: s.profile, w: s.width, h: s.height, rate: s.r_frame_rate })), duration: Number(probe.format.duration) }, sync, frames: diffs };
  fs.writeFileSync("test-results/spike-mp4.json", JSON.stringify(report, null, 2));
  fs.mkdirSync("logs/spike", { recursive: true });
  fs.writeFileSync(`logs/spike/mp4-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify(report, null, 2));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
});
