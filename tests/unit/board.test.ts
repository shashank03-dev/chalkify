import { describe, expect, it, vi } from "vitest";
import type { Rect } from "@contracts/types";
import { CAMERA, CameraFollow, easeInOutCubic, frameAround, type CameraEditor } from "@/board/camera";
import { fetchAsrToken, fetchInlinePack, fetchPack, postDecide, postResearch, WARM_UP, warmUp, whenSignedOut } from "@/board/client";
import { Listener, micErrorState, statusFor, type StartCapture } from "@/board/listener";
import { arrowRoom, OR_LINK, spotPoint } from "@/board/compose";
import { CLEAN, nextSlot, PLACE } from "@/board/place";
import { AMBIENT, buildShape, domShapeElement, HIGHLIGHT, NOTE, noteKey, ringShape, SCALE_BY, TldrawBoardPort } from "@/board/tldrawPort";
import { WIGGLE } from "@/canvas/animation/meaning";
import type { OpeningLook } from "@/demo/opening";
import type { TeamDrawing } from "@/demo/team";
import type { BrowserAsr } from "@/board/asr";
import type { Plan } from "@/board/plan";
import { BoardSession } from "@/board/session";
import { INK_WHERE, itemKey, PARTS_MAX, SENT, type Item } from "@/board/types";
import { registry } from "@/library/registry";
import { codeLayout } from "@/library/code";
import { buildSketch } from "@/library/sketch";
import { RateLimiter } from "@/server/guard";
import { decideHandler } from "@/server/handlers";
import type { DecideContext } from "@/board/types";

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
  it("with the side panel open, frames the drawing in the screen left of it (seen live: a take's edge sat under the panel)", () => {
    const f = fakeCameraEditor();
    const setCamera = vi.fn();
    const ed = { ...f.ed, getViewportScreenBounds: () => ({ w: 1280, h: 800 }), setCamera };
    new CameraFollow(ed, () => 50_000, () => false, () => 300).follow(r);
    expect(f.zoom).not.toHaveBeenCalled();
    const cam = setCamera.mock.calls[0]![0] as { x: number; y: number; z: number };
    // The drawing's box on screen: inside 0..980 (left of the panel) with the padding, centred there.
    const left = (r.x + cam.x) * cam.z, right = (r.x + r.w + cam.x) * cam.z;
    expect(left).toBeGreaterThanOrEqual(CAMERA.paddingPx - 1e-6);
    expect(right).toBeLessThanOrEqual(1280 - 300 - CAMERA.paddingPx + 1e-6);
    expect((left + right) / 2).toBeCloseTo((1280 - 300) / 2);
    expect(cam.z).toBe(1); // capped at maxZoom
    // A panel that is closed (0 px), or an editor that can't set the camera, frames as before.
    new CameraFollow(ed, () => 50_000, () => false, () => 0).follow(r);
    new CameraFollow(f.ed, () => 50_000, () => false, () => 300).follow(r);
    expect(f.zoom).toHaveBeenCalledTimes(2);
  });
  it("frameAround zooms out to fit a big drawing beside the panel, and never divides by zero", () => {
    const cam = frameAround({ x: 0, y: 0, w: 2000, h: 400 }, { w: 1280, h: 800 }, 300, 100, 1);
    expect(cam.z).toBeCloseTo((1280 - 300 - 200) / 2000);
    expect((2000 + cam.x) * cam.z).toBeCloseTo(1280 - 300 - 100);
    expect(Number.isFinite(frameAround({ x: 0, y: 0, w: 0, h: 0 }, { w: 100, h: 100 }, 200, 100, 1).z)).toBe(true);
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
  it("warmUp sends one small marked call and never throws", async () => {
    const f = vi.fn(async () => Response.json({ plan: { heard: "", plan: "", sure: 0, steps: [] }, ms: 1 }));
    await warmUp(f as unknown as typeof fetch);
    expect(JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual(WARM_UP);
    expect(WARM_UP).toMatchObject({ warm: true, board: [] });
    await expect(warmUp(vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch)).resolves.toBeUndefined();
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
    expect(await call(res(429, { error: "daily_limit", what: "decide" }))).toEqual({ ok: false, error: "quota" }); // this person's day is used up
    expect(await call(res(503, { error: "busy" }))).toEqual({ ok: false, error: "busy" });
    expect(await call(res(503, { error: "quota" }))).toEqual({ ok: false, error: "quota" });
    expect(await call(res(503, { error: "ai_not_configured" }))).toEqual({ ok: false, error: "failed" });
    expect(await call(res(500, "<html>"))).toEqual({ ok: false, error: "failed" });
    expect(await call(new Error("offline"))).toEqual({ ok: false, error: "failed" });
  });
  it("a 401 (session gone) goes to sign-in and back to this exact page; anything else stays", () => {
    vi.stubGlobal("window", { location: { pathname: "/board", search: "?s=t1", assign: vi.fn() } });
    try {
      const go = vi.fn();
      whenSignedOut(res(401, {}), go);
      expect(go).toHaveBeenCalledWith("/sign-in?next=%2Fboard%3Fs%3Dt1");
      whenSignedOut(res(200, {}), go);
      whenSignedOut(res(429, {}), go);
      expect(go).toHaveBeenCalledTimes(1);
      whenSignedOut(res(401, {}));
      expect(window.location.assign).toHaveBeenCalledWith("/sign-in?next=%2Fboard%3Fs%3Dt1");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("fetchPack: the checked pack, or every problem the server listed, or why it could not ask", async () => {
    const ok = vi.fn(async () => Response.json({ name: "chalkify", product: "Chalkify", keyterms: ["zoom in"] }));
    expect(await fetchPack("chalkify", ok as never)).toEqual({ ok: true, name: "chalkify", product: "Chalkify", keyterms: ["zoom in"], look: { names: [] } });
    // The part names and brand for the background motion: only well-formed names, only a #RRGGBB brand.
    const look = async (body: object) => ((await fetchPack("c", (async () => Response.json({ name: "c", product: "C", keyterms: [], ...body })) as never)) as { look: unknown }).look;
    expect(await look({ names: [{ label: "App server", aliases: ["server", 3] }, { label: 1 }, null, { label: "Gemini" }], brand: "#3B3FD8" })).toEqual({ names: [{ label: "App server", aliases: ["server"] }, { label: "Gemini", aliases: [] }], brand: "#3B3FD8" });
    expect(await look({ names: "x", brand: "red\" onload=\"x" })).toEqual({ names: [] });
    expect(await look({ brand: 7 })).toEqual({ names: [] });
    // The opening's words: kept when there is a name and a #RRGGBB brand; the rest only when well-formed.
    const full = { product: "Chalkify", saidAs: "chalk if eye", problem: "slide decks", line: "Say it. See it.", lineCues: ["say it see it", 4], next: { title: "How it listens", cues: ["it listens"] }, brand: "#3B3FD8", logo: "<svg/>" };
    expect(await look({ opening: full })).toEqual({ names: [], opening: { ...full, lineCues: ["say it see it"] } });
    expect(await look({ opening: { product: "Chalkify", brand: "#3B3FD8", problem: " ", next: { cues: ["x"] } } })).toEqual({ names: [], opening: { product: "Chalkify", brand: "#3B3FD8", lineCues: [] } });
    expect(await look({ opening: { product: "Chalkify", brand: "#3B3FD8" } })).toEqual({ names: [], opening: { product: "Chalkify", brand: "#3B3FD8", lineCues: [] } });
    for (const bad of [null, "x", { product: "C" }, { brand: "#3B3FD8" }, { product: "C", brand: "blue" }, { product: 3, brand: "#3B3FD8" }]) expect(await look({ opening: bad })).toEqual({ names: [] });
    // The team: kept with a name, a #RRGGBB brand and at least one named member; an unsafe photo is left out.
    const team = { product: "Chalkify", brand: "#3B3FD8", logo: "<svg/>", members: [{ name: "Asha Rao", saidAs: "asha", role: "engineer", photo: "/team/asha.jpg" }, { name: "Ben", photo: "javascript:x" }, { role: "nameless" }, null] };
    expect(await look({ team })).toEqual({ names: [], team: { product: "Chalkify", brand: "#3B3FD8", logo: "<svg/>", members: [{ name: "Asha Rao", saidAs: "asha", role: "engineer", photo: "/team/asha.jpg" }, { name: "Ben" }] } });
    expect(await look({ team: { product: "C", brand: "#3B3FD8", members: [{ name: "A" }] } })).toEqual({ names: [], team: { product: "C", brand: "#3B3FD8", members: [{ name: "A" }] } }); // no logo
    // The closing: kept with a name, a #RRGGBB brand and a call to action; topics only with a title and a known part.
    const closing = { product: "C", brand: "#3B3FD8", cta: "Try C", logo: "<svg/>", cues: ["thank you", 1], topics: [{ title: "T", cues: ["t"], part: "talk" }, { title: "X", part: "other" }, { part: "talk" }, null] };
    expect(await look({ closing })).toEqual({ names: [], closing: { product: "C", brand: "#3B3FD8", cta: "Try C", logo: "<svg/>", cues: ["thank you"], topics: [{ title: "T", cues: ["t"], part: "talk" }] } });
    expect(await look({ closing: { product: "C", brand: "#3B3FD8", cta: "Try C" } })).toEqual({ names: [], closing: { product: "C", brand: "#3B3FD8", cta: "Try C", cues: [], topics: [] } });
    for (const bad of [null, { product: "C", brand: "#3B3FD8" }, { product: "C", brand: "x", cta: "Try" }, { brand: "#3B3FD8", cta: "Try" }]) expect(await look({ closing: bad })).toEqual({ names: [] });
    for (const bad of [null, { product: "C", brand: "#3B3FD8", members: [] }, { product: "C", brand: "blue", members: [{ name: "A" }] }, { brand: "#3B3FD8", members: [{ name: "A" }] }, { product: "C", brand: "#3B3FD8", members: "A" }]) expect(await look({ team: bad })).toEqual({ names: [] });
    expect(ok).toHaveBeenCalledWith("/api/demo/pack?name=chalkify");
    expect(await fetchPack("x", (async () => Response.json({ error: "bad_pack", problems: ["a", "b"] }, { status: 422 })) as never)).toEqual({ ok: false, problems: ["a", "b"] });
    expect(await fetchPack("x", (async () => new Response("oops", { status: 500 })) as never)).toEqual({ ok: false, problems: ["the server answered 500"] });
    expect(await fetchPack("x", (async () => Response.json({ name: "x" })) as never)).toEqual({ ok: false, problems: ["the server answered 200"] });
    expect(await fetchPack("x", (async () => { throw new Error("offline"); }) as never)).toEqual({ ok: false, problems: ["the server could not be reached"] });
    expect(await fetchPack("a b", (async (u: string) => Response.json({ problems: [u] }, { status: 400 })) as never)).toEqual({ ok: false, problems: ["/api/demo/pack?name=a%20b"] });
  });

  it("fetchInlinePack: a pack made in setup, checked by the server; named inline; every failure says why", async () => {
    const f = vi.fn(async (_u: string, init?: RequestInit) => { expect(JSON.parse(String(init?.body))).toEqual({ pack: { a: 1 } }); return Response.json({ product: "C", keyterms: ["k"], names: [] }); });
    expect(await fetchInlinePack({ a: 1 }, f as never)).toEqual({ ok: true, name: "inline", product: "C", keyterms: ["k"], look: { names: [] } });
    expect(f.mock.calls[0]![0]).toBe("/api/demo/pack/check");
    expect(await fetchInlinePack({}, (async () => Response.json({ error: "bad_pack", problems: ["too big"] }, { status: 422 })) as never)).toEqual({ ok: false, problems: ["too big"] });
    expect(await fetchInlinePack({}, (async () => new Response("x", { status: 500 })) as never)).toEqual({ ok: false, problems: ["the server answered 500"] });
    expect(await fetchInlinePack({}, (async () => { throw new Error("offline"); }) as never)).toEqual({ ok: false, problems: ["the server could not be reached"] });
  });

  it("postResearch: the notes, or null whatever goes wrong", async () => {
    const notes = { topic: "T", things: [{ label: "A" }], links: [], order: [], sources: [] };
    const f = vi.fn(async (_u: string, init?: RequestInit) => { expect(JSON.parse(String(init!.body))).toEqual({ topic: "T" }); return Response.json({ notes }); });
    expect(await postResearch("T", f as never)).toEqual(notes);
    expect(f.mock.calls[0]![0]).toBe("/api/board/research");
    expect(await postResearch("T", (async () => Response.json({ notes: null })) as never)).toBeNull();
    expect(await postResearch("T", (async () => Response.json({ error: "research_not_configured" }, { status: 503 })) as never)).toBeNull();
    expect(await postResearch("T", (async () => new Response("x")) as never)).toBeNull();
    expect(await postResearch("T", (async () => { throw new Error("offline"); }) as never)).toBeNull();
  });

  it("defaults to the global fetch", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(res(200, { token: "t" }));
    expect(await fetchAsrToken()).toBe("t");
    spy.mockResolvedValue(res(503, { error: "busy" }));
    expect(await postDecide({ recent: "", fresh: "f", board: [] })).toEqual({ ok: false, error: "busy" });
    spy.mockResolvedValue(res(404, { problems: ["gone"] }));
    expect(await fetchPack("x")).toEqual({ ok: false, problems: ["gone"] });
    expect(await postResearch("x")).toBeNull();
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
  it("sketch: the AI's own drawing is drawn like a doodle (3 boil variants, labelled parts with boxes)", () => {
    const sketch = buildSketch("Kite <x>", [{ id: "sail", label: "sail", draw: "path M200 20 L320 160 L200 360 L80 160 Z", fill: "red" }, { id: "tail", label: "tail", draw: "path M200 360 Q240 380 220 400" }])!;
    const d = buildShape({ kind: "sketch", title: "Kite <x>", sketch }, "s9")!;
    expect(d.type).toBe("chalk-freeform");
    const svg = String(d.props.svg);
    expect(svg.match(/data-boil-variant=/g)).toHaveLength(3);
    expect(svg).toContain('aria-label="Kite x"');
    expect(d.parts!.map((p) => p.id)).toEqual(["sail", "tail"]);
    expect(d.parts!.every((p) => p.bbox!.w > 0)).toBe(true);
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
    const handlers: ((prev: S, next: S) => void)[] = [];
    const deleted: ((gone: S) => void)[] = [];
    const camera = { x: 0, y: 0, z: 1 };
    // Like tldraw: a delete of a shape that is gone does nothing; after-delete handlers run for each one removed.
    const del = (id: string) => {
      const i = shapes.findIndex((s) => s.id === id);
      if (i < 0) return;
      const [gone] = shapes.splice(i, 1);
      for (const h of [...deleted]) h(gone!);
    };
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
      /** The topmost shape whose box holds the page point (as tldraw's hit test, for boxes). */
      getShapeAtPoint: (p: { x: number; y: number }) => [...shapes].reverse().find((s) => s.props.w !== undefined && p.x >= s.x && p.x <= s.x + Number(s.props.w) && p.y >= s.y && p.y <= s.y + Number(s.props.h)),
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
        const from = structuredClone(x);
        if (p.x !== undefined) x.x = p.x;
        if (p.y !== undefined) x.y = p.y;
        if (p.props) x.props = { ...x.props, ...p.props };
        if (p.meta) x.meta = { ...x.meta, ...p.meta };
        for (const h of [...handlers]) h(from, structuredClone(x));
      }),
      store: { put: vi.fn((rs: S[]) => rs.forEach((r) => { const i = shapes.findIndex((y) => y.id === r.id); if (i >= 0) shapes[i] = r; })) },
      // Like tldraw: after-change handlers run on every shape change; `state` is the select tool's state.
      state: "select.idle",
      selected: [] as string[],
      isIn(path: string) { return this.state === path; },
      getSelectedShapeIds() { return this.selected; },
      sideEffects: {
        registerAfterChangeHandler: (_t: string, fn: (prev: S, next: S) => void) => { handlers.push(fn); return () => handlers.splice(handlers.indexOf(fn), 1); },
        registerAfterDeleteHandler: (_t: string, fn: (gone: S) => void) => { deleted.push(fn); return () => deleted.splice(deleted.indexOf(fn), 1); },
      },
      events: [] as ((info: { name?: string }) => void)[],
      on(_n: string, fn: (info: { name?: string }) => void) { this.events.push(fn); },
      off(_n: string, fn: (info: { name?: string }) => void) { this.events.splice(this.events.indexOf(fn), 1); },
      /** Puts a shape to `to` as tldraw would, telling the after-change handlers. */
      set(id: string, to: S) {
        const i = shapes.findIndex((y) => y.id === id);
        const from = structuredClone(shapes[i]!);
        shapes[i] = structuredClone(to);
        for (const h of [...handlers]) h(from, structuredClone(to));
      },
      /**
       * The teacher drags (or with `resize`, stretches) shapes by hand, as one gesture of the select tool, in a few
       * pointer moves. `cancel`: they press Escape and tldraw rolls every change of the gesture back (in `order`).
       */
      drag(id: string, dx: number, dy: number, o: { resize?: number; also?: string[]; cancel?: "anchor first" | "rest first" } = {}) {
        for (const e of [...this.events]) e({ name: "pointer_down" });
        const before = structuredClone(shapes);
        this.state = o.resize ? "select.resizing" : "select.translating";
        this.selected = [id, ...(o.also ?? [])];
        for (let step = 0; step < 3; step++) {
          for (const e of [...this.events]) e({ name: "pointer_move" });
          for (const sid of this.selected) {
            const x = structuredClone(shapes.find((y) => y.id === sid)!);
            x.x += dx / 3;
            x.y += dy / 3;
            if (o.resize && step === 0) x.props = { ...x.props, w: Number(x.props.w) * o.resize, h: Number(x.props.h) * o.resize };
            this.set(sid, x);
          }
        }
        if (o.cancel) {
          const changed = before.filter((b) => JSON.stringify(b) !== JSON.stringify(shapes.find((y) => y.id === b.id)));
          const order = o.cancel === "anchor first" ? changed.sort((a) => (a.id === id ? -1 : 1)) : changed.sort((a) => (a.id === id ? 1 : -1));
          for (const b of order) this.set(b.id, b);
        }
        this.state = "select.idle";
        this.selected = [];
      },
    };
  }
  const heading: Item = { kind: "note", style: "heading", text: "Forces" };

  describe("code drawings", () => {
    const LINES = ["s = []", "s.append(3)", "", "s.pop()"];
    const code: Item = { kind: "code", title: "Stack", language: "Python", lines: LINES, notes: [{ line: 2, text: "push" }] };
    const TRACE = { input: "push 3, pop", result: "empty", views: [{ id: "s", kind: "stack" as const, label: "s" }], steps: [
      { line: 1, say: "empty", set: { s: { items: [], pairs: [], edges: [], marks: [] } } },
      { line: 2, say: "3 on top", set: { s: { items: ["3"], pairs: [], edges: [], marks: [] } } },
    ] };

    it("builds a code shape: the program as data, sized by its layout, its lines as parts", () => {
      const b = buildShape(code, "c")!;
      const l = codeLayout({ title: "Stack", language: "Python", lines: LINES, notes: [{ line: 2, text: "push" }] });
      expect(b.type).toBe("chalk-code");
      expect(JSON.parse(String(b.props.payload))).toEqual({ title: "Stack", language: "Python", lines: LINES, notes: [{ line: 2, text: "push" }] });
      expect([b.w, b.h, b.props.w, b.props.h, b.props.ai]).toEqual([l.w, l.h, l.w, l.h, true]);
      expect(b.parts!.map((p) => p.id)).toEqual(["l1", "l2", "l4"]);
      expect(b.parts![1]!.bbox).toEqual(l.lines[1]);
    });

    it("lists it as code with its lines; reads its program back; nothing else is code", () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null, { now: () => 5 });
      const id = port.create(code)!, other = port.create(heading)!;
      expect(port.items()[0]).toMatchObject({ kind: "code", title: "Stack", parts: [{ id: "l1", label: "line 1: s = []" }, { id: "l2", label: "line 2: s.append(3)" }, { id: "l4", label: "line 4: s.pop()" }] });
      expect(port.items()[0]!.runs).toBeUndefined();
      expect(port.codeOf({ id, part: "l2" })).toEqual({ title: "Stack", language: "Python", lines: LINES, notes: [{ line: 2, text: "push" }] });
      expect(port.codeOf({ id: other })).toBeNull();
      expect(port.codeOf({ id: "shape:gone" })).toBeNull();
      // A saved board's broken payload reads as no code.
      ed.shapes.find((x) => x.id === id)!.props.payload = "{";
      expect(port.codeOf({ id })).toBeNull();
    });

    it("starts a run: the steps checked again, the drawing grown at its scale, the run's start kept; what it covers moves aside", () => {
      const ed = fakeEditor();
      let t = 1000;
      const port = new TldrawBoardPort(ed as never, null, { now: () => t });
      const id = port.create(code)!;
      const s = ed.shapes.find((x) => x.id === id)!;
      s.props = { ...s.props, w: Number(s.props.w) * 2, h: Number(s.props.h) * 2 }; // made bigger by hand
      const grown = codeLayout({ title: "Stack", language: "Python", lines: LINES, notes: [{ line: 2, text: "push" }], trace: TRACE });
      // A drawing just right of where the run will reach.
      const near: S = { id: "shape:near", type: "chalk-freeform", x: s.x + Number(s.props.w) + 40, y: s.y, props: { w: 100, h: 100, svg: "" }, meta: { origin: "ai", ai_kind: "shape", title: "near" } };
      ed.shapes.push(near);
      t = 2000;
      expect(port.run({ id, part: "l1" }, TRACE as never)).toBe(true);
      expect(JSON.parse(String(s.props.payload)).trace).toEqual(TRACE);
      expect([s.props.w, s.props.h]).toEqual([grown.w * 2, grown.h * 2]);
      expect(s.meta).toMatchObject({ base_w: grown.w, base_h: grown.h, run: { at: 2000, from: 0 } });
      expect(near.x).toBeGreaterThanOrEqual(s.x + Number(s.props.w));
      expect(port.items().find((x) => x.id === id)!.runs).toBe(true);
      // A drawing from before sizes were kept: its scale is read against its own layout.
      const old = port.create(code)!, o = ed.shapes.find((x) => x.id === old)!;
      o.props = { ...o.props, w: Number(o.props.w) * 1.5, h: Number(o.props.h) * 1.5 };
      delete o.meta.base_w;
      expect(port.run({ id: old }, TRACE as never)).toBe(true);
      expect(o.props.w).toBeCloseTo(grown.w * 1.5);
      // Steps that don't fit its code, a drawing that is not code, or one that is gone: nothing happens.
      expect(port.run({ id }, { ...TRACE, steps: TRACE.steps.map((x) => ({ ...x, line: 3 })) } as never)).toBe(false);
      expect(port.run({ id: "shape:near" }, TRACE as never)).toBe(false);
      expect(port.run({ id: "shape:gone" }, TRACE as never)).toBe(false);
    });

    it("steers a run by voice, kept out of undo; a control that changes nothing, or no run, is false; pointing stands in for an unstarted run", () => {
      const ed = fakeEditor();
      let t = 1000;
      const port = new TldrawBoardPort(ed as never, null, { now: () => t, setTimeout: () => 0, clearTimeout: () => undefined });
      const id = port.create(code)!;
      expect(port.control({ id }, "next")).toBe(false); // no run yet
      expect(port.control({ id: "shape:gone" }, "again")).toBe(false);
      port.run({ id }, TRACE as never);
      t = 1500;
      expect(port.control({ id }, "pause")).toBe(true);
      expect(ed.shapes.find((x) => x.id === id)!.meta.run).toEqual({ at: 1500, from: 0, paused: true });
      expect(ed.run).toHaveBeenLastCalledWith(expect.any(Function), { history: "ignore" });
      expect(port.control({ id }, "pause")).toBe(false);
      expect(port.control({ id }, "next")).toBe(true);
      expect(ed.shapes.find((x) => x.id === id)!.meta.run).toEqual({ at: 1500, from: 1, paused: true });
      // A run state a saved board mangled: play starts over.
      ed.shapes.find((x) => x.id === id)!.meta.run = "junk";
      expect(port.control({ id }, "play")).toBe(true);
      expect(ed.shapes.find((x) => x.id === id)!.meta.run).toEqual({ at: 1500, from: 0 });
      const rings = ed.shapes.length;
      expect(port.animate({ id }, "run")).toBe(true);
      expect(ed.shapes.length).toBe(rings + 1); // the red ring
    });
  });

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
    expect(port.items().map(({ box: _b, ...x }) => x)).toEqual([{ id: id1, kind: "note", title: "Forces", heading: true, key: "note:forces", inView: true }, { id: id2, kind: "formula", title: "F = ma", key: "formula:F=ma", inView: true }]);
    expect(port.items()[0]!.box).toEqual({ x: ed.shapes.find((x) => x.id === id1)!.x, y: ed.shapes.find((x) => x.id === id1)!.y, w: expect.any(Number), h: expect.any(Number) });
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
      { id: "e", type: "chalk-hand", x: 0, y: 0, props: {}, meta: { origin: "ai", ai_kind: "note", appear_at: 10 } },
    ]);
    expect(new TldrawBoardPort(ed as never, null).items().map((i) => i.id)).toEqual(["a", "d", "b", "c", "e"]);
    expect(new TldrawBoardPort(ed as never, null).items()[4]!.box).toBeUndefined(); // no box: none listed
    expect(new TldrawBoardPort(ed as never, null).items()[0]).toEqual({ id: "a", kind: "note", title: "", inView: true, box: { x: 0, y: 0, w: 1, h: 1 } });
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

  it("a redraw: the new drawing centred where the old one was, its arrows drawn to the new one (words and style kept), the old one and its arrows removed", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const a = port.create(circle)!, b = port.create(square)!;
    port.connect({ id: a }, { id: b }, "makes");
    port.connect({ id: b }, { id: a }, undefined, "or");
    const was = centre(box(ed, a));
    const r = port.replace({ id: a }, { kind: "shape", shape: "triangle", title: "triangle" })!;
    expect(centre(box(ed, r.id))).toEqual(was);
    expect(ed.shapes.some((s) => s.id === a)).toBe(false);
    expect(r.removed.ids).toContain(a);
    expect(r.links).toHaveLength(2);
    const links = r.links.map((id) => ed.shapes.find((s) => s.id === id)!.meta);
    expect(links.map((m) => [m.ends, m.label, m.style])).toEqual([[[{ id: r.id }, { id: b }], "makes", undefined], [[{ id: b }, { id: r.id }], undefined, "or"]]);
    port.restore(r.removed);
    expect(ed.shapes.some((s) => s.id === a)).toBe(true);
    // Gone, or a drawing that can't be built: nothing changes.
    expect(port.replace({ id: "shape:gone" }, square)).toBeNull();
    const n = ed.shapes.length;
    expect(port.replace({ id: b }, { kind: "component", component: "nope", version: "1", params: {}, title: "x" })).toBeNull();
    expect(ed.shapes).toHaveLength(n);
    // An arrow whose other end has gone (deleted outside the board's tools) is not drawn again.
    const c = port.create(circle)!, d = port.create(square)!;
    port.connect({ id: c }, { id: d });
    ed.shapes.splice(ed.shapes.findIndex((s) => s.id === d), 1);
    expect(port.replace({ id: c }, square)!.links).toEqual([]);
  });

  // ---- Annotations (annotate): a label with an arrow on a drawing, a part, a spot, or the speaker's own ink. ----
  const leafDiagram: Item = { kind: "diagram", title: "Leaf", nodes: [{ id: "blade", label: "blade" }, { id: "stalk", label: "stalk" }], edges: [{ from: "blade", to: "stalk" }] };
  const notesOf = (ed: ReturnType<typeof fakeEditor>) => ed.shapes.filter((s) => s.meta.note);
  const shapeOf = (ed: ReturnType<typeof fakeEditor>, id: string) => ed.shapes.find((s) => s.id === id)!;
  const labelBox = (s: S) => { const b = (s.meta.note as { box: Rect }).box; return { x: s.x + b.x, y: s.y + b.y, w: b.w, h: b.h }; };
  const arrowEnd = (s: S) => { const p = (s.meta.edges as { points: { x: number; y: number }[] }[])[0]!.points[1]!; return { x: s.x + p.x, y: s.y + p.y }; };

  it("annotate: a label outside the drawing with an arrow to its spot; listed on the drawing, never on its own; it draws in", () => {
    const ed = fakeEditor();
    let t = 1;
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const c = port.create(circle)!;
    const id = port.annotate({ id: c }, "rim", "right")!;
    const n = ed.shapes.find((s) => s.id === id)!;
    const cb = box(ed, c);
    expect(n.meta).toMatchObject({ origin: "ai", ai_kind: "shape", title: "rim on circle", ai_key: noteKey({ id: c }, "rim"), joined: c, relation: "labels", note: { on: { id: c }, label: "rim", spot: "right" } });
    expect(typeof n.meta.appear_at).toBe("number");
    expect(String(n.props.svg)).toContain('aria-label="label: rim"');
    expect(overlaps(labelBox(n), cb)).toBe(false);
    expect(arrowEnd(n).x).toBeCloseTo(spotPoint(cb, "right").x);
    expect(arrowEnd(n).y).toBeCloseTo(spotPoint(cb, "right").y);
    expect(port.items()).toEqual([expect.objectContaining({ id: c, notes: ["rim"] })]);
    // Their words in any case are the same label (the repeat key).
    expect(noteKey({ id: c }, "The Rim!")).toBe(noteKey({ id: c }, "the rim"));
    expect(port.annotate({ id: "shape:gone" }, "x")).toBeNull();
  });

  it("on a drawing with labelled parts: a spot is a spot on its ink (not on its labels), and the label and arrow keep clear of its labels", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const balloon: Item = { kind: "sketch", title: "Balloon", sketch: buildSketch("Balloon", [{ id: "envelope", label: "envelope", draw: "path M200 20 Q320 20 320 140 Q320 220 230 270 L170 270 Q80 220 80 140 Q80 20 200 20 Z bold", fill: "red" }, { id: "basket", label: "basket", draw: "line 172 270 180 320; line 228 270 220 320; rect 165 320 70 50" }])! };
    const id = port.create(balloon)!;
    const s = shapeOf(ed, id), sb = box(ed, id);
    const own = (s.meta.label_boxes as Rect[]).map((b) => ({ x: sb.x + b.x, y: sb.y + b.y, w: b.w, h: b.h }));
    expect(own).toHaveLength(2);
    const parts = (s.meta.parts as { bbox: Rect }[]).map((p) => ({ x: sb.x + p.bbox.x, y: sb.y + p.bbox.y, w: p.bbox.w, h: p.bbox.h }));
    const ink = { x: Math.min(...parts.map((p) => p.x)), y: Math.min(...parts.map((p) => p.y)), w: 0, h: 0 };
    ink.w = Math.max(...parts.map((p) => p.x + p.w)) - ink.x; ink.h = Math.max(...parts.map((p) => p.y + p.h)) - ink.y;
    for (const spot of ["bottom_left", "left", "top_right", "middle"] as const) {
      const n = shapeOf(ed, port.annotate({ id }, `ropes ${spot}`, spot)!);
      expect(arrowEnd(n).x).toBeCloseTo(spotPoint(ink, spot).x);
      expect(arrowEnd(n).y).toBeCloseTo(spotPoint(ink, spot).y);
      for (const o of own) expect(overlaps(labelBox(n), o)).toBe(false);
    }
    // A part of it: the spot is on that part.
    const b = shapeOf(ed, port.annotate({ id, part: "basket" }, "wicker", "bottom")!);
    const part = port.targetRect({ id, part: "basket" })!;
    expect(arrowEnd(b).y).toBeCloseTo(spotPoint(part, "bottom").y);
    // Made bigger: its labels and ink are scaled with it.
    expect(port.scale({ id }, 2)).toBe(true);
    const big = box(ed, id), k = big.w / sb.w;
    const n = shapeOf(ed, port.annotate({ id }, "big", "left")!);
    expect(arrowEnd(n).x).toBeCloseTo(big.x + (spotPoint(ink, "left").x - sb.x) * k, 0);
  });

  it("a drawing whose parts are measured on screen (no stored boxes) and one saved before sizes were kept: spots on the whole box", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const c = port.create(circle)!;
    shapeOf(ed, c).meta.parts = [{ id: "rim", label: "rim" }]; // found on screen when needed, no stored box
    const n = shapeOf(ed, port.annotate({ id: c }, "block", "top_left")!);
    expect(arrowEnd(n).x).toBeCloseTo(spotPoint(box(ed, c), "top_left").x, 1);
    expect(arrowEnd(n).y).toBeCloseTo(spotPoint(box(ed, c), "top_left").y, 1);
    const old = port.create(circle)!;
    delete shapeOf(ed, old).meta.base_w;
    const m = shapeOf(ed, port.annotate({ id: old }, "rim", "right")!);
    expect(arrowEnd(m).x).toBeCloseTo(spotPoint(box(ed, old), "right").x, 1);
  });

  it("annotate a part: the arrow ends on that part's spot; a second label on the drawing keeps clear of the first", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const d = port.create(leafDiagram)!;
    const a = shapeOf(ed, port.annotate({ id: d, part: "blade" }, "veins")!);
    const part = port.targetRect({ id: d, part: "blade" })!;
    expect(arrowEnd(a).x).toBeCloseTo(part.x + part.w / 2);
    expect(arrowEnd(a).y).toBeCloseTo(part.y + part.h / 2);
    const b = shapeOf(ed, port.annotate({ id: d, part: "blade" }, "stomata", "bottom")!);
    expect(overlaps(labelBox(a), labelBox(b))).toBe(false);
    expect(port.items()[0]!.notes).toEqual(["veins", "stomata"]);
  });

  it("labels go with their drawing: moved and pushed with it, kept on a hand drag, re-placed (not stretched) on a resize", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const c = port.create(circle)!;
    const n = port.annotate({ id: c }, "rim", "right")!;
    // w: the label's own width (its lettering size), not the shape's, which also holds the arrow.
    const at = () => { const s = ed.shapes.find((x) => x.id === n)!; return { dx: s.x - box(ed, c).x, dy: s.y - box(ed, c).y, w: labelBox(s).w }; };
    const was = at();
    ed.drag(c, 300, 120);
    expect(at().dx).toBeCloseTo(was.dx);
    expect(at().dy).toBeCloseTo(was.dy);
    // Resized by hand: the label is placed again at its own size, beside the new outline.
    ed.drag(c, 0, 0, { resize: 2 });
    expect(at().w).toBe(was.w);
    expect(overlaps(labelBox(ed.shapes.find((x) => x.id === n)!), box(ed, c))).toBe(false);
    expect(arrowEnd(ed.shapes.find((x) => x.id === n)!).x).toBeCloseTo(spotPoint(box(ed, c), "right").x);
    // Made bigger by the board: the same.
    ed.resizeShape.mockClear();
    expect(port.scale({ id: c }, 1.5)).toBe(true);
    expect(ed.resizeShape).toHaveBeenCalledTimes(1); // the circle, not the label
    expect(at().w).toBe(was.w);
    expect(overlaps(labelBox(ed.shapes.find((x) => x.id === n)!), box(ed, c))).toBe(false);
  });

  it("a label pushes aside a drawing it lands on, never the drawing it labels", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const c = port.create(circle)!;
    const s = port.create(square, { relation: "right_of", of: { id: c } })!;
    const was = box(ed, c);
    const n = shapeOf(ed, port.annotate({ id: c }, "a long label for the rim", "right")!);
    expect(box(ed, c)).toEqual(was);
    expect(overlaps(box(ed, s), labelBox(n))).toBe(false);
  });

  it("labels are erased, restored, taken back by undo and removed by hand with their drawing; a removed node takes its labels", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const c = port.create(circle)!;
    port.annotate({ id: c }, "rim");
    const r = port.remove([c])!;
    expect(notesOf(ed)).toHaveLength(0);
    port.restore(r);
    expect(notesOf(ed)).toHaveLength(1);
    // Erased by hand (tldraw's eraser): a label pointing at nothing goes too.
    ed.deleteShapes([c]);
    expect(notesOf(ed)).toHaveLength(0);
    // One node taken out of a diagram takes the labels on that node, not the others.
    const d = port.create(leafDiagram)!;
    port.annotate({ id: d, part: "blade" }, "veins");
    port.annotate({ id: d }, "leaf");
    expect(port.removePart({ id: d, part: "blade" })).toBe(true);
    expect(notesOf(ed).map((s) => (s.meta.note as { label: string }).label)).toEqual(["leaf"]);
  });

  it("a diagram that grows moves its labels to where their part is now", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const d = port.create(leafDiagram)!;
    const n = port.annotate({ id: d, part: "stalk" }, "petiole")!;
    expect(port.addTo({ id: d }, [{ id: "root", label: "root" }, { id: "soil", label: "soil" }], [{ from: "stalk", to: "root" }, { from: "root", to: "soil" }])).toBe(true);
    const part = port.targetRect({ id: d, part: "stalk" })!;
    const end = arrowEnd(ed.shapes.find((x) => x.id === n)!);
    expect(end.x).toBeCloseTo(part.x + part.w / 2);
    expect(end.y).toBeCloseTo(part.y + part.h / 2);
  });

  it("the speaker's ink: listed in pieces on screen, oldest first, with where it is and its labels; never as an AI drawing", () => {
    const stroke = (id: string, x: number, y: number, w = 40, h = 40): S => ({ id, type: "draw", x, y, props: { w, h }, meta: {} });
    // Two strokes that touch are one piece (a sun and its ray); one far away is another; one off screen is left out.
    const ed = fakeEditor([stroke("shape:sun", 100, 100), stroke("shape:ray", 145, 100, 30, 10), stroke("shape:hill", 1700, 1300, 200, 80), stroke("shape:far", 90_000, 0)]);
    ed.viewport = { x: 0, y: 0, w: 2000, h: 1500 };
    const port = new TldrawBoardPort(ed as never, null);
    expect(port.ink()).toEqual([{ id: "shape:sun", where: "top left" }, { id: "shape:hill", where: "bottom right" }]);
    // The piece is the target: its box is the whole piece.
    expect(port.targetRect({ id: "shape:ray" })).toEqual({ x: 100, y: 100, w: 75, h: 40 });
    const n = shapeOf(ed, port.annotate({ id: "shape:sun" }, "sun")!);
    expect(n.meta.joined).toBe("shape:sun");
    expect(port.ink()[0]).toEqual({ id: "shape:sun", where: "top left", notes: ["sun"] });
    expect(port.items()).toEqual([]);
    expect(port.nameOf({ id: "shape:sun" })).toBe("");
    expect(n.meta.title).toBe("sun on your drawing");
    // A second label on the same piece (by its other stroke) keeps clear of the first.
    const m = shapeOf(ed, port.annotate({ id: "shape:ray" }, "rays", "top_right")!);
    expect(overlaps(labelBox(n), labelBox(m))).toBe(false);
    expect(port.ink()[0]!.notes).toEqual(["sun", "rays"]);
    // Their ink is never pushed by its own labels.
    expect(ed.shapes.find((s) => s.id === "shape:sun")!.x).toBe(100);
  });

  it("a label whose drawing went without the board knowing stays put; dragging other ink leaves other labels alone", () => {
    const ink: S = { id: "shape:ink", type: "draw", x: 0, y: 900, props: { w: 60, h: 60 }, meta: {} };
    const ed = fakeEditor([ink]);
    const port = new TldrawBoardPort(ed as never, null);
    const c = port.create(circle)!, d = port.create(leafDiagram)!;
    const n = port.annotate({ id: c }, "rim")!;
    const was = structuredClone(shapeOf(ed, n));
    ed.drag("shape:ink", 40, 0); // their ink moves: the circle's label has nothing to do with it
    expect(shapeOf(ed, n)).toEqual(was);
    ed.shapes.splice(ed.shapes.findIndex((s) => s.id === c), 1); // gone outside the board's tools (no delete handler)
    expect(port.addTo({ id: d }, [{ id: "r", label: "root" }], [{ from: "stalk", to: "r" }])).toBe(true); // re-routes every label
    expect(shapeOf(ed, n).x).toBe(was.x);
  });

  it("only the newest SENT.ink pieces; the middle and the edges of the screen have their names", () => {
    const ed = fakeEditor(Array.from({ length: SENT.ink + 3 }, (_, i): S => ({ id: `shape:k${i}`, type: "draw", x: (i % 4) * 600, y: Math.floor(i / 4) * 300, props: { w: 20, h: 20 }, meta: {} })));
    ed.viewport = { x: 0, y: 0, w: 2400, h: 1500 };
    const port = new TldrawBoardPort(ed as never, null);
    const ink = port.ink();
    expect(ink).toHaveLength(SENT.ink);
    expect(ink[0]!.id).toBe("shape:k3");
    expect(new Set(ink.map((x) => x.where)).size).toBeGreaterThan(3);
    for (const x of ink) expect(INK_WHERE).toContain(x.where);
  });

  it("their ink dragged or resized by hand: its labels follow; erased by hand: its labels go; pushed by a new drawing: its labels go along", () => {
    const sun: S = { id: "shape:sun", type: "draw", x: 0, y: 0, props: { w: 60, h: 60 }, meta: {} };
    const ed = fakeEditor([sun]);
    const port = new TldrawBoardPort(ed as never, null);
    const n = port.annotate({ id: "shape:sun" }, "sun", "right")!;
    const end = () => arrowEnd(ed.shapes.find((x) => x.id === n)!);
    ed.drag("shape:sun", 200, 50);
    expect(end().x).toBeCloseTo(spotPoint(box(ed, "shape:sun"), "right").x);
    expect(end().y).toBeCloseTo(spotPoint(box(ed, "shape:sun"), "right").y);
    ed.drag("shape:sun", 0, 0, { resize: 2 });
    expect(end().x).toBeCloseTo(spotPoint(box(ed, "shape:sun"), "right").x);
    // Not a drag (the board moving things, or a shape with no label): nothing to follow.
    ed.updateShape({ id: "shape:sun", x: 5 });
    // A drawing placed on top of their ink pushes it, and its label goes with it.
    const before = { s: box(ed, "shape:sun"), n: { x: ed.shapes.find((x) => x.id === n)!.x, y: ed.shapes.find((x) => x.id === n)!.y } };
    const c = port.create(square, { relation: "below", of: { id: port.create(heading)! } });
    expect(c).not.toBeNull();
    const after = { s: box(ed, "shape:sun"), n: { x: ed.shapes.find((x) => x.id === n)!.x, y: ed.shapes.find((x) => x.id === n)!.y } };
    expect(after.n.x - before.n.x).toBeCloseTo(after.s.x - before.s.x);
    expect(after.n.y - before.n.y).toBeCloseTo(after.s.y - before.s.y);
    ed.deleteShapes(["shape:sun"]);
    expect(notesOf(ed)).toHaveLength(0);
  });

  it("a square inside a circle is one drawing: centred within it, listed as inside it, erased and restored together", () => {
    const ed = fakeEditor();
    let t = 1;
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const c = port.create(circle)!;
    const s = port.create(square, { relation: "inside", of: { id: c } })!;
    expect(within(box(ed, s), box(ed, c))).toBe(true);
    expect(centre(box(ed, s)).x).toBeCloseTo(centre(box(ed, c)).x);
    expect(centre(box(ed, s)).y).toBeCloseTo(centre(box(ed, c)).y);
    expect(port.items()).toEqual([expect.objectContaining({ id: c, title: "circle" }), expect.objectContaining({ id: s, title: "square inside circle" })]);
    // The next drawing is placed after the circle, not inside it.
    const n = port.create(heading)!;
    expect(overlaps(box(ed, n), box(ed, c))).toBe(false);
    const was = [box(ed, c), box(ed, s)];
    const r = port.remove([c])!;
    expect(r.ids.sort()).toEqual([c, s].sort());
    expect(ed.shapes.map((x) => x.id)).toEqual([n]);
    port.restore(r);
    expect([box(ed, c), box(ed, s)]).toEqual(was);
    expect(port.items().map((i) => i.id)).toEqual([c, s, n]);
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
    expect(port.items().map((i) => i.title)).toEqual(["square", "circle around square", "star inside square"]);
    const label = port.create(heading, { relation: "below", of: { id: sq } })!;
    expect(ed.shapes.find((x) => x.id === label)!.meta.joined).toBeUndefined();
    expect(box(ed, label).y).toBeGreaterThan(b.y + b.h);
    expect(port.items()).toHaveLength(4);
    expect(port.create(square, { relation: "inside", of: { id: "shape:gone" } })).toBeNull();
  });

  it("joins survive a broken chain: an anchor that is gone, and a corrupt loop, never hang", () => {
    const ed = fakeEditor([
      { id: "a", type: "chalk-freeform", x: 0, y: 0, props: { w: 10, h: 10 }, meta: { origin: "ai", ai_kind: "shape", title: "a", joined: "b", appear_at: 1 } },
      { id: "b", type: "chalk-freeform", x: 0, y: 0, props: { w: 10, h: 10 }, meta: { origin: "ai", ai_kind: "shape", title: "b", joined: "a", appear_at: 2 } },
      { id: "c", type: "chalk-freeform", x: 0, y: 0, props: { w: 10, h: 10 }, meta: { origin: "ai", ai_kind: "shape", title: "c", joined: "gone", appear_at: 3 } },
    ]);
    const port = new TldrawBoardPort(ed as never, null);
    // Its anchor gone: listed as a drawing of its own. A corrupt loop still lists each one once.
    expect(port.items().map((i) => [i.id, i.title])).toEqual([["a", "a with b"], ["b", "b with a"], ["c", "c"]]);
    const s = port.create(square, { relation: "inside", of: { id: "a" } })!;
    expect(ed.shapes.find((x) => x.id === s)!.meta.joined).toBe("a"); // gave up following the loop
    expect(port.remove(["a"])!.ids.sort()).toEqual(["a", "b", s].sort());
  });

  const pipeline: Item = { kind: "diagram", title: "Pipeline", nodes: [{ id: "a", label: "App" }, { id: "b", label: "API" }], edges: [{ from: "a", to: "b" }] };

  it("a diagram tells the model its arrows, so a demo adds only the prepared ones it doesn't have", () => {
    const port = new TldrawBoardPort(fakeEditor() as never, null);
    const d = port.create(pipeline)!;
    port.create({ kind: "note", style: "text", text: "no arrows" });
    expect(port.items().map((i) => i.links)).toEqual([[{ from: "a", to: "b" }], undefined]);
    expect(d).toBeTruthy();
  });

  it("reveal frames drawings by following the camera, or, forced, at once even right after a camera move", () => {
    const ed = fakeEditor();
    const follow = vi.fn(), show = vi.fn();
    const port = new TldrawBoardPort(ed as never, { follow, show } as never, {});
    const a = port.create(heading)!;
    port.reveal([a]);
    expect(follow).toHaveBeenCalledTimes(1);
    expect(show).not.toHaveBeenCalled();
    port.reveal([a], true);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ w: expect.any(Number) }));
    expect(port.camera("back")).toBe(true); // a forced move can be gone back from
    port.reveal(["shape:gone"], true);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("recap: captions at once, each picture once the board exported it; a closing lockup is its own drawing, under the recap", async () => {
    const ed = fakeEditor() as ReturnType<typeof fakeEditor> & { getSvgString: unknown };
    let t = 1;
    ed.getSvgString = vi.fn(async ([id]: string[]) => { if (id === "shape:broken") throw new Error("no"); return { svg: `<svg data-of="${id}"/>`, width: 10, height: 10 }; });
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const d = port.create(pipeline)!;
    const opening = port.open({ stage: "name", text: "Chalkify", fontPx: 112, ink: "#3B3FD8", underline: true })!;
    const id = port.recap([{ id: d, title: "How it works" }, { id: "shape:broken", title: "Gone" }])!;
    const s = () => ed.shapes.find((x) => x.id === id)!;
    expect(s().meta).toMatchObject({ ai_kind: "recap", title: "Recap", parts: [{ id: "recap:0", label: "How it works" }, { id: "recap:1", label: "Gone" }] });
    expect(String(s().props.svg)).not.toContain("<image");
    await vi.waitFor(() => expect(String(s().props.svg)).toContain(encodeURIComponent(`<svg data-of="${d}"/>`)));
    expect(s().meta.grow).toEqual({ at: expect.any(Number), parts: ["recap:0:pic"] }); // the one that could not be exported keeps its caption only
    expect(ed.getSvgString).toHaveBeenCalledWith([d], { background: false, padding: 12 });
    // Taken back before the pictures came: nothing comes back.
    const gone = port.recap([{ id: d, title: "Again" }])!;
    port.remove([gone]);
    await new Promise((r) => setTimeout(r, 0));
    expect(ed.shapes.find((x) => x.id === gone)).toBeUndefined();
    const lockup = port.open({ stage: "cta", text: "Try it", fontPx: 80, ink: "#3B3FD8", underline: false }, { relation: "below", of: { id } })!;
    expect(lockup).not.toBe(opening);
    expect(box(ed, lockup).y).toBeGreaterThanOrEqual(box(ed, id).y + box(ed, id).h);
    const mid = (r: { x: number; w: number }) => r.x + r.w / 2;
    expect(mid(box(ed, lockup))).toBeCloseTo(mid(box(ed, id)), 5); // centred under the recap (seen live: lined up left)
    expect(ed.shapes.find((x) => x.id === lockup)!.meta.ai_kind).toBe("closing");
    expect(port.open({ stage: "end", text: "Chalkify", fontPx: 112, ink: "#3B3FD8", underline: true })).toBe(lockup); // morphs the lockup, not the opening
    expect(mid(box(ed, lockup))).toBeCloseTo(mid(box(ed, id)), 5); // and the name stays centred
    expect(ed.shapes.find((x) => x.id === opening)!.props.text).toBe("Chalkify");
    expect(ed.shapes.find((x) => x.id === lockup)!.meta).toMatchObject({ ai_key: "closing:end", morph: { from: { stage: "cta", text: "Try it" } } });
    expect(buildShape({ kind: "recap", titles: [] }, "x")!.w).toBe(32);
  });

  it("team: the first teammate draws the team; each next one joins in place, only the new member draws in, and neighbours move aside", () => {
    const ed = fakeEditor();
    let t = 1;
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const one: TeamDrawing = { product: "Chalkify", brand: "#3B3FD8", members: [{ name: "Asha Rao", role: "engineer" }] };
    const id = port.team(one)!;
    const s = () => ed.shapes.find((x) => x.id === id)!;
    expect(s()).toMatchObject({ type: "chalk-freeform", meta: { ai_kind: "team", title: "Team", appear_at: 1, source: { kind: "team", team: one } } });
    expect(port.items()).toEqual([expect.objectContaining({ id, kind: "team", parts: [{ id: "member:0", label: "Asha Rao" }] })]);
    const right = port.create({ kind: "note", style: "text", text: "beside" }, { relation: "right_of", of: { id } })!;
    const at = [s().x, s().y];
    const two: TeamDrawing = { ...one, members: [...one.members, { name: "Ben Ito" }] };
    expect(port.team(two)).toBe(id);
    expect([s().x, s().y]).toEqual(at);
    expect(s().meta).toMatchObject({ ai_key: "team:asha rao|ben ito", grow: { at: expect.any(Number), parts: ["member:1"] }, source: { kind: "team", team: two } });
    expect(String(s().props.svg)).toContain('data-label="Ben Ito"');
    expect(overlaps(box(ed, id), box(ed, right))).toBe(false); // the wider team pushed the note aside
    expect(buildShape({ kind: "team", team: two }, "x")!.parts!.map((p) => p.label)).toEqual(["Asha Rao", "Ben Ito"]);
  });

  it("open: the first opening step is drawn like any drawing; the next morphs it in place and pushes what it now covers", () => {
    const ed = fakeEditor();
    let t = 1;
    const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
    const problem: OpeningLook = { stage: "problem", text: "slide decks", fontPx: 72, ink: "#6B6C75", underline: false };
    const name: OpeningLook = { stage: "name", text: "Chalkify and friends", fontPx: 112, ink: "#3B3FD8", underline: true, logo: "<svg/>" };
    const id = port.open(problem)!;
    const s = () => ed.shapes.find((x) => x.id === id)!;
    expect(s()).toMatchObject({ type: "chalk-opening", props: { stage: "problem", text: "slide decks", logo: "" }, meta: { ai_kind: "opening", title: "slide decks", appear_at: 1 } });
    expect(port.items()).toEqual([expect.objectContaining({ id, kind: "opening", title: "slide decks" })]);
    const below = port.create({ kind: "note", style: "text", text: "next thing" })!;
    const was = box(ed, id);
    expect(port.open(name)).toBe(id);
    const now = box(ed, id);
    expect([now.x + now.w / 2, now.y]).toEqual([was.x + was.w / 2, was.y]); // turns into the name where it is, around the same centre
    expect((s().meta.morph as { dx: number }).dx).toBeCloseTo((now.w - was.w) / 2, 5); // the step before is drawn where it was
    expect(s().props).toMatchObject({ stage: "name", text: "Chalkify and friends", ink: "#3B3FD8", underline: true, logo: "<svg/>" });
    expect(s().meta).toMatchObject({ title: "Chalkify and friends", ai_key: "opening:name", appear_at: 1, morph: { from: problem, at: expect.any(Number) } });
    expect(overlaps(box(ed, id), box(ed, below))).toBe(false); // the bigger name pushed the note below aside
    expect(port.open({ ...name, stage: "line", text: "Say it", logo: undefined })).toBe(id);
    expect((s().meta.morph as { from: OpeningLook }).from).toEqual(name); // each step morphs from the one before
    expect(port.items().filter((i) => i.kind === "opening")).toHaveLength(1);
  });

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

  it("second take: marked on the drawing and listed; right of the original, below when right is taken; the 'or' mark follows, and goes when an end is erased by hand", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const a = port.create(circle)!;
    port.create(square, { relation: "inside", of: { id: a } }); // part of the original: never in the way
    expect(port.freeSide({ id: a }, square)).toBe("right_of");
    const t = port.create(square, { relation: port.freeSide({ id: a }, square), of: { id: a } }, { takeOf: a, take: 1 })!;
    // Far enough away that the "or" link between them reads as a link, not a stray dash.
    expect(box(ed, t).x - (box(ed, a).x + box(ed, a).w)).toBeGreaterThanOrEqual(OR_LINK.room - 1);
    expect(port.items().find((x) => x.id === t)).toMatchObject({ takeOf: a, take: 1 });
    expect(port.items().find((x) => x.id === a)!.takeOf).toBeUndefined();
    // Zoomed right in, a take is shrunk to a quarter of what is on screen (never below half size).
    const v = ed.viewport;
    ed.viewport = { x: 0, y: 0, w: 200, h: 200 };
    const big = port.create(square, { relation: "below", of: { id: a } }, { takeOf: a, take: 2 })!, plainBig = port.create(square)!;
    expect(box(ed, big).w).toBeCloseTo(box(ed, plainBig).w * Math.max(CLEAN.takeMin, Math.min(1, Math.sqrt((0.25 * 200 * 200) / (box(ed, plainBig).w * box(ed, plainBig).h)))));
    expect(box(ed, big).w).toBeLessThan(box(ed, plainBig).w);
    port.remove([big, plainBig]);
    ed.viewport = v;
    // Right is now taken by the first take: the next one goes below; with below taken too, right again.
    expect(port.freeSide({ id: a }, square)).toBe("below");
    port.create(square, { relation: "below", of: { id: a } });
    expect(port.freeSide({ id: a }, square)).toBe("right_of");
    const link = port.connect({ id: a }, { id: t }, undefined, "or")!;
    const m = ed.shapes.find((x) => x.id === link)!;
    expect(m.meta).toMatchObject({ style: "or", ends: [{ id: a }, { id: t }] });
    expect(String(m.props.svg)).toContain('aria-label="or"');
    expect(String(m.meta.title)).toContain(" or ");
    // It follows a move, still an 'or'.
    const was = box(ed, link);
    ed.drag(t, 0, 300);
    expect(box(ed, link)).not.toEqual(was);
    expect(String(ed.shapes.find((x) => x.id === link)!.props.svg)).toContain('aria-label="or"');
    // Erased by hand: the take stays, the link goes; a plain arrow is left to its own rules.
    const plain = port.connect({ id: t }, { id: a })!;
    ed.deleteShape(a);
    expect(ed.shapes.some((x) => x.id === t)).toBe(true);
    expect(ed.shapes.some((x) => x.id === link)).toBe(false);
    expect(ed.shapes.some((x) => x.id === plain)).toBe(true);
    // A copy is marked too; and the board stops listening on dispose.
    const c = port.create(square, undefined, { copyOf: t })!;
    expect(port.items().find((x) => x.id === c)!.copyOf).toBe(t);
    port.dispose();
    const l2 = port.connect({ id: t }, { id: c }, undefined, "or")!;
    ed.deleteShape(c);
    expect(ed.shapes.some((x) => x.id === l2)).toBe(true);
  });

  it("callback copy: 40% of the original beside the newest (below when right is taken), marked copy_of; a click on it shows the original, a drag doesn't", () => {
    const ed = fakeEditor();
    const follow = { follow: vi.fn(), show: vi.fn() };
    const port = new TldrawBoardPort(ed as never, follow as never);
    const cell = port.create(circle)!;
    const near = port.create(square)!;
    const c = port.copy({ id: cell }, { id: near })!;
    const [o, n, k] = [box(ed, cell), box(ed, near), box(ed, c)];
    expect(k.w).toBeCloseTo(o.w * CLEAN.copyScale);
    expect(k.x).toBeGreaterThan(n.x + n.w); // right of the newest
    const m = ed.shapes.find((x) => x.id === c)!.meta;
    expect(m).toMatchObject({ copy_of: cell, origin: "ai", title: "circle" });
    expect(m.ai_key).toBe(`copy:${ed.shapes.find((x) => x.id === cell)!.meta.ai_key}`);
    expect(port.items().find((x) => x.id === c)!.copyOf).toBe(cell);
    // Right of the newest is now taken: the next copy goes below it.
    const c2 = port.copy({ id: cell }, { id: near })!;
    expect(box(ed, c2).y).toBeGreaterThan(n.y + n.h);
    // A click (down and up on it, barely moving) shows the original; a drag or a click elsewhere does not.
    // Screen points are page points x2 in the fake editor.
    const on = (id: string, dx = 0) => { const b = box(ed, id); return { x: (b.x + b.w / 2) * 2 + dx, y: (b.y + b.h / 2) * 2 }; };
    const press = (name: string, point?: { x: number; y: number }) => { for (const e of [...ed.events]) e({ name, ...(point ? { point } : {}) } as never); };
    press("pointer_down", on(c)); press("pointer_up", on(c, 3));
    expect(follow.show).toHaveBeenCalledTimes(1);
    press("pointer_down", on(c)); press("pointer_up", on(c, 9)); // a small drag
    press("pointer_down", on(c)); press("pointer_up", on(near));
    press("pointer_down", { x: -99_999, y: -99_999 }); press("pointer_up", on(c)); // pressed on nothing
    press("pointer_down"); press("pointer_up", on(c)); // no point
    press("pointer_down", on(near)); press("pointer_up", on(near)); // not a copy
    press("pointer_down", on(c)); press("pointer_up"); // no point at the end
    expect(follow.show).toHaveBeenCalledTimes(1);
    // Its original erased: a click does nothing.
    port.remove([cell]);
    press("pointer_down", on(c)); press("pointer_up", on(c));
    expect(follow.show).toHaveBeenCalledTimes(1);
    expect(port.copy({ id: "shape:gone" }, { id: near })).toBeNull();
    // A drawing made before content keys: still copied.
    ed.shapes.push({ id: "shape:nokey", type: "chalk-freeform", x: 5000, y: 0, props: { w: 100, h: 100 }, meta: { origin: "ai", ai_kind: "shape" } });
    const old = port.copy({ id: "shape:nokey" }, { id: near });
    expect(ed.shapes.find((x) => x.id === old)!.meta.ai_key).toBe("copy:shape:nokey");
    expect(port.copy({ id: c }, { id: "shape:gone" })).toBeNull();
    expect(port.view()).toEqual(ed.viewport);
    // The side panel's strip is not in view: 400 screen px at zoom 2 hide 200 page px on the right.
    const covered = new TldrawBoardPort(Object.assign(ed, { getZoomLevel: () => 2 }) as never, null, { cover: () => 400 });
    expect(covered.view()).toEqual({ ...ed.viewport, w: ed.viewport.w - 200 });
  });

  it("items list each arrow's two drawings; a diagram grows to 8 nodes at most", () => {
    const ed = fakeEditor();
    const port = new TldrawBoardPort(ed as never, null);
    const a = port.create(circle)!, b = port.create(square)!;
    const l = port.connect({ id: a }, { id: b })!;
    expect(port.items().find((x) => x.id === l)!.ends).toEqual([a, b]);
    const nodes = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `n${from + i}`, label: `thing ${from + i}` }));
    const d = port.create({ kind: "diagram", title: "D", nodes: nodes(7), edges: [] })!;
    expect(port.addTo({ id: d }, nodes(3, 7), [])).toBe(true);
    expect(port.items().find((x) => x.id === d)!.parts).toHaveLength(8);
  });

  it("freeSide for a drawing that can't be built uses a default size; a shape with no box is no obstacle", () => {
    const ed = fakeEditor([{ id: "shape:nobox", type: "draw", x: 0, y: 0, props: {}, meta: {} }]);
    const port = new TldrawBoardPort(ed as never, null);
    const a = port.create(circle)!;
    expect(port.freeSide({ id: a }, { kind: "doodle", doodle: "no-such", title: "x" })).toBe("right_of");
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

  it("motions played on the page (not in the store) are reported, so Playback can record them", () => {
    const ed = fakeEditor();
    const el = { style: {} as Record<string, string>, animate: vi.fn(), querySelectorAll: () => [] };
    const seen: unknown[] = [];
    const port = new TldrawBoardPort(ed as never, { show: vi.fn() } as never, { setTimeout: () => 0, shapeElement: () => el as never, partScreenRect: () => null, onMotion: (e) => seen.push(e) });
    const d = port.create(pipeline)!;
    port.animate({ id: d }, "shake");
    port.ambient({ id: d, part: "a" }, "mention");
    port.animate({ id: d }, "point"); // a ring is a shape: in the store already
    expect(seen).toEqual([{ id: d, motion: "shake" }, { id: d, motion: "wiggle", part: "a" }]);
  });

  it("ambient: a packet runs the arrows once, a mention rings and wiggles one part; never the camera, nothing under reduced motion or off screen", () => {
    const ed = fakeEditor();
    const timers: { fn: () => void; ms: number }[] = [];
    const part = (id: string, animate?: unknown) => ({ getAttribute: () => id, style: {} as Record<string, string>, animate });
    const a1 = part("a", vi.fn()), b = part("b", vi.fn()), a2 = part("a", vi.fn()), old = part("a"); // two boil copies of "a"; one without WAAPI
    let el: unknown = { querySelectorAll: vi.fn(() => [a1, b, a2, old]) };
    const show = vi.fn();
    let reduced = false;
    const port = new TldrawBoardPort(ed as never, { show } as never, { setTimeout: (fn, ms) => (timers.push({ fn, ms: ms! }), timers.length), clearTimeout: () => undefined, shapeElement: () => el as never, partScreenRect: () => null, reducedMotion: () => reduced });
    const d = port.create(pipeline)!, n = port.create(heading)!;
    show.mockClear();
    const overlays = () => ed.shapes.filter((x) => x.meta.origin === "motion");

    expect(port.ambient({ id: d }, "packet", "#3B3FD8")).toBe(true);
    expect(overlays()).toHaveLength(1);
    const svg = String(overlays()[0]!.props.svg);
    expect(svg).toContain('fill="#3B3FD8"');
    expect(svg.match(/<circle/g)).toHaveLength(1); // one arrow, one pass
    timers.at(-1)!.fn();
    expect(overlays()).toHaveLength(0);
    expect(port.ambient({ id: d }, "packet")).toBe(true);
    expect(String(overlays()[0]!.props.svg)).toContain(`fill="${HIGHLIGHT.color}"`);
    timers.at(-1)!.fn();

    expect(port.ambient({ id: d, part: "a" }, "mention", "#3B3FD8")).toBe(true);
    expect(overlays()).toHaveLength(1);
    expect(String(overlays()[0]!.props.svg)).toContain("#3B3FD8"); // the ring, in the brand
    expect(timers.at(-1)!.ms).toBe(AMBIENT.ringMs);
    for (const p of [a1, a2]) {
      expect(p.animate).toHaveBeenCalledWith([...WIGGLE.keyframes], expect.objectContaining({ easing: `steps(${WIGGLE.frames}, jump-end)` }));
      expect(p.style).toMatchObject({ transformBox: "fill-box", transformOrigin: "center" });
    }
    expect(b.animate).not.toHaveBeenCalled();
    timers.at(-1)!.fn();
    el = null; // not rendered: the ring still shows
    expect(port.ambient({ id: d, part: "b" }, "mention")).toBe(true);
    timers.at(-1)!.fn();
    expect(show).not.toHaveBeenCalled(); // background motion never moves the camera
    expect(port.items().map((i) => i.id)).toEqual([d, n]);

    expect(port.ambient({ id: n }, "packet")).toBe(false); // a note has no arrows
    expect(port.ambient({ id: d }, "mention")).toBe(false); // a mention is of a part
    expect(port.ambient({ id: d, part: "nope" }, "mention")).toBe(true); // a part it can't find: the whole drawing rings
    timers.at(-1)!.fn();
    expect(port.ambient({ id: "shape:gone" }, "packet")).toBe(false);
    reduced = true;
    expect(port.ambient({ id: d }, "packet")).toBe(false);
    reduced = false;
    ed.viewport = { x: 50_000, y: 50_000, w: 100, h: 100 };
    expect(port.ambient({ id: d }, "packet")).toBe(false);
    expect(overlays()).toHaveLength(0);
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
      // A mention looks the drawing up in the DOM the same way (the body here has no parts to wiggle).
      const pipe = port.create({ kind: "diagram", title: "P", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] })!;
      expect(port.ambient({ id: pipe, part: "a" }, "mention")).toBe(true);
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

  describe("audit: what the request, parts, joins and undo must never do", () => {
    /** The context the session would send for this board, posted to the real decide route (no AI configured). */
    const posted = async (port: TldrawBoardPort, fresh = "and so on.") => {
      let ctx: DecideContext | null = null;
      const s = new BoardSession({ decide: async (c) => { ctx = c; return { ok: false, error: "busy" }; }, board: port, clock: { now: () => 0, setTimeout: () => 0, clearTimeout: () => undefined } });
      s.onFinal(fresh, true);
      for (let i = 0; i < 5; i++) await Promise.resolve();
      s.dispose();
      const res = await decideHandler(new Request("http://localhost/api/board/decide", { method: "POST", headers: { origin: "http://localhost" }, body: JSON.stringify(ctx) }), { env: {}, fetchFn: fetch, limiter: new RateLimiter(1000), pool: null });
      return { status: res.status, ctx: ctx! as DecideContext };
    };

    it("the board as sent always passes the route's checks: long notes joined by an arrow, a long formula, a long note inside a shape, a big component", async () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const long = (w: string) => `${w} ${"word ".repeat(40)}`.slice(0, 140);
      const a = port.create({ kind: "note", style: "text", text: long("first") })!;
      const b = port.create({ kind: "note", style: "text", text: long("second") })!;
      expect(port.connect({ id: a }, { id: b }, "then")).not.toBeNull();
      const tex = `x = ${Array.from({ length: 60 }, (_, i) => `a_{${i}}`).join(" + ")}`.slice(0, 300);
      port.create({ kind: "formula", tex, variables: [], title: tex });
      const c = port.create(circle)!;
      port.create({ kind: "note", style: "text", text: long("inside") }, { relation: "inside", of: { id: c } });
      port.create({ kind: "component", component: "cmp_binary_tree", version: "1.0.0", params: { values: Array.from({ length: 31 }, (_, i) => i * 1000) }, title: "Tree" });
      const { status, ctx } = await posted(port);
      expect(status).toBe(503); // got past the request checks to "no AI configured"
      expect(ctx.board.every((b) => b.title.length <= 200)).toBe(true);
    });

    it("a full board of 12-part diagrams with long non-English labels, plus long speech, still fits the request cap", async () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const label = (i: number) => `é${i}`.padEnd(40, "é");
      for (let d = 0; d < 10; d++) port.create({ kind: "diagram", title: "é".repeat(80), nodes: Array.from({ length: 12 }, (_, i) => ({ id: `node_${"x".repeat(26)}_${i}`, label: label(i) })), edges: [] });
      const { status } = await posted(port, "é".repeat(2500) + ".");
      expect(status).toBe(503);
    });

    it("a drawing inside another is its own line: erase, recolour or resize the square and the circle stays as it was", async () => {
      const ed = fakeEditor();
      let t = 1;
      const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
      const c = port.create(circle)!;
      const sq = port.create(square, { relation: "inside", of: { id: c } })!;
      expect(port.items().map((i) => [i.id, i.title])).toEqual([[c, "circle"], [sq, "square inside circle"]]);
      const cWas = box(ed, c);
      expect(port.change({ id: sq }, { color: "red" })).toBe(true);
      expect(ed.shapes.find((x) => x.id === sq)!.meta.tone).toBe("red");
      expect(ed.shapes.find((x) => x.id === c)!.meta.tone).toBeUndefined();
      expect(port.change({ id: sq }, { size: "smaller" })).toBe(true);
      expect(box(ed, c)).toEqual(cWas);
      const r = port.remove([sq])!;
      expect(r.ids).toEqual([sq]);
      expect(ed.shapes.map((x) => x.id)).toEqual([c]);
      // A plain square drawn later is not a repeat of the one that was inside the circle.
      port.restore(r);
      const say = live(ed, port, [p({ do: "draw", item: square })]);
      await say("now draw a square.");
      expect(ed.shapes.filter((x) => x.meta.title === "square")).toHaveLength(2);
    });

    it("a part is never widened to the whole drawing: resize or move a node is refused, recolour colours just that node", () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const d = port.create(pipeline)!;
      const was = structuredClone(ed.shapes.find((x) => x.id === d)!);
      const other = port.create(circle)!;
      expect(port.change({ id: d, part: "b" }, { size: "bigger" })).toBe(false);
      expect(port.change({ id: d, part: "b" }, { at: { relation: "right_of", of: { id: other } } })).toBe(false);
      expect(ed.shapes.find((x) => x.id === d)).toEqual(was);
      expect(port.change({ id: d, part: "b" }, { color: "red" })).toBe(true);
      const now = ed.shapes.find((x) => x.id === d)!;
      expect(now.meta.tone).toBeUndefined();
      expect((now.meta.source as { nodes: { id: string; color?: string }[] }).nodes.map((n) => n.color)).toEqual([undefined, "red"]);
      expect(port.change({ id: d, part: "nope" }, { color: "red" })).toBe(false);
      expect(port.change({ id: other, part: "x" }, { color: "red" })).toBe(false); // a shape has no parts
    });

    it("erasing a diagram node removes just that node, its arrows and any arrow drawn to it; Z brings it all back", async () => {
      const ed = fakeEditor();
      let t = 1;
      const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
      const d = port.create({ kind: "diagram", title: "Flow", nodes: [{ id: "a", label: "App" }, { id: "b", label: "API" }, { id: "c", label: "DB" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }] })!;
      const note = port.create({ kind: "note", style: "text", text: "Logs" })!;
      const toB = port.connect({ id: note }, { id: d, part: "b" })!;
      const toD = port.connect({ id: note }, { id: d })!;
      const was = structuredClone(ed.shapes);
      const say = live(ed, port, [p({ do: "erase", what: "it", target: { id: d, part: "b" } })]);
      const s = await say("remove the API from the flow.");
      const src = ed.shapes.find((x) => x.id === d)!.meta.source as { nodes: { id: string }[]; edges: unknown[] };
      expect(src.nodes.map((n) => n.id)).toEqual(["a", "c"]);
      expect(src.edges).toEqual([]);
      expect(ed.shapes.some((x) => x.id === toB)).toBe(false); // its arrow pointed at nothing now
      expect(ed.shapes.some((x) => x.id === toD)).toBe(true);
      expect(s.state.activity?.did).toEqual([{ k: "erased", what: "API" }]);
      expect(s.undo()).toBe(true);
      expect(ed.shapes.map((x) => x.id).sort()).toEqual(was.map((x) => x.id).sort());
      expect((ed.shapes.find((x) => x.id === d)!.meta.source as { nodes: unknown[] }).nodes).toHaveLength(3);
    });

    it("a part that is not a diagram node, or a diagram's last node, cannot be erased: nothing changes and the board says why", async () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const one = port.create({ kind: "diagram", title: "One", nodes: [{ id: "a", label: "App" }], edges: [] })!;
      const f = port.create({ kind: "formula", tex: "F = m a", variables: [{ symbol: "F", meaning: "force" }], title: "F" })!;
      const was = structuredClone(ed.shapes);
      const s = await live(ed, port, [p({ do: "erase", what: "it", target: { id: one, part: "a" } }, { do: "erase", what: "it", target: { id: f, part: "v1" } }, { do: "erase", what: "it", target: { id: one, part: "zz" } })])("remove them.");
      expect(ed.shapes).toEqual(was);
      expect(s.state.activity?.did).toEqual([{ k: "whole_only" }, { k: "whole_only" }, { k: "whole_only" }]);
      expect(port.removePart({ id: "shape:gone", part: "a" })).toBe(false);
      const two = port.create(pipeline)!; // no arrow to it from outside
      expect(port.removePart({ id: two, part: "b" })).toBe(true);
      expect((ed.shapes.find((x) => x.id === two)!.meta.source as { nodes: unknown[] }).nodes).toHaveLength(1);
    });

    it("undo never brings back a drawing the plan only pushed, if the teacher erased it by hand afterwards", async () => {
      const ed = fakeEditor();
      let t = 1;
      const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
      const server = port.create({ kind: "note", style: "text", text: "Server" })!;
      const logs = port.create({ kind: "note", style: "text", text: "Logs" })!;
      const s = await live(ed, port, [p({ do: "draw", item: { kind: "note", style: "text", text: "Database" }, at: { relation: "below", of: { id: server } } })])("the database sits below the server.");
      ed.shapes.splice(ed.shapes.findIndex((x) => x.id === logs), 1); // the tldraw eraser
      expect(s.undo()).toBe(true);
      expect(ed.shapes.map((x) => x.id)).toEqual([server]);
    });

    it("the next drawing follows the last drawing, not the arrow drawn after it", () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const a = port.create({ kind: "note", style: "text", text: "Browser" })!;
      const b = port.create({ kind: "note", style: "text", text: "Server" }, { relation: "right_of", of: { id: a } })!;
      port.connect({ id: a }, { id: b }, "asks");
      const n = port.create({ kind: "note", style: "text", text: "Database" })!;
      expect(box(ed, n).x).toBe(box(ed, b).x);
      expect(box(ed, n).y).toBeGreaterThan(box(ed, b).y + box(ed, b).h);
    });

    it("the same arrow asked for twice is drawn once", async () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const a = port.create({ kind: "note", style: "text", text: "Browser" })!;
      const b = port.create({ kind: "note", style: "text", text: "Server" })!;
      const link = { do: "connect" as const, from: { id: a }, to: { id: b }, label: "asks" };
      const say = live(ed, port, [p(link), p(link)]);
      await say("the browser asks the server.");
      const s = await say("again, the browser asks the server.");
      expect(ed.shapes.filter((x) => x.meta.ends)).toHaveLength(1);
      expect(s.state.activity?.did).toEqual([{ k: "repeat" }]);
    });

    it("beside a drawing that sits inside another, or beside a diagram node: placed clear of the whole thing, level with what was named, nothing pushed", () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const c = port.create(circle)!;
      const sq = port.create(square, { relation: "inside", of: { id: c } })!;
      const cWas = box(ed, c), sqWas = box(ed, sq);
      const star = port.create({ kind: "shape", shape: "star", title: "star" }, { relation: "right_of", of: { id: sq } })!;
      expect([box(ed, c), box(ed, sq)]).toEqual([cWas, sqWas]);
      expect(overlaps(box(ed, star), cWas)).toBe(false);
      expect(centre(box(ed, star)).y).toBeCloseTo(centre(sqWas).y);
      const label = port.create({ kind: "note", style: "text", text: "Box" }, { relation: "below", of: { id: sq } })!;
      expect(overlaps(box(ed, label), cWas)).toBe(false);
      expect(box(ed, label).y).toBeGreaterThan(cWas.y + cWas.h);
      const d = port.create(pipeline)!;
      const dWas = box(ed, d);
      const db = port.create({ kind: "note", style: "text", text: "Database" }, { relation: "right_of", of: { id: d, part: "a" } })!;
      expect(box(ed, d)).toEqual(dWas);
      expect(overlaps(box(ed, db), dWas)).toBe(false);
      // Moved next to the square: clear of the circle too, and the circle stays put.
      expect(port.change({ id: label }, { at: { relation: "left_of", of: { id: sq } } })).toBe(true);
      expect(overlaps(box(ed, label), box(ed, c))).toBe(false);
      expect(box(ed, c)).toEqual(cWas);
    });

    it("undo after the teacher dragged a pushed drawing: the plan is taken back, the drawing stays where they put it", async () => {
      const ed = fakeEditor();
      let t = 1;
      const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
      const server = port.create({ kind: "note", style: "text", text: "Server" })!;
      const logs = port.create({ kind: "note", style: "text", text: "Logs" })!;
      const s = await live(ed, port, [p({ do: "draw", item: { kind: "note", style: "text", text: "Database" }, at: { relation: "below", of: { id: server } } })])("the database sits below the server.");
      ed.drag(logs, 400, 0);
      const dragged = box(ed, logs);
      expect(s.undo()).toBe(true);
      expect(ed.shapes.map((x) => x.id)).toEqual([server, logs]);
      expect(box(ed, logs)).toEqual(dragged);
    });

    it("undo reverts what the plan changed and keeps what the teacher changed since: recoloured and resized, then dragged", async () => {
      const ed = fakeEditor();
      let t = 1;
      const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
      const c = port.create(circle)!;
      const was = box(ed, c);
      const s = await live(ed, port, [p({ do: "change", target: { id: c }, color: "red" }, { do: "change", target: { id: c }, size: "bigger" })])("make it red and bigger.");
      ed.drag(c, 500, 20);
      const at = box(ed, c);
      expect(s.undo()).toBe(true);
      const now = ed.shapes.find((x) => x.id === c)!;
      expect(now.meta.tone).toBeUndefined();
      expect([box(ed, c).w, box(ed, c).h]).toEqual([was.w, was.h]); // size back
      expect([box(ed, c).x, box(ed, c).y]).toEqual([at.x, at.y]); // where the teacher put it
    });

    it("undo after the teacher stretched a recoloured drawing by hand: the colour goes back, their size stays", async () => {
      const ed = fakeEditor();
      let t = 1;
      const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
      const c = port.create(circle)!;
      const s = await live(ed, port, [p({ do: "change", target: { id: c }, color: "red" })])("make it red.");
      ed.drag(c, 0, 0, { resize: 2 });
      const stretched = box(ed, c);
      ed.drag(c, 0, 0); // a click that moves nothing changes nothing
      expect(s.undo()).toBe(true);
      expect(ed.shapes.find((x) => x.id === c)!.meta.tone).toBeUndefined();
      expect(box(ed, c)).toEqual(stretched);
    });

    it("a drawing placed onto the teacher's own ink pushes it aside like any drawing; undo puts it back", async () => {
      const ed = fakeEditor();
      let t = 1;
      const port = new TldrawBoardPort(ed as never, null, { now: () => t++ });
      const server = port.create({ kind: "note", style: "text", text: "Server" })!;
      const sb = box(ed, server);
      ed.shapes.push({ id: "shape:ink", type: "draw", x: sb.x, y: sb.y + sb.h + 60, props: { w: 200, h: 80 }, meta: {} });
      const ink = box(ed, "shape:ink");
      const s = await live(ed, port, [p({ do: "draw", item: { kind: "note", style: "text", text: "Database" }, at: { relation: "below", of: { id: server } } })])("the database sits below the server.");
      const db = ed.shapes.find((x) => x.meta.title === "Database")!.id;
      expect(overlaps(box(ed, db), box(ed, "shape:ink"))).toBe(false);
      expect(box(ed, "shape:ink").y).toBeGreaterThan(ink.y);
      s.undo();
      expect(box(ed, "shape:ink")).toEqual(ink);
      // A pointing ring is never pushed, and a locked shape stays where the teacher locked it.
      ed.shapes.push({ id: "shape:pinned", type: "geo", x: sb.x, y: sb.y + sb.h + 60, props: { w: 200, h: 80 }, meta: {}, isLocked: true } as never);
      port.create({ kind: "note", style: "text", text: "Cache" }, { relation: "below", of: { id: server } });
      expect(box(ed, "shape:pinned")).toEqual(ink);
    });

    it("an arrow follows a drawing the teacher drags by hand, and lets go when the board closes", () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const a = port.create({ kind: "note", style: "text", text: "Browser" })!;
      const b = port.create({ kind: "note", style: "text", text: "Server" })!;
      const arrow = port.connect({ id: a }, { id: b }, "asks")!;
      const was = box(ed, arrow);
      ed.drag(b, 600, 0);
      const now = box(ed, arrow);
      expect(now).not.toEqual(was);
      expect(now.x + now.w).toBeGreaterThan(box(ed, b).x); // reaches the server where it is now
      // Dragging the arrow itself, or something no arrow touches, changes nothing else.
      const before = structuredClone(ed.shapes);
      ed.drag(arrow, 5, 5);
      expect(ed.shapes.filter((x) => x.id !== arrow)).toEqual(before.filter((x) => x.id !== arrow));
      port.dispose();
      const after = box(ed, arrow);
      ed.drag(b, 300, 0);
      expect(box(ed, arrow)).toEqual(after);
    });

    it("dragging a circle by hand takes the square inside it along (once, even when both were dragged); stretching it does not shift the square", () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const c = port.create(circle)!;
      const sq = port.create(square, { relation: "inside", of: { id: c } })!;
      const other = port.create({ kind: "note", style: "text", text: "Note" })!;
      const arrow = port.connect({ id: sq }, { id: other })!;
      const s0 = box(ed, sq), a0 = box(ed, arrow);
      ed.drag(c, 300, 40);
      expect(box(ed, sq).x).toBeCloseTo(s0.x + 300);
      expect(box(ed, sq).y).toBeCloseTo(s0.y + 40);
      expect(box(ed, arrow)).not.toEqual(a0); // the arrow from the square followed it
      ed.drag(c, 10, 0, { also: [sq] }); // both selected: the square moves once, with the gesture
      expect(box(ed, sq).x).toBeCloseTo(s0.x + 310);
      const s1 = box(ed, sq);
      ed.drag(c, 0, 0, { resize: 1.5 });
      expect(box(ed, sq)).toEqual(s1);
      // The board's own changes are not hand gestures: nothing extra moves.
      port.change({ id: other }, { color: "red" });
      expect(box(ed, sq)).toEqual(s1);
    });

    it("a hand drag cancelled with Escape puts everything back once: the square is not moved a second time, whatever order tldraw rolls back in", () => {
      for (const cancel of ["anchor first", "rest first"] as const) {
        const ed = fakeEditor();
        const port = new TldrawBoardPort(ed as never, null);
        const c = port.create(circle)!;
        port.create(square, { relation: "inside", of: { id: c } });
        const other = port.create({ kind: "note", style: "text", text: "Note" })!;
        port.connect({ id: c }, { id: other });
        const start = structuredClone(ed.shapes);
        ed.drag(c, 300, 60, { cancel });
        expect(ed.shapes.map((x) => [x.id, x.x, x.y]), cancel).toEqual(start.map((x) => [x.id, x.x, x.y]));
        // The next drag starts from where things are now, with fresh offsets.
        ed.drag(c, 90, 0);
        expect(ed.shapes.filter((x) => x.id !== other && !x.meta.ends).map((x) => x.x)).toEqual(start.filter((x) => x.id !== other && !x.meta.ends).map((x) => x.x + 90));
        port.dispose();
        expect(ed.events).toHaveLength(0);
      }
    });

    it("a handwritten word (many touching strokes) is pushed as one piece: its letters keep their places relative to each other", () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const server = port.create({ kind: "note", style: "text", text: "Server" })!;
      const sb = box(ed, server);
      // Six strokes of one word, each touching the next, starting under the server and running past it.
      for (let i = 0; i < 6; i++) ed.shapes.push({ id: `shape:ink${i}`, type: "draw", x: sb.x - 40 + i * 34, y: sb.y + sb.h + 70 + (i % 2) * 6, props: { w: 40, h: 50 }, meta: {} });
      // A separate scribble far to the right stays where it is.
      ed.shapes.push({ id: "shape:far", type: "draw", x: sb.x + 2000, y: sb.y + sb.h + 70, props: { w: 40, h: 50 }, meta: {} });
      const rel = () => Array.from({ length: 6 }, (_, i) => box(ed, `shape:ink${i}`)).map((b, _, all) => [b.x - all[0]!.x, b.y - all[0]!.y]);
      const word = rel(), far = box(ed, "shape:far");
      const db = port.create({ kind: "note", style: "text", text: "Database server" }, { relation: "below", of: { id: server } })!;
      expect(rel()).toEqual(word);
      for (let i = 0; i < 6; i++) expect(overlaps(box(ed, db), box(ed, `shape:ink${i}`)), `stroke ${i}`).toBe(false);
      expect(box(ed, "shape:far")).toEqual(far);
    });

    it("a square dragged by hand right out of its circle is a drawing of its own again; one nudged inside it stays inside", () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const c = port.create(circle)!;
      const sq = port.create(square, { relation: "inside", of: { id: c } })!;
      ed.drag(sq, 10, 0);
      expect(ed.shapes.find((x) => x.id === sq)!.meta.joined).toBe(c);
      ed.drag(sq, 1500, 0);
      expect(ed.shapes.find((x) => x.id === sq)!.meta.joined).toBeNull();
      expect(port.items().map((i) => i.title)).toEqual(["circle", "square"]);
      const was = box(ed, sq);
      ed.drag(c, 0, 400);
      expect(box(ed, sq)).toEqual(was); // no longer carried by the circle
    });

    it("hand ink inside a group, and the teacher's own tldraw arrows, are never pushed", () => {
      const ed = fakeEditor();
      const port = new TldrawBoardPort(ed as never, null);
      const server = port.create({ kind: "note", style: "text", text: "Server" })!;
      const sb = box(ed, server);
      const under = { x: sb.x, y: sb.y + sb.h + 60, props: { w: 200, h: 80 }, meta: {} };
      ed.shapes.push({ id: "shape:child", type: "draw", parentId: "shape:group", ...under } as never, { id: "shape:arrow", type: "arrow", ...under } as never, { id: "shape:top", type: "draw", parentId: "page:page", ...under } as never);
      port.create({ kind: "note", style: "text", text: "Database" }, { relation: "below", of: { id: server } });
      expect([box(ed, "shape:child").y, box(ed, "shape:arrow").y]).toEqual([under.y, under.y]);
      expect(box(ed, "shape:top").y).toBeGreaterThan(under.y);
    });

    it("a pointing ring or flow dot left on the board by a reload is swept away when the board opens", () => {
      const ed = fakeEditor([
        { id: "ring", type: "chalk-freeform", x: 0, y: 0, props: { w: 10, h: 10 }, meta: { origin: "highlight" } },
        { id: "dot", type: "chalk-freeform", x: 0, y: 0, props: { w: 10, h: 10 }, meta: { origin: "motion" } },
        { id: "keep", type: "chalk-freeform", x: 0, y: 0, props: { w: 10, h: 10 }, meta: { origin: "ai", ai_kind: "shape", title: "keep" } },
      ]);
      new TldrawBoardPort(ed as never, null);
      expect(ed.shapes.map((x) => x.id)).toEqual(["keep"]);
    });
  });
});
