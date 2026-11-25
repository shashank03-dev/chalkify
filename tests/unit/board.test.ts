import { describe, expect, it, vi } from "vitest";
import type { Rect } from "@contracts/types";
import { CAMERA, CameraFollow, easeInOutCubic, type CameraEditor } from "@/board/camera";
import { fetchAsrToken, postDecide } from "@/board/client";
import { Listener, micErrorState, statusFor, type StartCapture } from "@/board/listener";
import { arrowRoom } from "@/board/compose";
import { nextSlot, PLACE } from "@/board/place";
import { buildShape, domShapeElement, HIGHLIGHT, NOTE, ringShape, SCALE_BY, TldrawBoardPort } from "@/board/tldrawPort";
import type { BrowserAsr } from "@/board/asr";
import type { Plan } from "@/board/plan";
import { BoardSession } from "@/board/session";
import { itemKey, PARTS_MAX, type Item } from "@/board/types";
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
    const d = { heard: "", plan: "", sure: 0, steps: [] };
    const call = (r: Response | Error) => postDecide(ctx, vi.fn(async () => { if (r instanceof Error) throw r; return r; }) as unknown as typeof fetch);
    expect(await call(res(200, { plan: d, ms: 5 }))).toEqual({ ok: true, plan: d, ms: 5 });
    expect(await call(res(200, { plan: d }))).toEqual({ ok: true, plan: d, ms: 0 });
    expect(await call(res(200, { plan: { steps: "x" } }))).toEqual({ ok: false, error: "failed" }); // not a plan
    expect(await call(res(200, { decision: {} }))).toEqual({ ok: false, error: "failed" }); // an old server's answer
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
      // Like tldraw: scales the box about the origin; props and meta merge key by key on update.
      resizeShape: vi.fn((id: string, k: { x: number; y: number }, o: { scaleOrigin: { x: number; y: number } }) => {
        const x = shapes.find((y) => y.id === id);
        if (!x || x.props.w === undefined) return;
        Object.assign(x, { x: o.scaleOrigin.x + (x.x - o.scaleOrigin.x) * k.x, y: o.scaleOrigin.y + (x.y - o.scaleOrigin.y) * k.y });
        x.props = { ...x.props, w: Number(x.props.w) * k.x, h: Number(x.props.h) * k.y };
      }),
      updateShape: vi.fn((p: Partial<S> & { id: string }) => {
        const x = shapes.find((y) => y.id === p.id);
        if (!x) return;
        if (p.x !== undefined) x.x = p.x;
        if (p.y !== undefined) x.y = p.y;
        if (p.props) x.props = { ...x.props, ...p.props };
        if (p.meta) x.meta = { ...x.meta, ...p.meta };
      }),
      store: { put: vi.fn((rs: S[]) => rs.forEach((r) => { const i = shapes.findIndex((y) => y.id === r.id); if (i >= 0) shapes[i] = r; })) },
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
    expect(s1.meta).toEqual({ origin: "ai", ai_kind: "note", title: "Forces", ai_key: "note:forces", appear_at: 100, base_w: s1.props.w, base_h: s1.props.h, heading: true });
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

  // ---- The board tools: compose, grow, connect, change, motion (what the agent's plans run on). ----
  const circle: Item = { kind: "shape", shape: "circle", title: "circle" };
  const square: Item = { kind: "shape", shape: "square", title: "square" };
  const box = (ed: ReturnType<typeof fakeEditor>, id: string) => {
    const s = ed.shapes.find((x) => x.id === id)!;
    return { x: s.x, y: s.y, w: Number(s.props.w), h: Number(s.props.h) };
  };
  const within = (a: Rect, b: Rect) => a.x >= b.x - 0.01 && a.y >= b.y - 0.01 && a.x + a.w <= b.x + b.w + 0.01 && a.y + a.h <= b.y + b.h + 0.01;
  const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

  it("a square inside a circle is one drawing: centred within it, listed once, erased and restored together", () => {
    const ed = fakeEditor();
    let t = 1;
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const c = port.create(circle)!;
    const s = port.create(square, { relation: "inside", of: { id: c } })!;
    expect(within(box(ed, s), box(ed, c))).toBe(true);
    expect(centre(box(ed, s)).x).toBeCloseTo(centre(box(ed, c)).x);
    expect(centre(box(ed, s)).y).toBeCloseTo(centre(box(ed, c)).y);
    expect(port.items()).toEqual([expect.objectContaining({ id: c, title: "circle + square inside" })]);
    // The next drawing is placed after the circle, not inside it.
    const n = port.create(heading)!;
    expect(overlaps(box(ed, n), box(ed, c))).toBe(false);
    const was = [box(ed, c), box(ed, s)];
    const r = port.remove([c])!;
    expect(r.ids.sort()).toEqual([c, s].sort());
    expect(ed.shapes.map((x) => x.id)).toEqual([n]);
    port.restore(r);
    expect([box(ed, c), box(ed, s)]).toEqual(was);
    expect(port.items().map((i) => i.id)).toEqual([c, n]);
  });

  it("around encloses the corners; inside a joined drawing joins the anchor; beside stays a drawing of its own", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const sq = port.create(square)!;
    const ring = port.create(circle, { relation: "around", of: { id: sq } })!;
    const b = box(ed, sq), o = box(ed, ring);
    expect(o.w).toBeGreaterThanOrEqual(Math.hypot(b.w, b.h)); // a circle round a square reaches its corners
    const dot = port.create({ kind: "shape", shape: "star", title: "star" }, { relation: "inside", of: { id: ring } })!;
    expect(ed.shapes.find((x) => x.id === dot)!.meta.joined).toBe(sq); // the anchor, not the ring
    expect(port.items()).toHaveLength(1);
    const label = port.create(heading, { relation: "below", of: { id: sq } })!;
    expect(ed.shapes.find((x) => x.id === label)!.meta.joined).toBeUndefined();
    expect(box(ed, label).y).toBeGreaterThan(b.y + b.h);
    expect(port.items()).toHaveLength(2);
    expect(port.create(square, { relation: "inside", of: { id: "shape:gone" } })).toBeNull();
  });

  it("joins survive a broken chain: an anchor that is gone, and a corrupt loop, never hang", () => {
    const ed = fakeEditor([
      { id: "a", type: "chalk-freeform", x: 0, y: 0, props: { w: 10, h: 10 }, meta: { origin: "ai", ai_kind: "shape", title: "a", joined: "b", appear_at: 1 } },
      { id: "b", type: "chalk-freeform", x: 0, y: 0, props: { w: 10, h: 10 }, meta: { origin: "ai", ai_kind: "shape", title: "b", joined: "a", appear_at: 2 } },
      { id: "c", type: "chalk-freeform", x: 0, y: 0, props: { w: 10, h: 10 }, meta: { origin: "ai", ai_kind: "shape", title: "c", joined: "gone", appear_at: 3 } },
    ]);
    const port = new TldrawBoardPort(ed as never, null);
    expect(port.items().map((i) => i.id)).toEqual(["c"]); // its anchor is gone: listed on its own
    const s = port.create(square, { relation: "inside", of: { id: "a" } })!;
    expect(ed.shapes.find((x) => x.id === s)!.meta.joined).toBe("a"); // gave up following the loop
    expect(port.remove(["a"])!.ids.sort()).toEqual(["a", "b", s].sort());
  });

  const pipeline: Item = { kind: "diagram", title: "Pipeline", nodes: [{ id: "a", label: "App" }, { id: "b", label: "API" }], edges: [{ from: "a", to: "b" }] };

  it("add_to grows a diagram in place, draws in only the new parts, and pushes what it now covers out of the way", () => {
    const ed = fakeEditor();
    let t = 1;
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const d = port.create(pipeline)!;
    const n1 = port.create(heading)!;
    const n2 = port.create({ kind: "note", style: "text", text: "second" })!;
    const n3 = port.create({ kind: "note", style: "text", text: "third" })!;
    const before = box(ed, d);
    const nodes = [{ id: "c", label: "Queue" }, { id: "d", label: "Worker" }, { id: "e", label: "Database" }, { id: "f", label: "Cache" }];
    expect(port.addTo({ id: d }, nodes, [{ from: "b", to: "c" }, { from: "c", to: "d" }, { from: "d", to: "e" }, { from: "e", to: "f" }])).toBe(true);
    const s = ed.shapes.find((x) => x.id === d)!;
    expect([s.x, s.y]).toEqual([before.x, before.y]); // grows where it is
    expect(box(ed, d).h).toBeGreaterThan(before.h);
    expect(s.meta.grow).toEqual({ at: expect.any(Number), parts: ["c", "d", "e", "f", "edge:b:c", "edge:c:d", "edge:d:e", "edge:e:f"] });
    expect((s.meta.parts as { id: string }[]).map((p) => p.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
    const all = [d, n1, n2, n3].map((id) => box(ed, id));
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlaps(all[i]!, all[j]!)).toBe(false);
    expect(box(ed, n2).y).toBeGreaterThan(box(ed, n1).y); // reading order kept
    expect(port.addTo({ id: d }, [{ id: "c", label: "Queue" }], [])).toBe(false); // nothing new
    expect(port.addTo({ id: n1 }, nodes, [])).toBe(false); // not a diagram
    expect(port.addTo({ id: "shape:gone" }, nodes, [])).toBe(false);
  });

  it("add_to keeps a resized diagram's scale, and pushes a drawing beside it to the right", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const d = port.create(pipeline)!;
    port.scale({ id: d }, 2);
    const side = port.create(heading, { relation: "right_of", of: { id: d } })!;
    const sideAt = box(ed, side);
    expect(port.addTo({ id: d }, [{ id: "c", label: "Queue" }, { id: "x", label: "Logs" }, { id: "y", label: "Metrics" }], [{ from: "b", to: "c" }, { from: "b", to: "x" }, { from: "b", to: "y" }])).toBe(true);
    expect(box(ed, d).w / Number(ed.shapes.find((x) => x.id === d)!.meta.base_w)).toBeCloseTo(2); // still twice the size it was made at
    const s = box(ed, side);
    expect(overlaps(s, box(ed, d))).toBe(false);
    if (s.x !== sideAt.x) expect(s.y).toBe(sideAt.y); // pushed sideways, not down
    ed.shapes.find((x) => x.id === d)!.meta.base_w = 0; // drawn before base sizes were kept
    expect(port.addTo({ id: d }, [{ id: "z", label: "Alerts" }], [{ from: "y", to: "z" }])).toBe(true);
  });

  it("connect draws an arrow between two drawings that follows them when they move and goes when one is erased", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const a = port.create({ kind: "note", style: "text", text: "Browser" })!;
    const b = port.create({ kind: "note", style: "text", text: "Server" })!;
    const arrow = port.connect({ id: a }, { id: b }, "HTTPS")!;
    const m = ed.shapes.find((x) => x.id === arrow)!;
    expect(m.meta).toMatchObject({ origin: "ai", ai_kind: "shape", title: "Browser to Server", ends: [{ id: a }, { id: b }], label: "HTTPS" });
    expect(String(m.props.svg)).toContain("arrow: HTTPS");
    expect(port.connect({ id: a }, { id: "shape:gone" })).toBeNull();
    expect(port.connect({ id: a }, { id: a })).toBeNull(); // overlapping: no room for an arrow
    const plain = port.connect({ id: b }, { id: a })!;
    expect(ed.shapes.find((x) => x.id === plain)!.meta.label).toBeUndefined();
    // Move the server to the right of the browser: the arrow is re-routed to the new spot.
    const was = box(ed, arrow);
    expect(port.change({ id: b }, { at: { relation: "right_of", of: { id: a } } })).toBe(true);
    const now = box(ed, arrow);
    expect(now).not.toEqual(was);
    expect(now.x).toBeGreaterThan(box(ed, a).x);
    // Erasing the browser takes both of its arrows along; undo brings all three back.
    const r = port.remove([a])!;
    expect(r.ids.sort()).toEqual([a, arrow, plain].sort());
    expect(ed.shapes.map((x) => x.id)).toEqual([b]);
  });

  it("an arrow whose ends now touch is left where it was", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const a = port.create(square)!;
    const b = port.create(circle)!;
    const arrow = port.connect({ id: a }, { id: b })!;
    const was = box(ed, arrow);
    expect(port.change({ id: b }, { at: { relation: "inside", of: { id: a } } })).toBe(true);
    expect(box(ed, arrow)).toEqual(was);
  });

  it("change: colour, size, words and place, checked before anything changes", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const c = port.create(circle)!;
    const s = port.create(square, { relation: "inside", of: { id: c } })!;
    const other = port.create(square)!;
    const sh = (id: string) => ed.shapes.find((x) => x.id === id)!;
    expect(port.change({ id: "shape:gone" }, { color: "red" })).toBe(false);
    expect(port.change({ id: c }, { color: "blue" })).toBe(true);
    expect(sh(c).meta.tone).toBe("blue");
    const w = box(ed, c).w;
    expect(port.change({ id: c }, { size: "bigger" })).toBe(true);
    expect(box(ed, c).w).toBeCloseTo(w * SCALE_BY);
    expect(within(box(ed, s), box(ed, c))).toBe(true); // what is inside grows with it
    port.change({ id: c }, { size: "smaller" });
    expect(box(ed, c).w).toBeCloseTo(w);
    // Into itself or into what sits inside it: refused, and the colour asked for with it is not applied either.
    expect(port.change({ id: c }, { color: "red", at: { relation: "inside", of: { id: s } } })).toBe(false);
    expect(port.change({ id: c }, { color: "red", at: { relation: "right_of", of: { id: c } } })).toBe(false);
    expect(port.change({ id: c }, { color: "red", at: { relation: "below", of: { id: "shape:gone" } } })).toBe(false);
    expect(sh(c).meta.tone).toBe("blue");
    // The square comes out of the circle: a drawing of its own again, and no longer goes with the circle.
    expect(port.change({ id: s }, { at: { relation: "right_of", of: { id: c } } })).toBe(true);
    expect(sh(s).meta.joined).toBeNull();
    expect(port.items().map((i) => i.id)).toEqual([c, s, other]);
    expect(overlaps(box(ed, s), box(ed, c))).toBe(false);
    expect(port.remove([c])!.ids).toEqual([c]);
    // And another one goes into a circle by a change: it is scaled to fit and joined.
    const c2 = port.create(circle)!;
    expect(port.change({ id: other }, { at: { relation: "inside", of: { id: c2 } } })).toBe(true);
    expect(within(box(ed, other), box(ed, c2))).toBe(true);
    expect(sh(other).meta).toMatchObject({ joined: c2, relation: "inside" });
  });

  it("relabel: a note rewrites (wrapping like a new one, keeping its place), a shape gets its label, a diagram node or name changes", () => {
    const ed = fakeEditor();
    let t = 1;
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const h = port.create(heading)!;
    const n = port.create({ kind: "note", style: "text", text: "old words" })!;
    const sh = (id: string) => ed.shapes.find((x) => x.id === id)!;
    const long = "Newton's Second Law of Motion and what it means for every moving object";
    expect(port.change({ id: h }, { label: long })).toBe(true);
    const fresh = buildShape({ kind: "note", style: "heading", text: long }, String(sh(h).props.seed))!;
    expect([sh(h).props.w, sh(h).props.h]).toEqual([fresh.w, fresh.h]); // wraps at the same width a new heading would
    expect(sh(h).meta).toMatchObject({ title: long, ai_key: itemKey({ kind: "note", style: "heading", text: long }), order_at: 1 });
    expect(sh(h).meta.appear_at).toBeGreaterThan(2); // draws in again
    expect(port.items().map((i) => i.id)).toEqual([h, n]); // but keeps its place
    expect(port.items()[0]!.key).not.toBe("note:forces"); // "Forces" is no longer on the board: it can be drawn again
    port.change({ id: h }, { label: "Again" });
    expect(sh(h).meta.order_at).toBe(1);
    // A scaled note wraps at the scaled width.
    port.scale({ id: n }, 2);
    port.change({ id: n }, { label: long });
    const scaled = buildShape({ kind: "note", style: "text", text: long }, String(sh(n).props.seed))!;
    expect(Number(sh(n).props.w)).toBeLessThanOrEqual(scaled.w * 2 + 1);
    // Shapes get the label in their drawing and key.
    const c = port.create(circle)!;
    expect(port.change({ id: c }, { label: "Sun" })).toBe(true);
    expect(sh(c).meta).toMatchObject({ title: "Sun", ai_key: "shape:circle:sun", source: { kind: "shape", shape: "circle", label: "Sun" } });
    expect(String(sh(c).props.svg)).toContain("Sun");
    port.scale({ id: c }, 2);
    port.change({ id: c }, { label: "Moon" });
    expect(Number(sh(c).props.w)).toBeCloseTo(2 * Number(sh(c).meta.base_w));
    sh(c).meta.base_w = 0;
    expect(port.change({ id: c }, { label: "Star" })).toBe(true);
    // Diagrams: one node, or the whole diagram's name.
    const d = port.create(pipeline)!;
    expect(port.change({ id: d, part: "b" }, { label: "Gateway" })).toBe(true);
    expect(sh(d).meta).toMatchObject({ grow: { parts: ["b"] }, ai_key: "diagram:app|gateway" });
    expect((sh(d).meta.parts as { label: string }[]).map((p) => p.label)).toEqual(["App", "Gateway"]);
    expect(port.change({ id: d, part: "nope" }, { label: "X" })).toBe(false);
    expect(port.change({ id: d }, { label: "Request path" })).toBe(true);
    expect(sh(d).meta.title).toBe("Request path");
    sh(d).meta.base_w = 0;
    expect(port.change({ id: d, part: "a" }, { label: "Phone" })).toBe(true);
    // Words that can't change: a formula, a library component.
    const f = port.create({ kind: "formula", tex: "F = m a", variables: [], title: "F = ma" })!;
    expect(port.change({ id: f }, { label: "x" })).toBe(false);
  });

  it("animate: point rings it; flow runs a dot along the arrows; the others move the drawing; reduced motion only rings", () => {
    const ed = fakeEditor();
    const timers: (() => void)[] = [];
    const el = { style: {} as Record<string, string>, animate: vi.fn() };
    let rendered: typeof el | null = el;
    const show = vi.fn();
    let reduced = false;
    const port = new TldrawBoardPort(ed as never, { show } as never, { setTimeout: (fn) => (timers.push(fn), timers.length), clearTimeout: () => undefined, shapeElement: () => rendered as never, reducedMotion: () => reduced });
    const d = port.create(pipeline)!;
    const n = port.create(heading)!;
    const rings = () => ed.shapes.filter((s) => s.meta.origin === "highlight").length;
    const dots = () => ed.shapes.filter((s) => s.meta.origin === "motion");
    expect(port.animate({ id: "shape:gone" }, "pulse")).toBe(false);
    expect(port.animate({ id: n }, "point")).toBe(true);
    expect(rings()).toBe(1);
    expect(port.animate({ id: d }, "flow")).toBe(true);
    expect(dots()).toHaveLength(1);
    expect(dots()[0]).toMatchObject({ isLocked: true, type: "chalk-freeform" });
    expect(port.items().map((i) => i.id)).toEqual([d, n]); // the dot is not a lesson drawing
    timers.at(-1)!();
    expect(dots()).toHaveLength(0);
    port.animate({ id: d }, "flow");
    ed.shapes.splice(ed.shapes.findIndex((s) => s.meta.origin === "motion"), 1); // cleared meanwhile
    timers.at(-1)!();
    expect(port.clear()!.ids).not.toContain(expect.stringMatching(/motion/));
    const d2 = port.create(pipeline)!, n2 = port.create(heading)!;
    // A note has no arrows: flow falls back to a pulse of the drawing itself.
    expect(port.animate({ id: n2 }, "flow")).toBe(true);
    expect(el.animate).toHaveBeenLastCalledWith(expect.any(Array), expect.objectContaining({ duration: expect.any(Number) }));
    expect(el.style.transformOrigin).toBe("center");
    for (const m of ["shake", "spin", "grow"] as const) expect(port.animate({ id: d2 }, m)).toBe(true);
    expect(el.animate).toHaveBeenCalledTimes(4);
    expect(show).toHaveBeenCalled(); // and the camera goes to it
    rendered = null; // not on screen: points instead
    const before = rings();
    expect(port.animate({ id: d2 }, "spin")).toBe(true);
    expect(rings()).toBeGreaterThanOrEqual(before);
    reduced = true;
    el.animate.mockClear();
    rendered = el;
    expect(port.animate({ id: d2 }, "flow")).toBe(true);
    expect(port.animate({ id: d2 }, "shake")).toBe(true);
    expect(el.animate).not.toHaveBeenCalled();
    expect(dots()).toHaveLength(0);
    ed.shapes.push({ id: "shape:nobox", type: "draw", x: 0, y: 0, props: {}, meta: { origin: "ai", edges: [{ from: "a", to: "b", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }], base_w: 1, base_h: 1 } });
    reduced = false;
    rendered = null;
    expect(port.animate({ id: "shape:nobox" }, "flow")).toBe(false); // nothing to measure, nothing to ring
  });

  it("the default shape element is the rendered body of the shape in the DOM", () => {
    const body = { tag: "body" };
    const q = vi.fn(() => body);
    vi.stubGlobal("document", { querySelector: q });
    vi.stubGlobal("CSS", { escape: (x: string) => x });
    try {
      expect(domShapeElement("shape:x")).toBe(body);
      expect(q).toHaveBeenCalledWith('[data-shape-id="shape:x"] .tl-html-container > *');
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null, { reducedMotion: () => false });
      const n = port.create(heading)!;
      expect(port.animate({ id: n }, "pulse")).toBe(true); // a body without animate(): rings instead
      expect(ed.shapes.some((s) => s.meta.origin === "highlight")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("nameOf: a part's label, else the drawing's title", () => {
    const ed = fakeEditor([{ id: "u", type: "draw", x: 0, y: 0, props: { w: 1, h: 1 }, meta: { origin: "ai" } }]);
    const port = new TldrawBoardPort(ed as never, null);
    const d = port.create(pipeline)!;
    expect(port.nameOf({ id: d, part: "b" })).toBe("API");
    expect(port.nameOf({ id: d, part: "nope" })).toBe("Pipeline");
    expect(port.nameOf({ id: d })).toBe("Pipeline");
    expect(port.nameOf({ id: "u", part: "x" })).toBe("");
    expect(port.nameOf({ id: "gone" })).toBe("");
  });

  it("snapshot + restore undo a change completely: added keys go, the grow marker is not replayed", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const d = port.create(pipeline)!;
    expect(port.snapshot(["shape:gone"])).toBeNull();
    const snap = port.snapshot([d])!;
    const was = structuredClone(ed.shapes.find((x) => x.id === d)!);
    port.change({ id: d }, { color: "red" });
    port.addTo({ id: d }, [{ id: "c", label: "Queue" }], [{ from: "b", to: "c" }]);
    port.restore(snap);
    const now = ed.shapes.find((x) => x.id === d)!;
    expect(now.meta.tone).toBeUndefined();
    expect(now.meta.grow).toBeUndefined();
    expect(now).toEqual(was);
  });

  it("words inside a circle are written smaller, pen and all; a coloured diagram keeps its colour as it grows and is relabelled", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const c = port.create(circle)!;
    const n = port.create({ kind: "note", style: "heading", text: "A really long heading for a small circle" }, { relation: "inside", of: { id: c } })!;
    const s = ed.shapes.find((x) => x.id === n)!;
    expect(Number(s.props.fontPx)).toBeLessThan(NOTE.headingPx);
    expect(within(box(ed, n), box(ed, c))).toBe(true);
    const d = port.create({ ...pipeline, color: "green" } as Item)!;
    port.addTo({ id: d }, [{ id: "c", label: "Queue" }], [{ from: "b", to: "c" }]);
    expect(ed.shapes.find((x) => x.id === d)!.meta.source).toMatchObject({ color: "green" });
    port.change({ id: d, part: "c" }, { label: "Jobs" });
    expect(ed.shapes.find((x) => x.id === d)!.meta.source).toMatchObject({ color: "green", nodes: expect.arrayContaining([{ id: "c", label: "Jobs" }]) });
  });

  it("a growing diagram below two drawings side by side: only what it covers moves, and nothing overlaps", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const d = port.create(pipeline)!;
    const l = port.create({ kind: "note", style: "text", text: "left" })!;
    const r = port.create({ kind: "note", style: "text", text: "right" }, { relation: "right_of", of: { id: l } })!;
    port.addTo({ id: d }, [{ id: "c", label: "Queue" }, { id: "e", label: "Worker" }, { id: "f", label: "Store" }], [{ from: "b", to: "c" }, { from: "c", to: "e" }, { from: "e", to: "f" }]);
    for (const id of [l, r]) expect(overlaps(box(ed, id), box(ed, d))).toBe(false);
    expect(overlaps(box(ed, l), box(ed, r))).toBe(false);
  });

  it("the flow dot clears itself on real timers too", () => {
    vi.useFakeTimers();
    try {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const d = port.create(pipeline)!;
      port.animate({ id: d }, "flow");
      expect(ed.shapes.some((s) => s.meta.origin === "motion")).toBe(true);
      vi.runAllTimers();
      expect(ed.shapes.some((s) => s.meta.origin === "motion")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("session on the real board: a square drawn into an older circle and the circle recoloured in one plan; one undo takes back both", async () => {
    const ed = fakeEditor();
    let t = 1;
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const c = port.create(circle)!;
    const plans: Plan[] = [{ heard: "", plan: "", sure: 0.9, steps: [{ do: "draw", ref: "sq", item: square, at: { relation: "inside", of: { id: c } } }, { do: "change", target: { id: c }, color: "red" }, { do: "change", target: { ref: "sq" }, color: "blue" }] }];
    const session = new BoardSession({ decide: async () => ({ ok: true, plan: plans.shift() ?? { heard: "", plan: "", sure: 0, steps: [] }, ms: 1 }), board: port, clock: { now: () => t, setTimeout: () => 0, clearTimeout: () => undefined } });
    session.onFinal("Put a square in the circle and make the circle red.", true);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(ed.shapes).toHaveLength(2);
    expect(ed.shapes.find((s) => s.id === c)!.meta.tone).toBe("red");
    expect(session.undo()).toBe(true);
    expect(ed.shapes.map((s) => s.id)).toEqual([c]); // the square stays gone (the circle's snapshot held it)
    expect(ed.shapes[0]!.meta.tone).toBeUndefined();
    session.dispose();
  });

  const arrowLen = (ed: ReturnType<typeof fakeEditor>, id: string) => {
    const [p, q] = (ed.shapes.find((x) => x.id === id)!.meta.edges as { points: { x: number; y: number }[] }[])[0]!.points as [{ x: number; y: number }, { x: number; y: number }];
    return Math.hypot(q.x - p.x, q.y - p.y);
  };

  it("an arrow always gets room for its head and label: drawings too close are moved apart along it", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const a = port.create({ kind: "note", style: "text", text: "Browser" })!;
    const b = port.create({ kind: "note", style: "text", text: "Server" }, { relation: "right_of", of: { id: a } })!;
    const b0 = box(ed, b);
    const arrow = port.connect({ id: a }, { id: b }, "HTTPS over TLS")!;
    expect(arrowLen(ed, arrow)).toBeGreaterThanOrEqual(arrowRoom("HTTPS over TLS") - 0.5);
    expect(box(ed, b).x).toBeGreaterThan(b0.x); // moved further right, still level with it
    expect(box(ed, b).y).toBeCloseTo(b0.y);
    // Make the browser bigger: the server is pushed clear and the arrow keeps its room.
    expect(port.change({ id: a }, { size: "bigger" })).toBe(true);
    expect(overlaps(box(ed, a), box(ed, b))).toBe(false);
    expect(arrowLen(ed, arrow)).toBeGreaterThanOrEqual(arrowRoom("HTTPS over TLS") - 0.5);
  });

  it("arrows between parts of one drawing never pull it apart", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const d = port.create(pipeline)!;
    const was = box(ed, d);
    expect(port.connect({ id: d, part: "a" }, { id: d, part: "b" })).not.toBeNull();
    expect(box(ed, d)).toEqual(was);
  });

  it("a resized drawing pushes neighbours above, below, left and right away in their own direction", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const mid = port.create(circle)!;
    const near = (relation: "above" | "below" | "left_of" | "right_of") => port.create({ kind: "shape", shape: "square", title: relation }, { relation, of: { id: mid } })!;
    const ids = { above: near("above"), below: near("below"), left: near("left_of"), right: near("right_of") };
    const was = Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, box(ed, id)]));
    expect(port.change({ id: mid }, { size: "bigger" })).toBe(true);
    const m = box(ed, mid);
    for (const id of Object.values(ids)) expect(overlaps(box(ed, id), m)).toBe(false);
    expect(box(ed, ids.above).y).toBeLessThan(was.above!.y);
    expect(box(ed, ids.below).y).toBeGreaterThan(was.below!.y);
    expect(box(ed, ids.left).x).toBeLessThan(was.left!.x);
    expect(box(ed, ids.right).x).toBeGreaterThan(was.right!.x);
    // Smaller never pulls anything in.
    const now = Object.values(ids).map((id) => box(ed, id));
    port.change({ id: mid }, { size: "smaller" });
    expect(Object.values(ids).map((id) => box(ed, id))).toEqual(now);
  });

  it("a chain of arrows: making room for one moves the next drawing, and every arrow ends up with room", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const a = port.create({ kind: "note", style: "text", text: "A" })!;
    const b = port.create({ kind: "note", style: "text", text: "B" }, { relation: "right_of", of: { id: a } })!;
    const c = port.create({ kind: "note", style: "text", text: "C" }, { relation: "right_of", of: { id: b } })!;
    const ab = port.connect({ id: a }, { id: b }, "first hop")!;
    const bc = port.connect({ id: b }, { id: c }, "second hop")!;
    port.change({ id: a }, { size: "bigger" });
    for (const [id, label] of [[ab, "first hop"], [bc, "second hop"]] as const) expect(arrowLen(ed, id)).toBeGreaterThanOrEqual(arrowRoom(label) - 0.5);
    for (const [x, y] of [[a, b], [b, c], [a, c]] as const) expect(overlaps(box(ed, x), box(ed, y))).toBe(false);
  });

  it("an arrow whose end the teacher erased by hand stays put while other drawings change", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const a = port.create({ kind: "note", style: "text", text: "A" })!;
    const b = port.create({ kind: "note", style: "text", text: "B" })!;
    const arrow = port.connect({ id: a }, { id: b })!;
    const was = box(ed, arrow);
    ed.shapes.splice(ed.shapes.findIndex((s) => s.id === b), 1); // the tldraw eraser, not the AI
    expect(port.change({ id: a }, { size: "bigger" })).toBe(true);
    expect(box(ed, arrow)).toEqual(was);
  });

  /** The real session on the real board, answering with `plans` in order. */
  const live = (ed: ReturnType<typeof fakeEditor>, port: TldrawBoardPort, plans: Plan[]) => {
    let t = 1_000;
    const s = new BoardSession({ decide: async () => ({ ok: true, plan: plans.shift() ?? { heard: "", plan: "", sure: 0, steps: [] }, ms: 1 }), board: port, clock: { now: () => t, setTimeout: () => 0, clearTimeout: () => undefined } });
    return async (text: string) => { t += 10_000; s.onFinal(text, true); for (let i = 0; i < 10; i++) await Promise.resolve(); return s; };
  };
  const p = (...steps: Plan["steps"]): Plan => ({ heard: "", plan: "", sure: 0.95, steps });

  it("undo takes back only what the plan changed: a drawing erased or moved by hand afterwards stays as the teacher left it", async () => {
    const ed = fakeEditor();
    let t = 1;
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const a = port.create({ kind: "note", style: "text", text: "A" })!;
    const b = port.create({ kind: "note", style: "text", text: "B" })!;
    const c = port.create({ kind: "note", style: "text", text: "C" })!;
    const say = live(ed, port, [p({ do: "change", target: { id: a }, color: "red" })]);
    const s = await say("make A red.");
    expect(ed.shapes.find((x) => x.id === a)!.meta.tone).toBe("red");
    ed.shapes.splice(ed.shapes.findIndex((x) => x.id === b), 1); // the tldraw eraser
    ed.shapes.find((x) => x.id === c)!.x += 333; // dragged by hand
    expect(s.undo()).toBe(true);
    expect(ed.shapes.find((x) => x.id === a)!.meta.tone).toBeUndefined();
    expect(ed.shapes.some((x) => x.id === b)).toBe(false);
    expect(ed.shapes.find((x) => x.id === c)!.x).toBe(333);
  });

  it("undo of an arrow that made room puts the moved drawing back too", async () => {
    const ed = fakeEditor();
    let t = 1;
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const a = port.create({ kind: "note", style: "text", text: "Browser" })!;
    const b = port.create({ kind: "note", style: "text", text: "Server" }, { relation: "right_of", of: { id: a } })!;
    const was = box(ed, b);
    const s = await live(ed, port, [p({ do: "connect", from: { id: a }, to: { id: b }, label: "HTTPS over TLS" })])("connect them.");
    expect(box(ed, b)).not.toEqual(was);
    s.undo();
    expect(ed.shapes).toHaveLength(2);
    expect(box(ed, b)).toEqual(was);
  });

  it("drawing next to something makes room in that direction; a ring drawn around something pushes what it now covers; undo puts all back", async () => {
    const ed = fakeEditor();
    let t = 1;
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const server = port.create({ kind: "note", style: "text", text: "Server" })!;
    const under = port.create({ kind: "note", style: "text", text: "Logs" })!;
    const wasUnder = box(ed, under);
    const say = live(ed, port, [p({ do: "draw", item: { kind: "note", style: "text", text: "Database" }, at: { relation: "below", of: { id: server } } })]);
    const s = await say("the database sits below the server.");
    const db = ed.shapes.find((x) => x.meta.title === "Database")!.id;
    expect(overlaps(box(ed, db), box(ed, under))).toBe(false);
    expect(box(ed, under).y).toBeGreaterThan(wasUnder.y); // pushed down, not sideways
    expect(box(ed, under).x).toBe(wasUnder.x);
    s.undo();
    expect(ed.shapes.some((x) => x.id === db)).toBe(false);
    expect(box(ed, under)).toEqual(wasUnder);
    // A circle around the server reaches past it: the logs under the circle move out.
    const ring = port.create(circle, { relation: "around", of: { id: server } })!;
    expect(overlaps(box(ed, ring), box(ed, under))).toBe(false);
  });
});
