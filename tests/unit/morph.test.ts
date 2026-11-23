import type { Viewport } from "@contracts/types";
import { describe, expect, it } from "vitest";
import { dimOpacities, easeInOutCubic, frameRect, MORPH_MAX_MS, MORPH_MIN_MS, planMorph, runMorph, type FrameScheduler } from "@/canvas/camera/morph";

const screen = { width: 1600, height: 900 };
const from: Viewport = { x: 0, y: 0, zoom: 1, target_shape_id: null };
const centre = (v: Viewport) => ({ x: v.x + screen.width / (2 * v.zoom), y: v.y + screen.height / (2 * v.zoom) });

describe("morphing viewport", () => {
  const to = { x: 3000, y: 1200, zoom: 2, target_shape_id: "s1" };
  const plan = planMorph(from, to, screen);
  if (plan.kind !== "morph") throw new Error("expected morph");

  it("lasts 400–700 ms and hits both endpoints exactly", () => {
    expect(plan.durationMs).toBeGreaterThanOrEqual(MORPH_MIN_MS);
    expect(plan.durationMs).toBeLessThanOrEqual(MORPH_MAX_MS);
    expect(plan.sample(0)).toEqual(from);
    expect(plan.sample(plan.durationMs)).toEqual(to);
    expect(plan.sample(-5)).toEqual(from);
    expect(plan.sample(99999)).toEqual(to);
  });

  it("is not a hard cut: intermediate frames are strictly between", () => {
    const mid = plan.sample(plan.durationMs / 2);
    expect(mid.zoom).toBeGreaterThan(1);
    expect(mid.zoom).toBeLessThan(2);
    expect(centre(mid).x).toBeGreaterThan(centre(from).x);
  });

  it("zoom is monotonic: never zoom-out-then-in", () => {
    let prev = 0;
    for (let ms = 0; ms <= plan.durationMs; ms += 10) {
      const z = plan.sample(ms).zoom;
      expect(z).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = z;
    }
    const out = planMorph({ x: 0, y: 0, zoom: 2, target_shape_id: null }, { x: 4000, y: 0, zoom: 1.5, target_shape_id: null }, screen);
    if (out.kind !== "morph") throw new Error();
    for (let ms = 0; ms <= out.durationMs; ms += 10) {
      const z = out.sample(ms).zoom;
      expect(z).toBeGreaterThanOrEqual(1.5 - 1e-9);
      expect(z).toBeLessThanOrEqual(2 + 1e-9);
    }
  });

  it("is not a linear pan: speed is eased (slow at ends, fast in the middle)", () => {
    const step = plan.durationMs / 20;
    const d = (a: number, b: number) => Math.hypot(centre(plan.sample(b)).x - centre(plan.sample(a)).x, centre(plan.sample(b)).y - centre(plan.sample(a)).y);
    const start = d(0, step), middle = d(plan.durationMs / 2 - step / 2, plan.durationMs / 2 + step / 2), end = d(plan.durationMs - step, plan.durationMs);
    expect(middle).toBeGreaterThan(start * 3);
    expect(middle).toBeGreaterThan(end * 3);
  });

  it("position and zoom move along one shared eased path", () => {
    const ms = plan.durationMs * 0.3;
    const v = plan.sample(ms);
    const e = easeInOutCubic(0.3);
    expect(Math.log(v.zoom) / Math.log(2)).toBeCloseTo(e, 6);
    expect((centre(v).x - centre(from).x) / (centre(to).x - centre(from).x)).toBeCloseTo(e, 6);
  });

  it("from == to is a no-op morph at the minimum duration", () => {
    const p = planMorph(from, from, screen);
    expect(p.durationMs).toBe(MORPH_MIN_MS);
    if (p.kind === "morph") expect(p.sample(200)).toMatchObject({ x: 0, y: 0, zoom: 1 });
  });

  it("reduced motion uses a fast cross-fade, swapping at the midpoint", () => {
    const p = planMorph(from, to, screen, { reducedMotion: true });
    expect(p.kind).toBe("crossfade");
    if (p.kind !== "crossfade") return;
    expect(p.durationMs).toBeLessThan(MORPH_MIN_MS);
    expect(p.opacityAt(0)).toBe(1);
    expect(p.opacityAt(p.durationMs / 2)).toBe(0);
    expect(p.opacityAt(p.durationMs)).toBe(1);
  });
});

function fakeScheduler(stepMs: number): FrameScheduler & { flush: () => void } {
  let t = 0;
  const q: (() => void)[] = [];
  return {
    now: () => t,
    request: (cb) => { q.push(cb); return q.length; },
    cancel: () => { q.length = 0; },
    flush: () => { while (q.length) { t += stepMs; q.shift()!(); } },
  };
}

describe("runMorph", () => {
  it("applies frames and finishes on the target", () => {
    const s = fakeScheduler(16);
    const seen: number[] = [];
    let done = false;
    const plan = planMorph(from, { x: 500, y: 0, zoom: 1, target_shape_id: null }, screen);
    runMorph(plan, (v) => seen.push(v.x), { scheduler: s, onDone: () => (done = true) });
    s.flush();
    expect(done).toBe(true);
    expect(seen.length).toBeGreaterThan(20);
    expect(seen[seen.length - 1]).toBe(500);
  });
  it("cross-fade applies the target once and restores opacity", () => {
    const s = fakeScheduler(16);
    const applied: number[] = [];
    const ops: number[] = [];
    runMorph(planMorph(from, { x: 9, y: 9, zoom: 1, target_shape_id: null }, screen, { reducedMotion: true }), (v) => applied.push(v.x), { scheduler: s, setOpacity: (o) => ops.push(o) });
    s.flush();
    expect(applied).toEqual([9]);
    expect(ops[ops.length - 1]).toBe(1);
  });
  it("can be cancelled", () => {
    const s = fakeScheduler(16);
    const seen: unknown[] = [];
    const cancel = runMorph(planMorph(from, { x: 500, y: 0, zoom: 1, target_shape_id: null }, screen), (v) => seen.push(v), { scheduler: s });
    cancel();
    s.flush();
    expect(seen).toHaveLength(1);
  });
});

describe("framing and dimming", () => {
  it("frames a rect centred with padding", () => {
    const v = frameRect({ x: 100, y: 100, w: 400, h: 200 }, screen, { padding: 0, maxZoom: 10 });
    expect(v.zoom).toBeCloseTo(4);
    expect(centre(v).x).toBeCloseTo(300);
    expect(centre(v).y).toBeCloseTo(200);
  });
  it("dims everything except the focus", () => {
    expect(dimOpacities(["a", "b"], "a")).toEqual({ a: 1, b: 0.6 });
    expect(dimOpacities(["a"], null)).toEqual({ a: 1 });
  });
});
