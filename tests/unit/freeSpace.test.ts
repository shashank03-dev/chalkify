import { describe, expect, it } from "vitest";
import { findFreeSpace, largestFit, maximalEmptyRects, rectsOverlap } from "@/layout/freeSpace";
import { BoardIndex } from "@/layout/rtree";

const frame = { x: 0, y: 0, w: 1000, h: 600 };

describe("maximal empty rectangles", () => {
  it("empty frame is one MER", () => {
    expect(maximalEmptyRects(frame, [])).toEqual([frame]);
  });
  it("one centred obstacle gives four maximal rects", () => {
    const m = maximalEmptyRects(frame, [{ x: 400, y: 200, w: 200, h: 200 }]);
    expect(m).toHaveLength(4);
    for (const r of m) expect(rectsOverlap(r, { x: 400, y: 200, w: 200, h: 200 })).toBe(false);
  });
  it("ignores obstacles outside the frame", () => {
    expect(maximalEmptyRects(frame, [{ x: 2000, y: 0, w: 10, h: 10 }])).toEqual([frame]);
  });
});

describe("findFreeSpace", () => {
  it("places centred on the near point when free", () => {
    expect(findFreeSpace([], { x: 500, y: 300 }, { w: 100, h: 50 }, frame)).toEqual({ x: 450, y: 275, w: 100, h: 50 });
  });
  it("never overlaps existing boxes (overlapping layout) and keeps the gap", () => {
    const boxes = [{ x: 300, y: 200, w: 400, h: 200 }, { x: 0, y: 0, w: 200, h: 150 }];
    const r = findFreeSpace(boxes, { x: 500, y: 300 }, { w: 120, h: 80 }, frame, 16)!;
    expect(r).not.toBeNull();
    for (const b of boxes) expect(rectsOverlap(r, { x: b.x - 16, y: b.y - 16, w: b.w + 32, h: b.h + 32 })).toBe(false);
    expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1000 && r.y + r.h <= 600).toBe(true);
  });
  it("picks the nearest of several free spots", () => {
    const boxes = [{ x: 0, y: 0, w: 1000, h: 250 }, { x: 0, y: 350, w: 1000, h: 250 }];
    // Only a 100px strip remains in the middle.
    const r = findFreeSpace(boxes, { x: 900, y: 300 }, { w: 100, h: 60 }, frame, 0)!;
    expect(r.y).toBeGreaterThanOrEqual(250);
    expect(r.x + r.w).toBe(950);
  });
  it("stays inside the safe frame even when the stroke is outside it", () => {
    const r = findFreeSpace([], { x: -500, y: 9000 }, { w: 100, h: 100 }, frame)!;
    expect(r).toEqual({ x: 0, y: 500, w: 100, h: 100 });
  });
  it("returns null when nothing fits, or for empty/invalid sizes", () => {
    expect(findFreeSpace([{ x: 0, y: 0, w: 1000, h: 600 }], { x: 0, y: 0 }, { w: 10, h: 10 }, frame)).toBeNull();
    expect(findFreeSpace([], { x: 0, y: 0 }, { w: 0, h: 10 }, frame)).toBeNull();
    expect(findFreeSpace([], { x: 0, y: 0 }, { w: 2000, h: 10 }, frame)).toBeNull();
    expect(findFreeSpace([], { x: 0, y: 0 }, { w: 10, h: 10 }, { x: 0, y: 0, w: 0, h: 0 })).toBeNull();
  });
  it("handles a large board quickly", () => {
    const boxes = Array.from({ length: 150 }, (_, i) => ({ x: (i % 15) * 66, y: Math.floor(i / 15) * 60, w: 30, h: 20 }));
    const t = performance.now();
    const r = findFreeSpace(boxes, { x: 500, y: 300 }, { w: 30, h: 30 }, frame, 2);
    expect(performance.now() - t).toBeLessThan(1500);
    expect(r).not.toBeNull();
    for (const b of boxes) expect(rectsOverlap(r!, b)).toBe(false);
  });
  it("largestFit reports the biggest scale that fits", () => {
    const fit = largestFit([{ x: 0, y: 0, w: 1000, h: 400 }], { x: 500, y: 500 }, { w: 400, h: 400 }, frame, 0)!;
    expect(fit.scale).toBeCloseTo(0.5);
    expect(largestFit([frame], { x: 0, y: 0 }, { w: 1, h: 1 }, frame, 0)).toBeNull();
  });
});

describe("BoardIndex (rbush)", () => {
  it("upserts, searches, removes", () => {
    const idx = new BoardIndex();
    idx.upsert("a", { x: 0, y: 0, w: 10, h: 10 });
    idx.upsert("a", { x: 100, y: 100, w: 10, h: 10 });
    idx.upsert("b", { x: 20, y: 0, w: 10, h: 10 });
    expect(idx.size).toBe(2);
    expect(idx.collides({ x: 0, y: 0, w: 15, h: 15 })).toBe(false);
    expect(idx.collides({ x: 10, y: 0, w: 10, h: 10 })).toBe(false); // touching only
    expect(idx.search({ x: 95, y: 95, w: 10, h: 10 })).toHaveLength(1);
    idx.remove("a");
    idx.remove("missing");
    expect(idx.all()).toHaveLength(1);
  });
});
