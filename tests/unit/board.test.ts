import { describe, expect, it, vi } from "vitest";
import type { Rect } from "@contracts/types";
import { CAMERA, CameraFollow, easeInOutCubic, type CameraEditor } from "@/board/camera";
import { fetchAsrToken, postDecide } from "@/board/client";
import { Listener, micErrorState, statusFor, type StartCapture } from "@/board/listener";
import { nextSlot, PLACE } from "@/board/place";
import { buildShape, NOTE, TldrawBoardPort } from "@/board/tldrawPort";
import type { BrowserAsr } from "@/board/asr";
import type { Item } from "@/board/types";

const size = { w: 300, h: 100 };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe("nextSlot (reading order)", () => {
  it("first drawing at the origin, then straight down the column with a gap", () => {
    const a = nextSlot([], [], size);
    expect(a).toEqual({ x: 0, y: 0, ...size });
    const b = nextSlot([a], [a], size);
    expect(b).toEqual({ x: 0, y: 100 + PLACE.gap, ...size });
  });
  it("starts a new column to the right once the column is too tall, back at the column top", () => {
    const tall = { x: 0, y: 0, w: 500, h: PLACE.columnMaxH - 50 };
    const s = nextSlot([tall], [tall], size);
    expect(s).toEqual({ x: 500 + 2 * PLACE.gap, y: 0, ...size });
  });
  it("a single drawing taller than a column still goes at the column top", () => {
    expect(nextSlot([], [], { w: 100, h: PLACE.columnMaxH * 2 })).toEqual({ x: 0, y: 0, w: 100, h: PLACE.columnMaxH * 2 });
  });
  it("steps around what the teacher drew by hand", () => {
    const hand = { x: 50, y: -20, w: 200, h: 200 };
    const s = nextSlot([], [hand], size);
    expect(overlaps(s, hand)).toBe(false);
    expect(s.y).toBe(hand.y + hand.h + PLACE.gap);
  });
  it("a hand drawing that blocks the rest of the column pushes to a new column, clear of it", () => {
    const first = { x: 0, y: 0, w: 300, h: 100 };
    const wall = { x: 0, y: 148, w: 900, h: PLACE.columnMaxH };
    const s = nextSlot([first], [first, wall], size);
    expect(s.x).toBeGreaterThan(900);
    expect(s.y).toBe(0);
  });
  it("gives up searching on an absurdly full board and goes right of everything", () => {
    const blocks = Array.from({ length: PLACE.maxSteps + 5 }, (_, i) => ({ x: -10_000, y: i * 10 - 5, w: 1_000_000, h: 10 }));
    const s = nextSlot([], blocks, size);
    expect(s.x).toBe(1_000_000 - 10_000 + 2 * PLACE.gap);
  });
});

function fakeCameraEditor() {
  let onEvent: (i: { type: string }) => void = () => undefined;
  let onStore: (e: { changes: { updated: Record<string, unknown> } }) => void = () => undefined;
  const zoom = vi.fn();
  const ed: CameraEditor = {
    zoomToBounds: zoom,
    on: (_n, fn) => (onEvent = fn),
    off: vi.fn(),
    store: { listen: (fn) => { onStore = fn; return vi.fn(); } },
  };
  return { ed, zoom, event: (type: string) => onEvent({ type }), cameraChanged: () => onStore({ changes: { updated: { "camera:page:page": {} } } }), otherChanged: () => onStore({ changes: { updated: { "instance:x": {} } } }) };
}

describe("CameraFollow", () => {
  const r = { x: 0, y: 0, w: 400, h: 200 };
  it("frames new drawings with padding, capped at zoom 1, eased", () => {
    let t = 10_000;
    const f = fakeCameraEditor();
    const c = new CameraFollow(f.ed, () => t);
    f.cameraChanged(); // tldraw settling on mount is ignored
    expect(c.follow(r)).toBe(true);
    expect(f.zoom).toHaveBeenCalledWith(r, { inset: CAMERA.paddingPx * 2, targetZoom: 1, animation: { duration: CAMERA.durationMs, easing: easeInOutCubic } });
    t += 300;
    f.cameraChanged(); // our own animation is not a manual move
    expect(c.follow(r)).toBe(true);
  });
  it("holds off for holdMs after the teacher wheels, pinches or pans", () => {
    let t = 10_000;
    const f = fakeCameraEditor();
    const c = new CameraFollow(f.ed, () => t);
    t += 2000;
    f.event("wheel");
    expect(c.follow(r)).toBe(false);
    t += CAMERA.holdMs;
    expect(c.follow(r)).toBe(true);
    t += 5000;
    f.cameraChanged(); // e.g. hand-tool pan
    expect(c.follow(r)).toBe(false);
    t += CAMERA.holdMs;
    f.event("pinch");
    expect(c.follow(r)).toBe(false);
    t += CAMERA.holdMs;
    f.event("pointer");
    f.otherChanged();
    expect(c.follow(r)).toBe(true);
  });
  it("reduced motion jumps instead of gliding; dispose unhooks", () => {
    const f = fakeCameraEditor();
    const c = new CameraFollow(f.ed, () => 50_000, () => true);
    c.follow(r);
    expect(f.zoom.mock.calls[0]![1].animation.duration).toBe(0);
    c.dispose();
    expect(f.ed.off).toHaveBeenCalled();
    expect(new CameraFollow(f.ed)).toBeTruthy(); // default clock
  });
  it("easing is smooth at both ends", () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.25)).toBeLessThan(0.25);
    expect(easeInOutCubic(0.75)).toBeGreaterThan(0.75);
  });
});

