import { describe, expect, it } from "vitest";
import { MORPH, mixHex, morphEase, morphFrames, pairStrokes, resample, scribbleFrames, tooDifferent } from "@/canvas/animation/morph";
import { handStrokes, type HandStroke } from "@/canvas/handwriting/handwriting";

const line = (...pts: number[]): HandStroke => ({ pts, len: 0 });
const write = (s: string) => handStrokes(s, { fontPx: 80, seed: "opening" }).strokes;

describe("text morph planner", () => {
  it("resamples a stroke to evenly spaced points; a dot or a one-point stroke is copies of it", () => {
    const r = resample(line(0, 0, 10, 0, 10, 10), 5);
    expect(r).toEqual([[0, 0], [5, 0], [10, 0], [10, 5], [10, 10]]);
    expect(resample(line(3, 4), 3)).toEqual([[3, 4], [3, 4], [3, 4]]);
    expect(resample(line(3, 4, 3, 4), 2)).toEqual([[3, 4], [3, 4]]);
    expect(resample(line(), 2)).toEqual([[0, 0], [0, 0]]);
    expect(resample(line(0, 0, 0, 0, 6, 0), 3)).toEqual([[0, 0], [3, 0], [6, 0]]); // a repeated point is skipped over
    expect(resample(write("A")[0]!)).toHaveLength(MORPH.points);
  });

  it("pairs strokes in writing order; a left-over stroke shrinks into or grows out of the nearest point of the other text", () => {
    const from = [line(0, 0, 10, 0), line(100, 0, 110, 0)], to = [line(0, 50, 10, 50)];
    const [first, extra] = pairStrokes(from, to);
    expect(first![0][0]).toEqual([0, 0]);
    expect(first![1][0]).toEqual([0, 50]);
    expect(new Set(extra![1].map((p) => p.join()))).toEqual(new Set(["10,50"])); // shrinks to the nearest point of "to"
    const grown = pairStrokes(to, from)[1]!;
    expect(new Set(grown[0].map((p) => p.join()))).toEqual(new Set(["10,50"])); // grows out of it
  });

  it("frames start fast and settle, end exactly on the new text, and are the same every time", () => {
    const from = write("slide decks"), to = write("Chalkify");
    const f = morphFrames(from, to);
    expect(f).toHaveLength(MORPH.frames);
    const target = pairStrokes(from, to).map(([, b]) => b.flat());
    expect(f.at(-1)!.map((s) => s.pts)).toEqual(target);
    expect(morphFrames(from, to)).toEqual(f);
    expect(morphEase(0)).toBe(0);
    expect(morphEase(1)).toBe(1);
    expect(morphEase(0.25)).toBeGreaterThan(0.5); // most of the move happens in the first quarter
    for (const frame of f) for (const s of frame) {
      expect(s.pts).toHaveLength(MORPH.points * 2);
      expect(s.pts.some(Number.isNaN)).toBe(false);
      expect(s.len).toBeGreaterThanOrEqual(0);
    }
  });

  it("too different to morph when one side is empty or the stroke counts are far apart", () => {
    expect(tooDifferent([], write("A"))).toBe(true);
    expect(tooDifferent(write("A"), [])).toBe(true);
    expect(tooDifferent(write("Chalkify"), write("Say it. See it."))).toBe(false);
    expect(tooDifferent([line(0, 0, 1, 1)], write("Up next: How it listens"))).toBe(true);
  });

  it("the scribble-out zigzags across the text and grows over its frames; nothing to scribble on an empty text", () => {
    const s = scribbleFrames(write("slide decks"))!;
    expect(s).toHaveLength(MORPH.scribbleFrames);
    const n = s.map((f) => f[0]!.pts.length);
    expect(n[0]!).toBeLessThan(n.at(-1)!);
    expect(scribbleFrames(write("slide decks"))).toEqual(s);
    expect(scribbleFrames([])).toBeNull();
    expect(scribbleFrames([line(0, 0, 0, 1)])![2]![0]!.pts.length).toBeGreaterThanOrEqual(8); // at least 3 zigs, even on a tiny text
  });

  it("mixes two colours", () => {
    expect(mixHex("#8A8B94", "#3B3FD8", 0)).toBe("#8A8B94");
    expect(mixHex("#8A8B94", "#3B3FD8", 1)).toBe("#3B3FD8");
    expect(mixHex("#000000", "#FFFFFF", 0.5)).toBe("#808080");
  });
});
