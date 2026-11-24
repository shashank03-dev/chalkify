import { describe, expect, it } from "vitest";
import { boilMarkup, MOTION, toFrames, variantSeed } from "@/canvas/animation/motion";

describe("motion contract", () => {
  it("rounds durations up to whole 10 fps frames", () => {
    expect(MOTION.frameMs * MOTION.fps).toBe(1000);
    expect(toFrames(0)).toBe(1);
    expect(toFrames(100)).toBe(1);
    expect(toFrames(101)).toBe(2);
    expect(toFrames(Number.NaN)).toBe(1);
  });
  it("gives each boil variant its own seed, variant 0 keeps the base", () => {
    expect(variantSeed("s", 0)).toBe("s");
    expect(new Set([0, 1, 2].map((i) => variantSeed("s", i))).size).toBe(3);
  });
  it("wraps variants in the boil group, in order", () => {
    expect(boilMarkup(["<a/>", "<b/>"])).toBe('<g data-boil="2"><g data-boil-variant="0"><a/></g><g data-boil-variant="1"><b/></g></g>');
  });
});