describe("Listener and status", () => {
  const asr = () => ({ push: vi.fn(), start: vi.fn(async () => undefined), stop: vi.fn() });
  it("start: mic then speech-to-text; frames go to the ASR; stop releases both", async () => {
    const a = asr();
    let onFrame: (p: ArrayBuffer, s: boolean) => void = () => undefined;
    const cap = { stop: vi.fn() };
    const l = new Listener(a as unknown as BrowserAsr, async (fn) => { onFrame = fn; return cap; });
    const states: string[] = [];
    const off = l.subscribe((m) => states.push(m));
    await l.start();
    await l.start(); // already on: no-op
    onFrame(new ArrayBuffer(4), true);
    expect(a.push).toHaveBeenCalledWith(expect.any(ArrayBuffer), true);
    expect(a.start).toHaveBeenCalledTimes(1);
    l.stop();
    expect(cap.stop).toHaveBeenCalled();
    expect(a.stop).toHaveBeenCalled();
    expect(states).toEqual(["starting", "on", "off"]);
    off();
  });
  it("maps mic errors to clear states", async () => {
    for (const [name, want] of [["NotAllowedError", "blocked"], ["SecurityError", "blocked"], ["NotFoundError", "nomic"], ["OverconstrainedError", "nomic"], ["AbortError", "error"]] as const) {
      const l = new Listener(asr() as unknown as BrowserAsr, async () => { throw Object.assign(new Error(name), { name }); });
      await l.start();
      expect(l.state).toBe(want);
    }
    expect(micErrorState(null)).toBe("error");
  });
  it("stop while the permission prompt is open: the late mic is released and nothing starts", async () => {
    const a = asr();
    let grant: (c: { stop(): void }) => void = () => undefined;
    let deny: (e: unknown) => void = () => undefined;
    const cap = { stop: vi.fn() };
    const l = new Listener(a as unknown as BrowserAsr, (() => new Promise((res, rej) => { grant = res; deny = rej; })) as StartCapture);
    const p = l.start();
    l.stop();
    grant(cap);
    await p;
    expect(cap.stop).toHaveBeenCalled();
    expect(a.start).not.toHaveBeenCalled();
    expect(l.state).toBe("off");
    const q = l.start();
    l.stop();
    deny(new Error("late"));
    await q;
    expect(l.state).toBe("off"); // a late error after stop does not show
  });
  it("statusFor picks the most important line", () => {
    expect(statusFor("blocked", "off", false)).toBe("micBlocked");
    expect(statusFor("nomic", "off", false)).toBe("noMic");
    expect(statusFor("error", "off", false)).toBe("micError");
    expect(statusFor("starting", "off", false)).toBe("starting");
    expect(statusFor("off", "off", true)).toBe("off");
    expect(statusFor("on", "down", true)).toBe("asrDown");
    expect(statusFor("on", "connecting", false)).toBe("connecting");
    expect(statusFor("on", "off", false)).toBe("connecting");
    expect(statusFor("on", "open", true)).toBe("thinking");
    expect(statusFor("on", "open", false)).toBe("listening");
    expect(statusFor("on", "sleeping", false)).toBe("sleeping");
  });
});

