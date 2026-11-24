import { describe, expect, it, vi } from "vitest";
import type { Rect } from "@contracts/types";
import { CAMERA, CameraFollow, easeInOutCubic, type CameraEditor } from "@/board/camera";
import { fetchAsrToken, postDecide } from "@/board/client";
import { Listener, micErrorState, statusFor, type StartCapture } from "@/board/listener";
import { nextSlot, PLACE } from "@/board/place";
import { buildShape, HIGHLIGHT, NOTE, ringShape, TldrawBoardPort } from "@/board/tldrawPort";
import type { BrowserAsr } from "@/board/asr";
import { PARTS_MAX, type Item } from "@/board/types";
import { registry } from "@/library/registry";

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
    expect(await call(res(503, { error: "quota" }))).toEqual({ ok: false, error: "quota" });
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
  it("doodle: a labelled freeform picture with 3 boil variants and part boxes; unknown doodles cannot be drawn", () => {
    const d = buildShape({ kind: "doodle", doodle: "heart", title: "Heart <3" }, "s7")!;
    expect(d.type).toBe("chalk-freeform");
    const svg = String(d.props.svg);
    expect(svg.match(/data-boil-variant=/g)).toHaveLength(3);
    expect(svg).toContain('aria-label="Heart 3"');
    expect(d.parts!.map((p) => p.id)).toContain("aorta");
    expect(d.parts!.every((p) => p.bbox!.w > 0)).toBe(true);
    expect(buildShape({ kind: "doodle", doodle: "nope", title: "x" }, "s8")).toBeNull();
  });
  it("notes: headings are bigger than text, wrap at the max width, and the box fits the text", () => {
    const h = buildShape({ kind: "note", style: "heading", text: "Newton's Second Law" }, "s5")!;
    const t = buildShape({ kind: "note", style: "text", text: "Force is a push or a pull on an object, measured in newtons, always with a direction" }, "s6")!;
    expect(h.props.fontPx).toBe(NOTE.headingPx);
    expect(t.props.fontPx).toBe(NOTE.textPx);
    expect(t.w).toBeLessThanOrEqual(NOTE.maxWidth + NOTE.textPx + 1);
    expect(t.h).toBeGreaterThan(NOTE.textPx * 1.5); // wrapped to more than one line
  });
  it("colour: notes, formulas and diagrams carry their tone; diagram boxes get their own hex; none by default", () => {
    expect(buildShape({ kind: "note", style: "text", text: "Blood", color: "red" }, "c1")!.tone).toBe("red");
    expect(buildShape({ kind: "note", style: "text", text: "Plain" }, "c2")!.tone).toBeUndefined();
    expect(buildShape({ kind: "formula", tex: "E = m c^2", variables: [], title: "E", color: "orange" }, "c3")!.tone).toBe("orange");
    expect(buildShape({ kind: "formula", tex: "\\frac{", variables: [], title: "Broken", color: "blue" }, "c4")!.tone).toBe("blue"); // kept on the fallback note
    expect(buildShape({ kind: "formula", tex: "x", variables: [], title: "x" }, "c5")!.tone).toBeUndefined();
    const d = buildShape({ kind: "diagram", title: "Water", color: "blue", nodes: [{ id: "a", label: "Sun", color: "orange" }, { id: "b", label: "Sea" }], edges: [{ from: "a", to: "b" }] }, "c6")!;
    expect(d.tone).toBe("blue");
    expect(String(d.props.svg)).toContain("#E07010"); // the Sun box in orange
    expect(buildShape({ kind: "diagram", title: "Plain", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [] }, "c7")!.tone).toBeUndefined();
  });
});

