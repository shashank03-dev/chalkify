import { describe, expect, it } from "vitest";
import { clampFps, clampFrames, frameAt, framesForStep, stopMotionCacheSize } from "@/canvas/animation/stopMotion";

describe("stop-motion frames", () => {
  it("clamps to 8–24 frames and 6–12 fps", () => {
    expect(clampFrames(2)).toBe(8);
    expect(clampFrames(100)).toBe(24);
    expect(clampFrames(undefined)).toBe(12);
    expect(clampFps(1)).toBe(6);
    expect(clampFps(60)).toBe(12);
    expect(clampFps(NaN)).toBe(8);
  });
  it("frames reveal progressively with jitter, last frame clean, cached", () => {
    const f = framesForStep("d1:s2", 10);
    expect(f).toHaveLength(10);
    expect(f[9]).toMatchObject({ reveal: 1, jitter: { dx: 0, dy: 0, rot: 0 } });
    expect(f.slice(0, 9).some((x) => x.jitter.dx !== 0)).toBe(true);
    for (const x of f) expect(Math.abs(x.jitter.dx)).toBeLessThanOrEqual(1.5);
    const n = stopMotionCacheSize();
    expect(framesForStep("d1:s2", 10)).toBe(f);
    expect(stopMotionCacheSize()).toBe(n);
  });
  it("frameAt holds on the last frame and never loops", () => {
    expect(frameAt(0, 8, 12)).toBe(0);
    expect(frameAt(500, 8, 12)).toBe(4);
    expect(frameAt(60_000, 8, 12)).toBe(11);
    expect(frameAt(100, 8, 0)).toBe(0);
  });
});
