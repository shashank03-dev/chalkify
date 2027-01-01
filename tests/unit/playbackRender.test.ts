// @vitest-environment jsdom
// The browser side of Playback and the MP4 export: looks (draw-in, grow-in, boil, morph, flow dots, wiggle), the frame
// renderer, the audio timeline and the exporter, with the browser's image and video APIs stubbed.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.CSS ??= { escape: (s: string) => s.replace(/["\\]/g, "\\$&") };
  Object.assign(window, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
});

const mb = vi.hoisted(() => ({ added: [] as number[], audio: 0, finalized: 0, cancelled: 0, fail: false }));
vi.mock("mediabunny", () => ({
  Output: class { start = async () => {}; finalize = async () => { mb.finalized++; }; cancel = async () => { mb.cancelled++; }; addVideoTrack() {} addAudioTrack() {} },
  Mp4OutputFormat: class {},
  BufferTarget: class { buffer = new ArrayBuffer(8); },
  CanvasSource: class { add = async (t: number) => { if (mb.fail) throw new Error("encoder"); mb.added.push(t); }; },
  AudioBufferSource: class { add = async () => { mb.audio++; }; },
}));

import { codeFrameAt, inlineImages, lookAt, LookCache, lookSvg, markupOf, planOf, rasterise } from "@/playback/looks";
import { stepMs, type Trace } from "@/board/trace";
import { FrameRenderer } from "@/playback/frame";
import { timelineAudio } from "@/playback/audio";
import { exportSupport, exportVideo, makeVideo, pickWebm, VIDEO } from "@/playback/export";
import { INK_PAD, inkFallback, type InkEditor } from "@/playback/ink";
import { Replay, type Rec } from "@/playback/replay";
import type { Timed } from "@/playback/chunks";
import { buildShape } from "@/board/tldrawPort";
import { MOTION } from "@/canvas/animation/motion";
import { morphSvg, openingProps, type OpeningLook } from "@/demo/opening";
import type { Item } from "@/board/types";

/** An AudioBuffer stand-in (jsdom has none). */
class FakeAudioBuffer {
  readonly length: number; readonly sampleRate: number; readonly numberOfChannels: number; private data: Float32Array[];
  constructor(o: { length: number; numberOfChannels: number; sampleRate: number }) { this.length = o.length; this.sampleRate = o.sampleRate; this.numberOfChannels = o.numberOfChannels; this.data = Array.from({ length: o.numberOfChannels }, () => new Float32Array(o.length)); }
  getChannelData(c: number) { return this.data[c]!; }
  copyToChannel(src: Float32Array, c: number) { this.data[c]!.set(src); }
}
const bitmap = (w = 10, h = 10) => ({ width: w, height: h, close: vi.fn() }) as unknown as ImageBitmap;
const drawn: { x: number; y: number; w: number; h: number }[] = [];
const ctx2d = () => ({ setTransform() {}, fillRect() {}, save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, set fillStyle(_v: string) {}, set globalAlpha(_v: number) {}, drawImage: (_b: unknown, x: number, y: number, w: number, h: number) => drawn.push({ x, y, w, h }) });

beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.AudioBuffer = FakeAudioBuffer;
  g.OffscreenCanvas = class { getContext() { return ctx2d(); } };
  g.createImageBitmap = vi.fn(async (_i: unknown, o: { resizeWidth: number; resizeHeight: number }) => bitmap(o.resizeWidth, o.resizeHeight));
  Object.defineProperty(HTMLImageElement.prototype, "decode", { configurable: true, value: function (this: HTMLImageElement) { return this.src.includes("broken") ? Promise.reject(new Error("bad")) : Promise.resolve(); } });
  URL.createObjectURL = vi.fn((b: Blob) => (b.size === 0 ? "blob:broken" : "blob:ok"));
  URL.revokeObjectURL = vi.fn();
  g.VideoEncoder = { isConfigSupported: vi.fn(async (c: { codec: string }) => ({ supported: c.codec === VIDEO.main })) };
  g.AudioEncoder = { isConfigSupported: vi.fn(async (c: { codec: string }) => ({ supported: c.codec === VIDEO.aac })) };
});
beforeEach(() => { drawn.length = 0; Object.assign(mb, { added: [], audio: 0, finalized: 0, cancelled: 0, fail: false }); });

