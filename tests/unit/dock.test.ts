import { describe, expect, it } from "vitest";
import { LEVEL, LevelMeter, rms } from "@/ai/audio/level";
import { buttonX, DOCK, dotAt, leftX, parseColor, PARTICLES, STREAM, tripOf } from "@/components/board/ParticleWave";

const tone = (amp: number, n = 320) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin(i / 3));

describe("rms", () => {
  it("is 0 for silence and an empty frame, and amp/sqrt(2) for a sine", () => {
    expect(rms([])).toBe(0);
    expect(rms(new Float32Array(320))).toBe(0);
    expect(rms(tone(0.5, 3200))).toBeCloseTo(0.5 / Math.SQRT2, 2);
  });
});

describe("LevelMeter", () => {
  it("starts silent with a full-length history", () => {
    const m = new LevelMeter();
    expect(m.level).toBe(0);
    expect(m.history).toHaveLength(LEVEL.columns);
    expect([...m.history].every((v) => v === 0)).toBe(true);
  });

  it("speech fills the newest column quickly; silence falls back slower than it rose", () => {
    const m = new LevelMeter();
    m.push(tone(0.3));
    const rose = m.level;
    expect(rose).toBeGreaterThan(0.5);
    expect(m.history[LEVEL.columns - 1]).toBeCloseTo(rose, 6);
    m.push(new Float32Array(320));
    expect(m.level).toBeLessThan(rose);
    expect(rose - m.level).toBeLessThan(rose * 0.5); // release is slower than attack
    expect(m.history[LEVEL.columns - 2]).toBeCloseTo(rose, 6); // the history scrolls left
  });

  it("follows the room: a quiet mic and a loud one both reach the top, and levels stay within 0..1", () => {
    for (const amp of [0.03, 0.9]) {
      const m = new LevelMeter();
      for (let i = 0; i < 20; i++) m.push(tone(amp));
      expect(m.level).toBeGreaterThan(0.95);
      expect(m.level).toBeLessThanOrEqual(1);
    }
  });

  it("room hiss under the floor stays low", () => {
    const m = new LevelMeter();
    for (let i = 0; i < 50; i++) m.push(tone(0.002));
    expect(m.level).toBeLessThan(0.15);
  });

  it("reset goes back to silence", () => {
    const m = new LevelMeter();
    for (let i = 0; i < 5; i++) m.push(tone(0.4));
    m.reset();
    expect(m.level).toBe(0);
    expect([...m.history].every((v) => v === 0)).toBe(true);
    m.push(tone(0.01)); // the gain reference is back at its floor too
    expect(m.level).toBeLessThan(0.6);
  });
});

describe("parseColor", () => {
  it("reads long and short hex and rgb(a), and falls back to indigo", () => {
    expect(parseColor("#3b3fd8")).toEqual([0x3b / 255, 0x3f / 255, 0xd8 / 255]);
    expect(parseColor("#fff")).toEqual([1, 1, 1]); // built CSS shortens colours
    expect(parseColor("#0a3")).toEqual([0, 0xaa / 255, 0x33 / 255]);
    expect(parseColor(" rgb(59, 63, 216) ")).toEqual([59 / 255, 63 / 255, 216 / 255]);
    expect(parseColor("rgba(10 20 30 / 0.5)")).toEqual([10 / 255, 20 / 255, 30 / 255]);
    expect(parseColor("oklch(0.5 0.2 270)")).toEqual([0.23, 0.25, 0.85]);
  });
});