describe("client", () => {
  const res = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  it("fetchAsrToken returns the token or throws", async () => {
    expect(await fetchAsrToken(vi.fn(async () => res(200, { token: "jwt" })) as unknown as typeof fetch)).toBe("jwt");
    await expect(fetchAsrToken(vi.fn(async () => res(502, {})) as unknown as typeof fetch)).rejects.toThrow("502");
    await expect(fetchAsrToken(vi.fn(async () => res(200, {})) as unknown as typeof fetch)).rejects.toThrow("missing");
  });
  it("postDecide maps every outcome", async () => {
    const ctx = { recent: "r", fresh: "f", board: [] };
    const d = { action: "none", confidence: 0, items: [] };
    const call = (r: Response | Error) => postDecide(ctx, vi.fn(async () => { if (r instanceof Error) throw r; return r; }) as unknown as typeof fetch);
    expect(await call(res(200, { decision: d, ms: 5 }))).toEqual({ ok: true, decision: d, ms: 5 });
    expect(await call(res(200, { decision: d }))).toEqual({ ok: true, decision: d, ms: 0 });
    expect(await call(res(429, { error: "rate_limited" }))).toEqual({ ok: false, error: "limited" });
    expect(await call(res(503, { error: "busy" }))).toEqual({ ok: false, error: "busy" });
    expect(await call(res(503, { error: "ai_not_configured" }))).toEqual({ ok: false, error: "failed" });
    expect(await call(res(500, "<html>"))).toEqual({ ok: false, error: "failed" });
    expect(await call(new Error("offline"))).toEqual({ ok: false, error: "failed" });
  });
  it("defaults to the global fetch", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(res(200, { token: "t" }));
    expect(await fetchAsrToken()).toBe("t");
    spy.mockResolvedValue(res(503, { error: "busy" }));
    expect(await postDecide({ recent: "", fresh: "f", board: [] })).toEqual({ ok: false, error: "busy" });
    spy.mockRestore();
  });
});

describe("buildShape", () => {
  it("component and diagram use the shared mapping; unknown components cannot be drawn", () => {
    const c = buildShape({ kind: "component", component: "cmp_free_body_block", version: "1.0.0", params: {}, title: "x" }, "s1");
    expect(c).toMatchObject({ type: "chalk-component", props: { component: "cmp_free_body_block", ai: true } });
    expect(buildShape({ kind: "component", component: "cmp_nope", version: "1.0.0", params: {}, title: "x" }, "s1")).toBeNull();
    const d = buildShape({ kind: "diagram", title: "Cycle", nodes: [{ id: "a", label: "Rain" }, { id: "b", label: "Sea" }], edges: [{ from: "a", to: "b" }] }, "s2");
    expect(d?.type).toBe("chalk-freeform");
    expect(d!.w).toBeGreaterThan(0);
  });
  it("formula renders with meaning cards; broken TeX falls back to its title as a note", () => {
    const f = buildShape({ kind: "formula", tex: "F = m a", variables: [{ symbol: "F", meaning: "net force" }], title: "Newton 2" }, "s3");
    expect(f?.type).toBe("chalk-formula");
    expect(JSON.parse(String(f!.props.payload)).cards).toHaveLength(1);
    for (const tex of ["\\frac{", "\\undefinedmacro x", "x^^2"]) {
      const broken = buildShape({ kind: "formula", tex, variables: [], title: "Broken" }, "s4");
      expect([broken?.type, broken?.props.text]).toEqual(["chalk-hand", "Broken"]); // never MathJax's red error box
    }
  });
  it("notes: headings are bigger than text, wrap at the max width, and the box fits the text", () => {
    const h = buildShape({ kind: "note", style: "heading", text: "Newton's Second Law" }, "s5")!;
    const t = buildShape({ kind: "note", style: "text", text: "Force is a push or a pull on an object, measured in newtons, always with a direction" }, "s6")!;
    expect(h.props.fontPx).toBe(NOTE.headingPx);
    expect(t.props.fontPx).toBe(NOTE.textPx);
    expect(t.w).toBeLessThanOrEqual(NOTE.maxWidth + NOTE.textPx + 1);
    expect(t.h).toBeGreaterThan(NOTE.textPx * 1.5); // wrapped to more than one line
  });
});

