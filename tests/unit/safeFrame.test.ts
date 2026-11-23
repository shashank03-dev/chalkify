import { describe, expect, it } from "vitest";
import { clampFontPx, clampRectToFrame, DEFAULT_PROJECTOR, minFontInSvg, minScaleFor, rectInside, safeFrameFor, scaleForMinFont } from "@/canvas/safeFrame";

describe("safe frame (edge case 13: projector differences)", () => {
  it("insets the visible area by the profile percentage, in canvas units", () => {
    const f = safeFrameFor(DEFAULT_PROJECTOR, { x: 0, y: 0, zoom: 1 });
    expect(f).toMatchObject({ x: 96, y: 54, w: 1728, h: 972, minFontPx: 28 });
  });
  it("scales with zoom so the projector minimum font holds", () => {
    const f = safeFrameFor({ width: 1024, height: 768, aspect: "4:3", safeInsetPct: 10, minFontPx: 32 }, { x: 100, y: 50, zoom: 2 });
    expect(f.w).toBeCloseTo(512 * 0.8);
    expect(f.h).toBeCloseTo(384 * 0.8);
    expect(f.x).toBeCloseTo(100 + 51.2);
    expect(f.minFontPx).toBe(16);
  });
  it("treats zero/negative zoom and silly insets safely", () => {
    const f = safeFrameFor({ ...DEFAULT_PROJECTOR, safeInsetPct: 90 }, { x: 0, y: 0, zoom: 0 });
    expect(f.w).toBeGreaterThan(0);
    expect(Number.isFinite(f.minFontPx)).toBe(true);
  });
  it("clamps rects inside the frame, shrinking oversize ones", () => {
    const frame = { x: 0, y: 0, w: 100, h: 100 };
    expect(clampRectToFrame({ x: 90, y: -20, w: 30, h: 30 }, frame)).toMatchObject({ x: 70, y: 0, w: 30, scale: 1 });
    const big = clampRectToFrame({ x: -50, y: 10, w: 400, h: 50 }, frame);
    expect(big.scale).toBeCloseTo(0.25);
    expect(rectInside(big, frame)).toBe(true);
  });
  it("never lets font drop below the back-row minimum", () => {
    const f = safeFrameFor(DEFAULT_PROJECTOR, { x: 0, y: 0, zoom: 1 });
    expect(clampFontPx(12, f)).toBe(28);
    expect(clampFontPx(40, f)).toBe(40);
    expect(minScaleFor(56, f)).toBe(0.5);
    expect(minScaleFor(10, f)).toBe(1);
  });
});

describe("component minimum font", () => {
  it("finds the smallest label and the scale that lifts it to the minimum", () => {
    const f = safeFrameFor(DEFAULT_PROJECTOR, { x: 0, y: 0, zoom: 1 });
    expect(minFontInSvg('<text font-size="22">a</text><text font-size="14">b</text>')).toBe(14);
    expect(minFontInSvg("<svg/>")).toBeNull();
    expect(scaleForMinFont(14, f)).toBe(2);
    expect(scaleForMinFont(40, f)).toBe(1);
  });
});