describe("the particle stream", () => {
  const silent = new Float32Array(LEVEL.columns);
  const loud = new Float32Array(LEVEL.columns).fill(1);
  const btn = buttonX(1), xl = leftX(1, 1), cy = DOCK.h / 2;
  const all = (levels: Float32Array, o: { ts?: number; think?: number; age?: number; pull?: number } = {}) =>
    Array.from({ length: PARTICLES }, (_, i) => dotAt(i, levels, o.ts ?? 3, o.think ?? 0, o.age ?? 99, o.pull ?? 0, btn, xl));
  const shown = (levels: Float32Array, o = {}) => all(levels, o).filter((d) => d.alpha > 0.05);
  const width = (levels: Float32Array) => Math.max(...shown(levels).map((d) => Math.abs(d.y - cy)));

  it("is deterministic, and every visible dot is inside the open pill, left of the button", () => {
    expect(dotAt(42, loud, 1.5, 0.3, 5, 0.2, btn, xl)).toEqual(dotAt(42, loud, 1.5, 0.3, 5, 0.2, btn, xl));
    for (const d of shown(loud)) {
      expect(d.x).toBeGreaterThan(xl);
      expect(d.x).toBeLessThan(btn - STREAM.gap + 0.5);
      expect(Math.abs(d.y - cy)).toBeLessThan(DOCK.r);
    }
  });

  it("dots leave evenly spaced in time (no clumps) and move away from the button as time passes", () => {
    const trips = Array.from({ length: PARTICLES }, (_, i) => tripOf(i, 0)).sort((a, b) => a - b);
    const gaps = trips.slice(1).map((v, i) => v - trips[i]!);
    expect(Math.max(...gaps)).toBeLessThan(3 / PARTICLES);
    const a = dotAt(7, silent, 0.2, 0, 99, 0, btn, xl).x, b = dotAt(7, silent, 0.3, 0, 99, 0, btn, xl).x;
    expect(b).toBeLessThan(a);
  });

  it("a loud voice spreads the stream far wider than a quiet room, which still shows an airy band", () => {
    expect(width(silent)).toBeGreaterThan(2);
    expect(width(loud)).toBeGreaterThan(width(silent) * 2);
    expect(shown(silent).length).toBeGreaterThan(PARTICLES * 0.4);
    expect(shown(silent).length).toBeLessThan(PARTICLES); // the far end fades out
  });

  it("thinking turns the stream into a travelling wave", () => {
    const ys = (ts: number) => all(silent, { ts, think: 1 }).map((d) => Math.round(d.y));
    expect(ys(3)).not.toEqual(ys(3.2));
  });

  it("just after the stream starts, only the dots that have had time to leave are showing", () => {
    for (let i = 0; i < PARTICLES; i++) {
      const d = dotAt(i, loud, 3, 0, 0.3, 0, btn, xl);
      if (tripOf(i, 3) * STREAM.travel > 0.31) expect(d.alpha).toBe(0);
    }
    expect(shown(loud, { age: 0.3 }).length).toBeLessThan(shown(loud).length / 3);
  });

  it("pulled in: dots head back to the button, nearest first, and all vanish at the end", () => {
    const near = Array.from({ length: PARTICLES }, (_, i) => i).sort((a, b) => tripOf(a, 3) - tripOf(b, 3))[PARTICLES >> 2]!;
    const far = Array.from({ length: PARTICLES }, (_, i) => i).sort((a, b) => tripOf(a, 3) - tripOf(b, 3))[(PARTICLES * 3) >> 2]!;
    const moved = (i: number, pull: number) => dotAt(i, loud, 3, 0, 99, pull, btn, xl).x - dotAt(i, loud, 3, 0, 99, 0, btn, xl).x;
    expect(moved(near, 0.5) / (btn - STREAM.gap - dotAt(near, loud, 3, 0, 99, 0, btn, xl).x)).toBeGreaterThan(moved(far, 0.5) / (btn - STREAM.gap - dotAt(far, loud, 3, 0, 99, 0, btn, xl).x));
    expect(shown(loud, { pull: 1 }).length).toBe(0);
  });
});

describe("dock geometry", () => {
  it("closed: the button sits in the middle and the pill is just its circle; open: the pill spans the canvas", () => {
    expect(buttonX(0)).toBe(DOCK.w / 2);
    expect(leftX(0, 0)).toBe(DOCK.w / 2);
    expect(buttonX(1)).toBe(DOCK.w - DOCK.inset - DOCK.r);
    expect(leftX(1, 1)).toBe(DOCK.inset + DOCK.r);
    expect(leftX(1, 0)).toBe(buttonX(1)); // the pill grows out of the button, wherever it is
  });
});