describe("TldrawBoardPort", () => {
  type S = { id: string; type: string; x: number; y: number; props: Record<string, unknown>; meta: Record<string, unknown> };
  function fakeEditor(initial: S[] = []) {
    const shapes = [...initial];
    return {
      shapes,
      getCurrentPageShapes: () => shapes,
      getShapePageBounds: (s: S) => (s.props.w === undefined ? undefined : { x: s.x, y: s.y, w: Number(s.props.w), h: Number(s.props.h) }),
      createShape: vi.fn((p: S) => shapes.push(p)),
      getShape: (id: string) => shapes.find((s) => s.id === id),
      deleteShape: vi.fn((id: string) => shapes.splice(shapes.findIndex((s) => s.id === id), 1)),
    };
  }
  const heading: Item = { kind: "note", style: "heading", text: "Forces" };

  it("creates AI shapes in reading order with meta, frames each one, and lists them oldest first", () => {
    const hand: S = { id: "shape:hand", type: "draw", x: 0, y: 0, props: { w: 100, h: 50 }, meta: {} };
    const ghostless: S = { id: "shape:nobounds", type: "draw", x: 0, y: 0, props: {}, meta: {} };
    const ed = fakeEditor([hand, ghostless]);
    const follow = vi.fn();
    let t = 100;
    const port = new TldrawBoardPort(ed as never, { follow } as never, () => t++);
    const id1 = port.create(heading)!;
    const id2 = port.create({ kind: "formula", tex: "F = m a", variables: [], title: "F = ma" })!;
    const s1 = ed.shapes.find((s) => s.id === id1)!;
    const s2 = ed.shapes.find((s) => s.id === id2)!;
    expect(s1.meta).toEqual({ origin: "ai", ai_kind: "note", title: "Forces", ai_key: "note:forces", appear_at: 100, heading: true });
    expect(s1.y).toBeGreaterThanOrEqual(50); // stepped below the hand drawing
    expect(s2.y).toBeGreaterThan(s1.y);
    expect(follow).not.toHaveBeenCalled(); // create draws; the session frames with reveal()
    port.reveal([id1, id2, "shape:gone"]);
    const union = follow.mock.calls[0]![0];
    expect(union.x).toBe(Math.min(s1.x, s2.x));
    expect(union.y).toBe(s1.y);
    expect(union.y + union.h).toBeGreaterThan(s2.y); // both drawings inside one frame
    follow.mockClear();
    port.reveal(["shape:gone"]);
    expect(follow).not.toHaveBeenCalled();
    expect(port.items()).toEqual([{ id: id1, kind: "note", title: "Forces", heading: true, key: "note:forces" }, { id: id2, kind: "formula", title: "F = ma", key: "formula:F=ma" }]);
    expect(port.slotFor(heading).y).toBeGreaterThan(s2.y);
    port.focus({ x: 1, y: 2, w: 3, h: 4 });
    expect(follow).toHaveBeenLastCalledWith({ x: 1, y: 2, w: 3, h: 4 });
    port.reveal([ed.shapes.find((x) => x.id === "shape:nobounds")!.id]); // no bounds: nothing to frame
    new TldrawBoardPort(ed as never, null).focus({ x: 0, y: 0, w: 1, h: 1 }); // no camera: no-op
  });

  it("records a formula that fell back to a note as a note", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const id = port.create({ kind: "formula", tex: "\\frac{", variables: [], title: "Broken" })!;
    const s = ed.shapes.find((x) => x.id === id)!;
    expect([s.type, s.meta.ai_kind]).toEqual(["chalk-hand", "note"]);
  });

  it("returns null for undrawable items, sizes previews with a fallback, removes only existing shapes", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const bad: Item = { kind: "component", component: "cmp_nope", version: "1.0.0", params: {}, title: "x" };
    expect(port.create(bad)).toBeNull();
    expect(port.slotFor(bad)).toEqual({ x: 0, y: 0, w: 320, h: 220 });
    const id = port.create(heading)!;
    expect(port.remove(id)).toBe(true);
    expect(port.remove(id)).toBe(false);
  });

  it("orders AI shapes without appear_at first and tolerates a missing title", () => {
    const ed = fakeEditor([
      { id: "b", type: "chalk-hand", x: 0, y: 0, props: { w: 1, h: 1 }, meta: { origin: "ai", ai_kind: "note", appear_at: 5 } },
      { id: "a", type: "chalk-hand", x: 0, y: 0, props: { w: 1, h: 1 }, meta: { origin: "ai", ai_kind: "note" } },
      { id: "c", type: "chalk-hand", x: 0, y: 0, props: { w: 1, h: 1 }, meta: { origin: "ai", ai_kind: "note", appear_at: 9 } },
      { id: "d", type: "chalk-hand", x: 0, y: 0, props: { w: 1, h: 1 }, meta: { origin: "ai", ai_kind: "note" } },
    ]);
    expect(new TldrawBoardPort(ed as never, null).items().map((i) => i.id)).toEqual(["a", "d", "b", "c"]);
    expect(new TldrawBoardPort(ed as never, null).items()[0]).toEqual({ id: "a", kind: "note", title: "" });
  });
});