describe("TldrawBoardPort", () => {
  type S = { id: string; type: string; x: number; y: number; props: Record<string, unknown>; meta: Record<string, unknown> };
  function fakeEditor(initial: S[] = []) {
    const shapes = [...initial];
    const camera = { x: 0, y: 0, z: 1 };
    const del = (id: string) => shapes.splice(shapes.findIndex((s) => s.id === id), 1);
    return {
      shapes,
      camera,
      viewport: { x: -10_000, y: -10_000, w: 20_000, h: 20_000 },
      getCurrentPageShapes: () => shapes,
      getShapePageBounds: (s: S | string) => {
        const x = typeof s === "string" ? shapes.find((y) => y.id === s) : s;
        return !x || x.props.w === undefined ? undefined : { x: x.x, y: x.y, w: Number(x.props.w), h: Number(x.props.h) };
      },
      getViewportPageBounds() { return this.viewport; },
      createShape: vi.fn((p: S) => shapes.push(p)),
      createShapes: vi.fn((ps: S[]) => shapes.push(...ps)),
      getShape: (id: string) => shapes.find((s) => s.id === id),
      deleteShape: vi.fn(del),
      deleteShapes: vi.fn((ids: string[]) => ids.forEach(del)),
      getCamera: () => ({ ...camera }),
      setCamera: vi.fn((c: { x: number; y: number; z: number }) => Object.assign(camera, c)),
      zoomIn: vi.fn(() => (camera.z *= 2)),
      zoomOut: vi.fn(() => (camera.z /= 2)),
      zoomToFit: vi.fn(() => (camera.z = 0.5)),
      screenToPage: (p: { x: number; y: number }) => ({ x: p.x / 2, y: p.y / 2 }),
      run: vi.fn((fn: () => void) => fn()),
      resizeShape: vi.fn(),
      updateShape: vi.fn(),
    };
  }
  const heading: Item = { kind: "note", style: "heading", text: "Forces" };

  it("creates AI shapes in reading order with meta, frames each one, and lists them oldest first", () => {
    const hand: S = { id: "shape:hand", type: "draw", x: 0, y: 0, props: { w: 100, h: 50 }, meta: {} };
    const ghostless: S = { id: "shape:nobounds", type: "draw", x: 0, y: 0, props: {}, meta: {} };
    const ed = fakeEditor([hand, ghostless]);
    const follow = vi.fn();
    let t = 100;
    const port = new TldrawBoardPort(ed as never, { follow } as never, { now: () => t++ });
    const id1 = port.create(heading)!;
    const id2 = port.create({ kind: "formula", tex: "F = m a", variables: [], title: "F = ma" })!;
    const s1 = ed.shapes.find((s) => s.id === id1)!;
    const s2 = ed.shapes.find((s) => s.id === id2)!;
    expect(s1.meta).toEqual({ origin: "ai", ai_kind: "note", title: "Forces", ai_key: "note:forces", appear_at: 100, base_w: s1.props.w, heading: true });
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
    expect(port.items()).toEqual([{ id: id1, kind: "note", title: "Forces", heading: true, key: "note:forces", inView: true }, { id: id2, kind: "formula", title: "F = ma", key: "formula:F=ma", inView: true }]);
    expect(port.slotFor(heading).y).toBeGreaterThan(s2.y);
    port.focus({ x: 1, y: 2, w: 3, h: 4 });
    expect(follow).toHaveBeenLastCalledWith({ x: 1, y: 2, w: 3, h: 4 });
    port.reveal([ed.shapes.find((x) => x.id === "shape:nobounds")!.id]); // no bounds: nothing to frame
    new TldrawBoardPort(ed as never, null).focus({ x: 0, y: 0, w: 1, h: 1 }); // no camera: no-op
  });

  it("stores a drawing's colour in meta.tone (the shapes read their ink from it)", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const id = port.create({ kind: "note", style: "text", text: "Blood is red", color: "red" });
    expect(ed.shapes.find((s) => s.id === id)!.meta.tone).toBe("red");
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
    expect(port.remove([id])?.ids).toEqual([id]);
    expect(port.remove([id])).toBeNull();
  });

  it("orders AI shapes without appear_at first and tolerates a missing title", () => {
    const ed = fakeEditor([
      { id: "b", type: "chalk-hand", x: 0, y: 0, props: { w: 1, h: 1 }, meta: { origin: "ai", ai_kind: "note", appear_at: 5 } },
      { id: "a", type: "chalk-hand", x: 0, y: 0, props: { w: 1, h: 1 }, meta: { origin: "ai", ai_kind: "note" } },
      { id: "c", type: "chalk-hand", x: 0, y: 0, props: { w: 1, h: 1 }, meta: { origin: "ai", ai_kind: "note", appear_at: 9 } },
      { id: "d", type: "chalk-hand", x: 0, y: 0, props: { w: 1, h: 1 }, meta: { origin: "ai", ai_kind: "note" } },
    ]);
    expect(new TldrawBoardPort(ed as never, null).items().map((i) => i.id)).toEqual(["a", "d", "b", "c"]);
    expect(new TldrawBoardPort(ed as never, null).items()[0]).toEqual({ id: "a", kind: "note", title: "", inView: true });
  });

  const tree: Item = { kind: "diagram", title: "Tree", nodes: [{ id: "root", label: "Root" }, { id: "kid", label: "Child" }], edges: [{ from: "root", to: "kid" }] };

  it("stores parts: diagram nodes and formula symbols with boxes, component parts by id; sends them trimmed", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const d = port.create(tree)!;
    const f = port.create({ kind: "formula", tex: "F = m a", variables: [{ symbol: "F", meaning: "net force" }], title: "F = ma" })!;
    const c = port.create({ kind: "component", component: "cmp_binary_tree", version: "1.0.0", params: {}, title: "BST" })!;
    const items = port.items();
    expect(items.find((i) => i.id === d)!.parts).toEqual([{ id: "root", label: "Root" }, { id: "kid", label: "Child" }]);
    expect(items.find((i) => i.id === f)!.parts).toEqual([{ id: "v1", label: "F: net force" }]);
    const cp = items.find((i) => i.id === c)!.parts!;
    expect(cp.length).toBeGreaterThan(0);
    expect(cp.length).toBeLessThanOrEqual(PARTS_MAX);
    expect(cp.every((p) => !p.label.includes("_"))).toBe(true);
    ed.viewport = { x: 1e6, y: 1e6, w: 10, h: 10 };
    expect(port.items()[0]!.inView).toBe(false);
  });

  it("a component whose renderer throws still draws, just without parts", () => {
    const real = registry.get("cmp_binary_tree", "1.0.0")!;
    const spy = vi.spyOn(registry, "get").mockReturnValue({ ...real, render: () => { throw new Error("x"); } } as never);
    try {
      const b = buildShape({ kind: "component", component: "cmp_binary_tree", version: "1.0.0", params: {}, title: "t" }, "s");
      expect(b?.type).toBe("chalk-component");
      expect(b?.parts).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it("clear takes everything but the highlight ring, restore puts it back without new ids", () => {
    const hand: S = { id: "shape:hand", type: "draw", x: 0, y: 0, props: { w: 10, h: 10 }, meta: {} };
    const ed = fakeEditor([hand]);
    const port = new TldrawBoardPort(ed as never, null, { setTimeout: () => 1, clearTimeout: () => undefined });
    const a = port.create(heading)!;
    expect(port.highlight({ id: a })).toBe(true);
    const snap = port.clear()!;
    expect(snap.ids.sort()).toEqual([a, "shape:hand"].sort());
    expect(ed.shapes).toHaveLength(0); // the ring went too: nothing left to point at
    expect(port.clear()).toBeNull();
    ed.shapes.push({ ...hand }); // something with the same id came back meanwhile
    port.restore(snap);
    expect(ed.shapes.map((s) => s.id).sort()).toEqual([a, "shape:hand"].sort());
  });

  it("camera orders: zoom in/out/fit remember the view, back returns to it", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null, { reducedMotion: () => true });
    expect(port.camera("back")).toBe(false);
    port.camera("zoom_in");
    port.camera("zoom_out");
    port.camera("zoom_fit");
    expect(ed.camera.z).toBe(0.5);
    expect(port.camera("back")).toBe(true);
    expect(ed.setCamera).toHaveBeenLastCalledWith({ x: 0, y: 0, z: 1 }, { animation: { duration: 0, easing: expect.any(Function) } });
    for (let i = 0; i < 25; i++) port.camera("zoom_in"); // the view stack is bounded
    let backs = 0;
    while (port.camera("back")) backs++;
    expect(backs).toBe(20);
    new TldrawBoardPort(ed as never, null).camera("zoom_in"); // default motion
    expect(ed.zoomIn).toHaveBeenLastCalledWith(undefined, { animation: { duration: CAMERA.durationMs, easing: expect.any(Function) } });
  });

  it("zoomTo frames a drawing, a stored part box (scaled), a DOM-measured part, or the drawing when unmeasurable", () => {
    const ed = fakeEditor();
    const show = vi.fn();
    let dom: { x: number; y: number; w: number; h: number } | null = { x: 100, y: 100, w: 40, h: 20 };
    const port = new TldrawBoardPort(ed as never, { show } as never, { partScreenRect: () => dom });
    const d = port.create(tree)!;
    const c = port.create({ kind: "component", component: "cmp_binary_tree", version: "1.0.0", params: {}, title: "BST" })!;
    const shape = ed.shapes.find((s) => s.id === d)!;
    const whole = { x: shape.x, y: shape.y, w: Number(shape.props.w), h: Number(shape.props.h) };
    expect(port.zoomTo({ id: "nope" })).toBe(false);
    expect(port.zoomTo({ id: d })).toBe(true);
    expect(show).toHaveBeenLastCalledWith(whole, CAMERA.maxZoom);
    shape.props.w = Number(shape.props.w) * 2; // the teacher resized it
    shape.props.h = Number(shape.props.h) * 2;
    const root = (shape.meta.parts as { id: string; bbox: { x: number; y: number; w: number; h: number } }[])[0]!.bbox;
    port.zoomTo({ id: d, part: "root" });
    expect(show).toHaveBeenLastCalledWith({ x: shape.x + root.x * 2, y: shape.y + root.y * 2, w: root.w * 2, h: root.h * 2 }, CAMERA.partMaxZoom);
    const part = (ed.shapes.find((s) => s.id === c)!.meta.parts as { id: string }[])[0]!.id;
    port.zoomTo({ id: c, part });
    expect(show).toHaveBeenLastCalledWith({ x: 50, y: 50, w: 20, h: 10 }, CAMERA.partMaxZoom);
    dom = null;
    const cs = ed.shapes.find((s) => s.id === c)!;
    port.zoomTo({ id: c, part });
    expect(show).toHaveBeenLastCalledWith({ x: cs.x, y: cs.y, w: Number(cs.props.w), h: Number(cs.props.h) }, CAMERA.partMaxZoom);
    // Default measurer: the real DOM (here: nothing rendered, so the whole drawing).
    vi.stubGlobal("document", { querySelector: () => null });
    vi.stubGlobal("CSS", { escape: (x: string) => x });
    new TldrawBoardPort(ed as never, { show } as never).zoomTo({ id: c, part });
    vi.unstubAllGlobals();
    expect(show).toHaveBeenLastCalledWith({ x: cs.x, y: cs.y, w: Number(cs.props.w), h: Number(cs.props.h) }, CAMERA.partMaxZoom);
    ed.shapes.push({ id: "shape:nobounds", type: "draw", x: 0, y: 0, props: {}, meta: {} });
    expect(port.zoomTo({ id: "shape:nobounds" })).toBe(false);
    shape.meta.base_w = 0; // old shapes without a base width: no scaling
    show.mockClear();
    port.zoomTo({ id: d, part: "root" });
    expect(show.mock.calls[0]![0].w).toBe(root.w);
  });

  it("highlight draws one red ring at a time outside undo, and removes it after a few seconds", () => {
    const ed = fakeEditor();
    const timers: (() => void)[] = [];
    const cleared: unknown[] = [];
    const show = vi.fn();
    const port = new TldrawBoardPort(ed as never, { show } as never, { setTimeout: (fn) => (timers.push(fn), timers.length), clearTimeout: (t) => void cleared.push(t), now: () => 7 });
    const d = port.create(tree)!;
    expect(port.highlight({ id: "nope" })).toBe(false);
    expect(port.highlight({ id: d, part: "root" })).toBe(true);
    const rings = () => ed.shapes.filter((s) => s.meta.origin === "highlight");
    expect(rings()).toHaveLength(1);
    expect(rings()[0]).toMatchObject({ type: "chalk-freeform", isLocked: true, meta: { origin: "highlight", appear_at: 7 } });
    expect(String(rings()[0]!.props.svg)).toContain(HIGHLIGHT.color);
    expect(ed.run).toHaveBeenCalledWith(expect.any(Function), { history: "ignore" });
    port.highlight({ id: d, part: "root" }); // replacing a locked ring must be allowed to delete it
    expect(show).not.toHaveBeenCalled(); // already in view
    expect(port.items().map((i) => i.id)).toEqual([d]); // the ring is not a lesson drawing
    port.highlight({ id: d, part: "kid" });
    expect(rings()).toHaveLength(1);
    expect(ed.run).toHaveBeenCalledWith(expect.any(Function), { history: "ignore", ignoreShapeLock: true });
    expect(cleared).toEqual([1, 2]);
    ed.viewport = { x: 1e6, y: 1e6, w: 10, h: 10 };
    port.highlight({ id: d });
    expect(show).toHaveBeenCalledTimes(1); // off screen: brought into view
    timers.at(-1)!();
    expect(rings()).toHaveLength(0);
    ed.shapes.push({ id: "ring-gone-already", type: "x", x: 0, y: 0, props: {}, meta: {} });
    port.highlight({ id: d });
    ed.shapes.splice(ed.shapes.findIndex((s) => s.meta.origin === "highlight"), 1); // deleted by hand
    timers.at(-1)!();
    vi.useFakeTimers();
    try {
      const real = new TldrawBoardPort(ed as never, null); // real timers by default
      real.highlight({ id: d });
      real.highlight({ id: d });
      vi.runAllTimers();
      expect(rings()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ringShape loops around the box with padding", () => {
    const g = ringShape({ x: 100, y: 50, w: 200, h: 80 });
    expect(g.x).toBeLessThan(100);
    expect(g.w).toBeGreaterThan(200);
    expect(g.svg.startsWith("<svg")).toBe(true);
    expect(g.svg).not.toContain("NaN");
  });

  it("scale resizes about the centre", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const d = port.create({ kind: "diagram", title: "T", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [] })!;
    const hand = port.create(heading)!;
    const s = ed.shapes.find((x) => x.id === d)!;
    expect(port.scale({ id: d }, 1.5)).toBe(true);
    expect(ed.resizeShape).toHaveBeenCalledWith(d, { x: 1.5, y: 1.5 }, { scaleOrigin: { x: s.x + Number(s.props.w) / 2, y: s.y + Number(s.props.h) / 2 } });
    expect(port.scale({ id: "nope" }, 2)).toBe(false);
    // Handwriting: bigger letters, not just a wider box; stays centred.
    const h = ed.shapes.find((x) => x.id === hand)!;
    const p = h.props as Record<string, number>, x0 = h.x, y0 = h.y;
    ed.resizeShape.mockClear();
    expect(port.scale({ id: hand }, 2)).toBe(true);
    expect(ed.resizeShape).not.toHaveBeenCalled();
    expect(ed.updateShape).toHaveBeenCalledWith({ id: hand, type: "chalk-hand", x: x0 - p.w! / 2, y: y0 - p.h! / 2, props: { fontPx: p.fontPx! * 2, w: p.w! * 2, h: p.h! * 2 } });
  });
});