/** A board record for an item, as the store keeps it. */
const rec = (item: Item, id: string, more: Partial<Rec> = {}, meta: object = {}): Rec => {
  const b = buildShape(item, id)!;
  return { id, typeName: "shape", type: b.type, x: 0, y: 0, parentId: "page:1", index: "a1", opacity: 1, props: b.props, meta: { origin: "ai", base_w: b.w, base_h: b.h, ...meta }, ...more } as Rec;
};
const diagram: Item = { kind: "diagram", title: "Flow", nodes: [{ id: "a", label: "server", icon: "server" }, { id: "b", label: "database", icon: "database" }], edges: [{ from: "a", to: "b" }] };

describe("looks", () => {
  it("markup for each kind Chalkify draws; nothing for another kind or a shape with no size", async () => {
    for (const item of [diagram, { kind: "note", style: "text", text: "pump" }, { kind: "formula", tex: "F = m a", variables: [{ symbol: "F", meaning: "force" }], title: "F" }] as Item[]) {
      const m = (await markupOf(rec(item, "shape:x")))!;
      expect(m.svg.startsWith("<svg")).toBe(true);
      expect(m.svg).toContain("chalk-grain");
    }
    expect(await markupOf({ id: "shape:g", typeName: "shape", type: "geo", props: { w: 10, h: 10 } })).toBeNull();
    expect(await markupOf({ id: "shape:g", typeName: "shape", type: "chalk-hand", props: { w: 0, h: 10 } })).toBeNull();
    // A drawing with a tone, and one drawn before seeds and base sizes were kept.
    const toned = rec({ kind: "note", style: "text", text: "hot" }, "shape:t", {}, { tone: "red" });
    expect((await markupOf(toned))!.svg).toContain("#D93D42");
    const old = rec({ kind: "note", style: "text", text: "x" }, "shape:o");
    (old.props as Record<string, unknown>).seed = "";
    (old.meta as Record<string, unknown>).base_w = undefined;
    expect(await markupOf(old)).not.toBeNull();
  });

  it("the freeform's own size is replaced, never repeated (an image decoder refuses that)", async () => {
    const m = (await markupOf(rec(diagram, "shape:d")))!;
    const inner = /<svg[^>]*>/g;
    const tags = m.svg.match(inner)!;
    for (const t of tags) expect((t.match(/\swidth=/g) ?? []).length).toBeLessThanOrEqual(1);
  });

  it("draw-in frames show more each frame; a boil variant keeps one of each group; a grow-in reveals only its parts", async () => {
    const m = (await markupOf(rec(diagram, "shape:d")))!;
    const p = planOf(m.svg);
    expect(p.frames).toBeGreaterThan(0);
    const hidden = (s: string) => (s.match(/display="none"/g) ?? []).length + (s.match(/opacity="0"/g) ?? []).length;
    expect(hidden(lookSvg(m.svg, { reveal: 0 }))).toBeGreaterThan(hidden(lookSvg(m.svg, { reveal: p.frames })));
    const v1 = lookSvg(m.svg, { variant: 1 });
    expect(v1).not.toContain('data-boil-variant="0"');
    expect(v1).toContain('data-boil-variant="1"');
    expect(lookSvg(m.svg, { variant: 5 })).toContain('data-boil-variant="2"'); // clock 5 on a group of 3
    const grow = lookSvg(m.svg, { reveal: 0, parts: ["b"] });
    expect(hidden(grow)).toBeLessThan(hidden(lookSvg(m.svg, { reveal: 0 })));
    expect(lookSvg(m.svg, { variant: 0, wiggle: { part: "a", deg: -4.8 } })).toContain("rotate(-4.8deg)");
  });

  it("which look at a time: the draw-in frame while drawing on, else the boil clock; never for a drawing with no appear time", () => {
    expect(lookAt(250, 0, 10)).toEqual({ reveal: 2 });
    expect(lookAt(5000, 0, 10)).toEqual({ variant: 2 });
    expect(lookAt(-50, 0, 10)).toEqual({ variant: 5 });
    expect(lookAt(250, null, 10)).toEqual({ variant: 2 });
  });

  it("an opening morph's frame k, and its finished step after", async () => {
    const from: OpeningLook = { stage: "problem", text: "slide decks", fontPx: 72, ink: "#6B6C75", underline: false };
    const to: OpeningLook = { stage: "name", text: "Chalkify", fontPx: 112, ink: "#3B3FD8", underline: true };
    const props = openingProps(to, "s", 400, 140);
    const r: Rec = { id: "shape:o", typeName: "shape", type: "chalk-opening", x: 0, y: 0, parentId: "page:1", index: "a1", props, meta: { morph: { from, at: 1000, dx: 0 } } };
    const m = (await markupOf(r))!;
    expect(m.morph!.frames).toBe(Math.round(morphSvg(from, to, "s").ms / MOTION.frameMs));
    const f2 = lookSvg(m.svg, { morph: 2 }, m);
    expect(f2).not.toContain("chalk-mend");
    expect((f2.match(/<g style="animation-delay/g) ?? []).length).toBe(1);
    const still: Rec = { ...r, meta: {} };
    expect((await markupOf(still))!.morph).toBeUndefined();
  });

  it("flow dots: each dot that is moving, where it is; the rest hidden", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle r="9" fill="red" opacity="0"><set attributeName="opacity" to="1" begin="0ms" dur="600ms"/><animateMotion path="M0.0 0.0 L60.0 0.0 L60.0 30.0" begin="0ms" dur="600ms" calcMode="discrete"/></circle><circle r="9" opacity="0"><animateMotion path="M0 0" begin="0ms" dur="600ms"/></circle><circle r="2"/></svg>`;
    const r: Rec = { id: "shape:f", typeName: "shape", type: "chalk-freeform", parentId: "page:1", index: "a1", props: { svg, w: 100, h: 100, ai: true }, meta: { origin: "motion" } };
    const m = (await markupOf(r))!;
    expect(m.dots).toBe(true);
    const at3 = lookSvg(m.svg, { dots: 3 });
    expect(at3).toContain('cx="45"');
    expect(at3).toContain('opacity="1"');
    expect(lookSvg(m.svg, { dots: 9 })).not.toContain('opacity="1"'); // past its time
    expect(lookSvg(m.svg, { dots: -1 })).not.toContain('opacity="1"');
    const zero = `<svg xmlns="http://www.w3.org/2000/svg"><circle><animateMotion path="M5 5 L5 5" dur="600ms"/></circle></svg>`;
    expect(lookSvg(zero, { dots: 1 })).toContain('cx="5"');
  });

  it("pictures it links to are inlined once; one that can't be fetched stays as it was", async () => {
    const f = vi.fn(async (u: string) => (u.includes("missing") ? new Response("", { status: 404 }) : u.includes("down") ? Promise.reject(new Error("net")) : new Response(new Blob(["png"], { type: "image/png" }))));
    const out = await inlineImages(`<image href="/team/a.png"/><image href="/team/a.png"/><image href="/missing.png"/><image href="https://x.example/down.png"/>`, f as never);
    expect(out).toContain(`href="data:`); // (jsdom drops the blob type; the browser keeps image/png)
    expect(out).not.toContain('href="/team/a.png"');
    expect(out).toContain('href="/missing.png"');
    expect(out).toContain('href="https://x.example/down.png"');
    expect(f).toHaveBeenCalledTimes(3);
    expect(await inlineImages("<g/>")).toBe("<g/>");
  });

  it("rasterises at a scale; says what could not be drawn", async () => {
    const b = await rasterise("<svg/>", 100, 50, 2);
    expect([b.width, b.height]).toEqual([200, 100]);
    await expect(rasterise("", 10, 10, 1)).rejects.toThrow("could not draw a look");
  });

  it("the cache keeps bitmaps until it is full, dropping the oldest", async () => {
    const c = new LookCache(10 * 10 * 4 * 2);
    const make = vi.fn(async () => bitmap());
    await c.get("a", make);
    await c.get("a", make);
    expect(make).toHaveBeenCalledTimes(1);
    await c.get("b", make);
    await c.get("a", make); // a is now the newest
    await c.get("c", make);
    expect(c.size).toBe(2);
    expect(c.used).toBe(10 * 10 * 4 * 2);
    expect(await c.get("b", make)).toBeTruthy();
    expect(make).toHaveBeenCalledTimes(4); // b was dropped and made again
    expect(new LookCache().used).toBe(0);
  });
});

describe("FrameRenderer", () => {
  const page = "page:1";
  const ev = (records: Rec[], more: object[] = []): Timed[] => [{ t: 0, k: "snapshot", records, page, camera: { x: 0, y: 0, z: 1 }, screen: { w: 1280, h: 720 } }, ...more].map((e) => ({ t: 0, k: "", ...e }));

  it("draws each drawing on the page in layer order where the camera puts it; skips what is off screen or elsewhere; hits find it", async () => {
    const a = rec(diagram, "shape:a", { x: 100, y: 50, index: "a2" }), b = rec({ kind: "note", style: "text", text: "pump" }, "shape:b", { x: 0, y: 0, index: "a1" });
    const off = rec({ kind: "note", style: "text", text: "far" }, "shape:off", { x: 99_999 }), other = rec({ kind: "note", style: "text", text: "p2" }, "shape:p2", { parentId: "page:2" });
    const r = new FrameRenderer({ startedAt: 0, background: "#fff" });
    await r.draw(ctx2d() as never, new Replay(ev([a, b, off, other])).at(5000), 1280, 720);
    expect(drawn.map((d) => [d.x, d.y])).toEqual([[0, 0], [100, 50]]);
    expect(r.hit(110, 60)).toBe("shape:a");
    expect(r.hit(-5, -5)).toBeNull();
  });

  it("moves turn the drawing; a teacher's shape is drawn from tldraw's SVG, or skipped with none", async () => {
    const a = rec(diagram, "shape:a");
    const ink: Rec = { id: "shape:ink", typeName: "shape", type: "draw", x: 10, y: 10, parentId: page, index: "a3", props: {}, meta: {} };
    const far: Rec = { ...ink, id: "shape:inkfar" };
    const motions = [{ t: 100, k: "motion", id: "shape:a", motion: "pulse" }, { t: 100, k: "motion", id: "shape:a", motion: "spin" }, { t: 100, k: "motion", id: "shape:a", motion: "shake" }, { t: 100, k: "motion", id: "shape:a", motion: "wiggle", part: "a" }];
    const fallback = vi.fn(async (r: Rec) => (r.id === "shape:inkfar" ? { svg: "<svg/>", x: 99_999, y: 0, w: 5, h: 5 } : { svg: "<svg/>", x: 10, y: 10, w: 20, h: 20 }));
    const r = new FrameRenderer({ startedAt: 0, background: "#fff", fallback });
    await r.draw(ctx2d() as never, new Replay(ev([a, ink, far], motions)).at(400), 1280, 720);
    expect(drawn.at(-1)).toEqual({ x: 10, y: 10, w: 20, h: 20 });
    const bare = new FrameRenderer({ startedAt: 0, background: "#fff" });
    await bare.draw(ctx2d() as never, new Replay(ev([ink])).at(0), 1280, 720);
    await bare.draw(ctx2d() as never, new Replay(ev([ink])).at(0), 1280, 720); // asked once, remembered
    expect([...bare.skipped]).toEqual(["draw"]);
  });

  it("picks the look: morph, grow-in, draw-in, wiggle, dots; reduced motion shows drawings whole", async () => {
    const appear = rec(diagram, "shape:a", {}, { appear_at: 1000 });
    const grow = rec(diagram, "shape:g", { x: 400 }, { grow: { at: 1000, parts: ["b"] } });
    const raster = vi.mocked(createImageBitmap);
    const r = new FrameRenderer({ startedAt: 0, background: "#fff" });
    raster.mockClear();
    await r.draw(ctx2d() as never, new Replay(ev([appear, grow], [{ t: 900, k: "motion", id: "shape:a", motion: "wiggle", part: "a" }])).at(1100), 1280, 720);
    expect(raster).toHaveBeenCalledTimes(2);
    await r.draw(ctx2d() as never, new Replay(ev([appear, grow], [{ t: 4900, k: "motion", id: "shape:a", motion: "wiggle", part: "a" }])).at(5000), 1280, 720);
    const reduced = new FrameRenderer({ startedAt: 0, background: "#fff", reduced: true });
    await reduced.draw(ctx2d() as never, new Replay(ev([appear], [{ t: 1000, k: "motion", id: "shape:a", motion: "pulse" }])).at(1100), 1280, 720);
    expect(drawn.length).toBeGreaterThan(0);
  });

  it("no camera known yet: the page at its origin", async () => {
    const r = new FrameRenderer({ startedAt: 0, background: "#fff" });
    await r.draw(ctx2d() as never, new Replay([{ t: 0, k: "snapshot", records: [rec({ kind: "note", style: "text", text: "x" }, "shape:a")], page }]).at(0), 1280, 720);
    expect(drawn[0]).toMatchObject({ x: 0, y: 0 });
  });
});

describe("code runs in Playback and the export", () => {
  const page = "page:1";
  const LINES = ["s = []", "s.append(3)", "s.pop()"];
  const code: Item = { kind: "code", title: "Stack", language: "Python", lines: LINES, notes: [] };
  const TRACE: Trace = { input: "push 3", result: "empty again", views: [{ id: "s", kind: "stack", label: "s" }], steps: [
    { line: 2, say: "3 on top", set: { s: { items: ["3"], pairs: [], edges: [], marks: [] } } },
    { line: 3, say: "3 comes off", set: { s: { items: [], pairs: [], edges: [], marks: [] } } },
  ] };
  /** A code drawing as the store keeps it once it has run: its trace in the payload, the run's start in meta. */
  const ran = (id: string, run: unknown, more: Partial<Rec> = {}) => {
    const r = rec(code, id, more);
    const props = r.props as Record<string, unknown>;
    props.payload = JSON.stringify({ ...JSON.parse(String(props.payload)), trace: TRACE });
    (r.meta as Record<string, unknown>).run = run;
    return r;
  };
  const keys = (r: FrameRenderer) => [...(r.cache as unknown as { m: Map<string, unknown> }).m.keys()].join("\n");

  it("markup of the program; of a run, every frame by step; a broken payload draws nothing", async () => {
    const plain = (await markupOf(rec(code, "shape:c")))!;
    expect(plain.svg).toContain('data-part="l2"');
    expect(plain.code!.run).toBeNull();
    expect(plain.code!.data.trace).toBeUndefined();
    const m = (await markupOf(ran("shape:r", { at: 1000, from: 0 })))!;
    expect(m.code!.run).toEqual({ at: 1000, from: 0 });
    expect(m.svg).toContain('data-label="Runs with: push 3"'); // before it starts
    expect(lookSvg(m.svg, { variant: 0, code: { step: 1, done: false } }, m)).toContain('data-label="Step 2 of 2: 3 comes off"');
    expect(lookSvg(m.svg, { variant: 0, code: { step: 1, done: true } }, m)).toContain('data-label="Result: empty again"');
    const broken = rec(code, "shape:b");
    (broken.props as Record<string, unknown>).payload = "{";
    expect(await markupOf(broken)).toBeNull();
  });

  it("the step at a moment comes from the run state alone, as on the board", async () => {
    const m = (await markupOf(ran("shape:r", { at: 1000, from: 0 })))!;
    expect(codeFrameAt(m.code!, 999)).toBeNull();
    expect(codeFrameAt(m.code!, 1000)).toEqual({ frame: { step: 0, done: false }, since: 1000 });
    const one = stepMs(TRACE.steps[0]!), two = stepMs(TRACE.steps[1]!);
    expect(codeFrameAt(m.code!, 1000 + one)).toEqual({ frame: { step: 1, done: false }, since: 1000 + one });
    expect(codeFrameAt(m.code!, 1000 + one + two)).toEqual({ frame: { step: 1, done: true }, since: 1000 + one + two });
    expect(codeFrameAt((await markupOf(rec(code, "shape:c")))!.code!, 5000)).toBeNull();
    expect(codeFrameAt((await markupOf(ran("shape:n", null)))!.code!, 5000)).toBeNull();
  });

  it("renders each step: its new parts drawing in, then boiling; under reduced motion, the step whole", async () => {
    const startedAt = 10_000, one = stepMs(TRACE.steps[0]!);
    const r = new FrameRenderer({ startedAt, background: "#fff" });
    const c = ran("shape:r", { at: startedAt + 1000, from: 0 });
    await r.draw(ctx2d() as never, new Replay(ev([c])).at(1200), 1280, 720);
    expect(keys(r)).toMatch(/"reveal":2,"parts":\["now","say","s\.i0"\],"code":\{"step":0,"done":false\}/);
    await r.draw(ctx2d() as never, new Replay(ev([c])).at(1000 + one + MOTION.maxRevealMs + 100), 1280, 720);
    expect(keys(r)).toMatch(/"variant":\d,"code":\{"step":1,"done":false\}/);
    await r.draw(ctx2d() as never, new Replay(ev([c])).at(500), 1280, 720); // before the run: the program
    expect(keys(r).split("\n").at(-1)).not.toContain('"code"');
    const reduced = new FrameRenderer({ startedAt, background: "#fff", reduced: true });
    await reduced.draw(ctx2d() as never, new Replay(ev([c])).at(1200), 1280, 720);
    expect(keys(reduced)).toContain('{"variant":0,"code":{"step":0,"done":false}}');
  });

  function ev(records: Rec[]): Timed[] {
    return [{ t: 0, k: "snapshot", records, page, camera: { x: 0, y: 0, z: 1 }, screen: { w: 1280, h: 720 } } as unknown as Timed];
  }
});

describe("timelineAudio", () => {
  const head = { talk: "t", startedAt: 0, durationMs: 3000, segs: [{ seg: 0, at: 0, mime: "audio/webm" }, { seg: 1, at: 2000 }, { seg: 2, at: 2500 }] };
  const chunk = (seg: number, audio?: Blob) => ({ talk: "t", seg, seq: 0, events: [], ...(audio ? { audio } : {}) });
  const decode = vi.fn(async (b: ArrayBuffer) => {
    if (b.byteLength === 3) throw new Error("bad");
    const a = new FakeAudioBuffer({ length: 1000, numberOfChannels: 1, sampleRate: 1000 });
    a.getChannelData(0).fill(0.5);
    return a as unknown as AudioBuffer;
  });
  it("each segment's sound at its start; silence between; a segment that can't be read stays silent", async () => {
    const out = (await timelineAudio(head, [chunk(0, new Blob(["aa"])), chunk(1, new Blob(["bad"])), chunk(2, new Blob(["cc"])), chunk(2)], decode))!;
    const ch = out.getChannelData(0);
    expect(out.length).toBe(3000);
    expect([ch[10], ch[1500], ch[2100], ch[2600]]).toEqual([0.5, 0, 0, 0.5]);
  });
  it("nothing recorded: null", async () => {
    expect(await timelineAudio(head, [chunk(0)], decode)).toBeNull();
  });
  it("a sound longer than the recording is cut at its end", async () => {
    const out = (await timelineAudio({ ...head, segs: [{ seg: 0, at: 2500 }] }, [chunk(0, new Blob(["aa"]))], decode, 3000))!;
    expect(out.getChannelData(0)[2999]).toBe(0.5);
  });
});

describe("the speaker's own ink in frames and videos", () => {
  it("is drawn from tldraw's SVG with a margin, so a straight arrow (0 px tall) still has a size", async () => {
    const put = vi.fn();
    const ed: InkEditor = {
      getPage: () => null, createPage: vi.fn(), store: { put },
      getShapePageBounds: () => ({ x: 100, y: 50, w: 300, h: 0 }),
      getSvgString: async (_ids, o) => ({ svg: "<svg/>", width: 300 + 2 * o.padding, height: 2 * o.padding }),
    };
    const f = await inkFallback(ed)({ id: "shape:arrow", typeName: "shape", type: "arrow", parentId: "page:1" });
    expect(put).toHaveBeenCalledTimes(1);
    expect(f).toEqual({ svg: "<svg/>", x: 100 - INK_PAD, y: 50 - INK_PAD, w: 300 + 2 * INK_PAD, h: 2 * INK_PAD });
    expect(await inkFallback(null)({ id: "shape:x", typeName: "shape" })).toBeNull();
  });

  it("is rasterised through a data: URL (a blob: URL taints the canvas and the MP4 encoder refuses it)", async () => {
    const srcs: string[] = [];
    const decode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "decode")!;
    Object.defineProperty(HTMLImageElement.prototype, "decode", { configurable: true, value: function (this: HTMLImageElement) { srcs.push(this.src); return Promise.resolve(); } });
    const ink: Rec = { id: "shape:t", typeName: "shape", type: "text", x: 0, y: 0, parentId: "page:1", index: "a1", props: {} };
    const r = new FrameRenderer({ startedAt: 0, background: "#fff", fallback: async () => ({ svg: "<svg><foreignObject/></svg>", x: 0, y: 0, w: 40, h: 20 }) });
    await r.draw(ctx2d() as never, new Replay([{ t: 0, k: "snapshot", records: [ink], page: "page:1" }]).at(0), 1280, 720);
    Object.defineProperty(HTMLImageElement.prototype, "decode", decode);
    expect(srcs).toHaveLength(1);
    expect(srcs[0]!.startsWith("data:image/svg+xml")).toBe(true);
    expect(r.skipped.size).toBe(0);
  });

  it("one drawing that can't be drawn is left out of the frame; the rest of the board still is", async () => {
    const bad: Rec = { id: "shape:bad", typeName: "shape", type: "arrow", x: 0, y: 0, parentId: "page:1", index: "a1", props: {} };
    const good = rec(diagram, "shape:good", { index: "a2" });
    const r = new FrameRenderer({ startedAt: 0, background: "#fff", fallback: async () => { throw new Error("no svg"); } });
    drawn.length = 0;
    await r.draw(ctx2d() as never, new Replay([{ t: 0, k: "snapshot", records: [bad, good], page: "page:1", camera: { x: 0, y: 0, z: 1 } }]).at(0), 1280, 720);
    expect([...r.skipped]).toEqual(["arrow"]);
    expect(drawn.length).toBeGreaterThan(0);
  });
});

describe("the WebM fallback", () => {
  it("takes the first WebM format the browser records", () => {
    expect(pickWebm((t) => t === "video/webm")).toBe("video/webm");
    expect(pickWebm((t) => t.includes("vp9"))).toBe("video/webm;codecs=vp9,opus");
    expect(pickWebm(() => false)).toBeNull();
  });
});

describe("exportVideo", () => {
  const events = [{ t: 0, k: "snapshot", records: [rec(diagram, "shape:a")], page: "page:1", camera: { x: 0, y: 0, z: 1 } }];

  it("support: Main H.264 and AAC here; Baseline, Opus or nothing elsewhere; no way to make a video says why", async () => {
    expect(await exportSupport()).toEqual({ video: VIDEO.main, audio: "aac", webm: null });
    const g = globalThis as Record<string, unknown>;
    const ve = g.VideoEncoder, ae = g.AudioEncoder;
    g.VideoEncoder = { isConfigSupported: async (c: { codec: string }) => ({ supported: c.codec === VIDEO.baseline }) };
    g.AudioEncoder = { isConfigSupported: async (c: { codec: string }) => ({ supported: c.codec === "opus" }) };
    expect(await exportSupport()).toEqual({ video: VIDEO.baseline, audio: "opus", webm: null });
    g.VideoEncoder = { isConfigSupported: async () => ({ supported: false }) };
    g.AudioEncoder = undefined;
    expect(await exportSupport()).toEqual({ video: null, audio: null, webm: null, why: "no_video" });
    g.VideoEncoder = undefined;
    expect(await exportSupport()).toEqual({ video: null, audio: null, webm: null, why: "no_video" });
    await expect(exportVideo({ events, startedAt: 0, durationMs: 100, background: "#fff" })).rejects.toThrow("no_h264");
    await expect(makeVideo({ events, startedAt: 0, durationMs: 100, background: "#fff" })).rejects.toThrow("unsupported");
    // No WebCodecs, but MediaRecorder on a canvas: the WebM fallback is offered instead of nothing.
    const mr = g.MediaRecorder, cs = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "captureStream");
    g.MediaRecorder = { isTypeSupported: (t: string) => t === "video/webm;codecs=vp8,opus" };
    Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", { configurable: true, value: () => null });
    expect(await exportSupport()).toEqual({ video: null, audio: null, webm: "video/webm;codecs=vp8,opus" });
    g.MediaRecorder = mr;
    if (cs) Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", cs);
    else delete (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream;
    Object.assign(g, { VideoEncoder: ve, AudioEncoder: ae });
  });

  it("one frame per 1/30 s, the voice a second at a time, progress to the end", async () => {
    const audio = new FakeAudioBuffer({ length: 48_000 * 2 + 100, numberOfChannels: 1, sampleRate: 48_000 }) as unknown as AudioBuffer;
    const progress: number[] = [];
    const r = await exportVideo({ events, startedAt: 0, durationMs: 2000, audio, background: "#fff", onProgress: (p) => progress.push(p), fallback: async () => null });
    expect(mb.added).toHaveLength(60);
    expect(mb.added[1]).toBeCloseTo(1 / 30);
    expect(mb.audio).toBe(3);
    expect(mb.finalized).toBe(1);
    expect(progress.at(-1)).toBe(1);
    expect(r).toMatchObject({ video: VIDEO.main, audio: "aac", frames: 60, skipped: [] });
    expect(r.blob.type).toBe("video/mp4");
    const silent = await exportVideo({ events, startedAt: 0, durationMs: 1000, background: "#fff", frames: 3 });
    expect(silent.audio).toBeNull();
  });

  it("cancelled or failing: nothing is kept", async () => {
    const c = new AbortController();
    c.abort();
    await expect(exportVideo({ events, startedAt: 0, durationMs: 1000, background: "#fff", signal: c.signal })).rejects.toThrow("cancelled");
    expect(mb.cancelled).toBe(1);
    mb.fail = true;
    await expect(exportVideo({ events, startedAt: 0, durationMs: 1000, background: "#fff" })).rejects.toThrow("encoder");
    expect(mb.cancelled).toBe(2);
  });
});

describe("the looks' remaining cases", () => {
  it("a plain line stroke draws on by its dash (the board's stroke-dashoffset); a dot moves on along its second segment", async () => {
    Object.defineProperty(window.SVGElement.prototype, "getTotalLength", { configurable: true, value: () => 100 });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><line x1="0" y1="0" x2="10" y2="0" stroke="black"/><line x1="0" y1="5" x2="10" y2="5" stroke="black"/></svg>`;
    const zero = lookSvg(svg, { reveal: 0 });
    expect(zero).toContain('stroke-dasharray="100"');
    expect(zero).toContain('opacity="0"');
    expect(lookSvg(svg, { reveal: 9 })).toContain('stroke-dashoffset="0"');
    const dots = `<svg xmlns="http://www.w3.org/2000/svg"><circle><animateMotion path="M0 0 L60 0 L60 30" begin="0ms" dur="600ms"/></circle><circle><animateMotion/></circle></svg>`;
    expect(lookSvg(dots, { dots: 5 })).toContain('cx="60" cy="15"');
    Object.defineProperty(window.SVGElement.prototype, "getTotalLength", { configurable: true, value: undefined });
  });

  it("an opening with no seed of its own and a morph with no offset; a picture fetched once for every drawing", async () => {
    const to: OpeningLook = { stage: "name", text: "Chalkify", fontPx: 112, ink: "#3B3FD8", underline: true };
    const props = { ...openingProps(to, "", 400, 140), seed: "" };
    const r: Rec = { id: "shape:o", typeName: "shape", type: "chalk-opening", props, meta: { morph: { from: { ...to, stage: "problem", text: "slides" }, at: 1 } } };
    expect((await markupOf(r))!.morph).toBeDefined();
    const f = vi.fn(async () => new Response(new Blob(["x"])));
    await inlineImages(`<image href="/same.png"/>`, f as never);
    await inlineImages(`<image href="/same.png"/>`, f as never);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("in the renderer: the morph's frames, then the step; flow dots; drawings with no meta; motions that aren't moves", async () => {
    const page = "page:1";
    const to: OpeningLook = { stage: "name", text: "Chalkify", fontPx: 112, ink: "#3B3FD8", underline: true };
    const open: Rec = { id: "shape:o", typeName: "shape", type: "chalk-opening", x: 0, y: 0, parentId: page, index: "a1", props: openingProps(to, "s", 400, 140), meta: { morph: { from: { ...to, stage: "problem", text: "slides" }, at: 1000 } } };
    const dots: Rec = { id: "shape:f", typeName: "shape", type: "chalk-freeform", x: 0, y: 0, parentId: page, index: "a2", props: { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><circle><animateMotion path="M0 0 L9 0" begin="0ms" dur="600ms"/></circle></svg>`, w: 9, h: 9, ai: true } };
    const bare = { ...rec({ kind: "note", style: "text", text: "x" }, "shape:b"), meta: undefined } as unknown as Rec;
    const replay = new Replay([{ t: 0, k: "snapshot", records: [open, dots, bare], page }, { t: 0, k: "motion", id: "shape:b", motion: "bounce" }]);
    const raster = vi.mocked(createImageBitmap);
    for (const reduced of [false, true]) {
      const r = new FrameRenderer({ startedAt: 0, background: "#fff", reduced });
      for (const t of [500, 1200, 9000]) {
        raster.mockClear();
        await r.draw(ctx2d() as never, replay.at(t), 1280, 720);
      }
    }
    expect(drawn.length).toBeGreaterThan(0);
  });
});
