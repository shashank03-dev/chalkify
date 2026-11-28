// frameAt: every animation sampled at several times (playback skill: "a test that samples it at several times").
import { describe, expect, it } from "vitest";
import { boilAt, cameraAt, flowDotAt, morphAt, moveAt, revealAt, revealDone, wiggleAt } from "@/canvas/animation/frameAt";
import { planReveal } from "@/canvas/animation/drawIn";
import { FLOW, MOVES } from "@/canvas/animation/meaning";
import { MOTION } from "@/canvas/animation/motion";

describe("revealAt (draw-in)", () => {
  const plan = planReveal([{ kind: "stroke", steps: 2 }, { kind: "fill", steps: 1 }, { kind: "stroke", steps: 3 }, { kind: "fade", steps: 1 }]);
  it("nothing before it appeared; strokes in whole steps one after another; a fill under the next stroke; all of it at the end", () => {
    expect(revealAt(plan.slots, -1)).toEqual([0, 0, 0, 0]);
    expect(revealAt(plan.slots, 0)).toEqual([0.5, 0, 0, 0]);
    expect(revealAt(plan.slots, 150)).toEqual([1, 0, 0, 0]);
    expect(revealAt(plan.slots, 250)).toEqual([1, 0, 1 / 3, 0]);
    expect(revealAt(plan.slots, 450)).toEqual([1, 0, 1, 0]); // the fill waits for the stroke after it
    expect(revealAt(plan.slots, 550)).toEqual([1, 0.5, 1, 0.5]);
    expect(revealAt(plan.slots, plan.frames * MOTION.frameMs)).toEqual([1, 1, 1, 1]);
    expect(revealDone(plan.frames, plan.frames * MOTION.frameMs - 1)).toBe(false);
    expect(revealDone(plan.frames, plan.frames * MOTION.frameMs)).toBe(true);
  });
  it("is the same every time for the same time", () => {
    expect(revealAt(plan.slots, 333)).toEqual(revealAt(plan.slots, 333));
  });
});

describe("boilAt", () => {
  it("one variant per 100 ms frame, in turn, on one clock; variant 0 while drawing on or with one variant", () => {
    expect([0, 99, 100, 250, 300, 1050].map((t) => boilAt(t))).toEqual([0, 0, 1, 2, 0, 1]);
    expect(boilAt(-100)).toBe(2);
    expect(boilAt(150, 3, true)).toBe(0);
    expect(boilAt(150, 1)).toBe(0);
    expect(boilAt(150, 2)).toBe(1);
  });
});

describe("moveAt and wiggleAt", () => {
  it("pulse: held frames of the scale keyframes, twice, then nothing", () => {
    expect(moveAt("pulse", -1)).toBeNull();
    expect(moveAt("pulse", 0)).toBe("scale(1)");
    expect(moveAt("pulse", 300)).toBe("scale(1.12)");
    expect(moveAt("pulse", 150)).toBe("scale(1.04)");
    expect(moveAt("pulse", 600)).toBe("scale(1)"); // second time round
    expect(moveAt("pulse", MOVES.pulse.frames * MOVES.pulse.iterations * MOTION.frameMs)).toBeNull();
  });
  it("shake, spin and grow", () => {
    // steps(6, jump-end) over 6 keyframes: frame k is progress k/6, between keyframes (as Web Animations does it).
    expect(moveAt("shake", 100)).toBe("translateX(-5.83333px)");
    expect(moveAt("shake", 250)).toBe("translateX(2.33333px)");
    expect(moveAt("spin", 600)).toBe("rotate(180deg)");
    expect(moveAt("grow", 0)).toBe("scale(0.7)");
    expect(moveAt("grow", 599)).toBe("scale(0.95)");
    expect(moveAt("grow", 600)).toBeNull();
  });
  it("a wiggle: five frames of rotation", () => {
    expect([0, 100, 200, 300, 400].map(wiggleAt)).toEqual(["rotate(0deg)", "rotate(-4.8deg)", "rotate(0.6deg)", "rotate(1.8deg)", "rotate(-2.4deg)"]);
    expect(wiggleAt(-1)).toBeNull();
    expect(wiggleAt(500)).toBeNull();
  });
});

describe("flowDotAt", () => {
  const edges = [{ from: "a", to: "b", points: [{ x: 0, y: 0 }, { x: 60, y: 0 }] }, { from: "b", to: "c", points: [{ x: 60, y: 0 }, { x: 60, y: 30 }, { x: 90, y: 30 }] }];
  it("hops along each arrow in flow order, a frame at a time, twice, then stops", () => {
    expect(flowDotAt(edges, -1)).toBeNull();
    expect(flowDotAt(edges, 0)).toEqual({ x: 0, y: 0 });
    expect(flowDotAt(edges, 300)).toEqual({ x: 30, y: 0 });
    expect(flowDotAt(edges, 600)).toEqual({ x: 60, y: 0 }); // second arrow starts
    expect(flowDotAt(edges, 900)).toEqual({ x: 60, y: 30 }); // halfway along its two segments
    expect(flowDotAt(edges, 1000)).toEqual({ x: 70, y: 30 });
    expect(flowDotAt(edges, 1200)).toEqual({ x: 0, y: 0 }); // second pass
    expect(flowDotAt(edges, 2 * 2 * FLOW.framesPerEdge * MOTION.frameMs)).toBeNull();
    expect(flowDotAt(edges, 1200, 1)).toBeNull(); // a packet runs once
  });
  it("no arrows, or an arrow with one point: no dot; a zero-length arrow stays put", () => {
    expect(flowDotAt([], 0)).toBeNull();
    expect(flowDotAt([{ from: "a", to: "b", points: [{ x: 1, y: 1 }] }], 0)).toBeNull();
    expect(flowDotAt([{ from: "a", to: "b", points: [{ x: 5, y: 5 }, { x: 5, y: 5 }] }], 300)).toEqual({ x: 5, y: 5 });
  });
});

describe("morphAt", () => {
  it("frame k for its 100 ms, then the finished step", () => {
    expect([-5, 0, 99, 100, 799, 800].map((ms) => morphAt(8, ms))).toEqual([0, 0, 0, 1, 7, "end"]);
  });
});

describe("cameraAt", () => {
  const s = [{ t: 0, x: 0, y: 0, z: 1 }, { t: 100, x: 100, y: 50, z: 2 }, { t: 200, x: 100, y: 50, z: 2 }];
  it("holds before the first and after the last sample, straight between them", () => {
    expect(cameraAt([], 5)).toBeNull();
    expect(cameraAt(s, -10)).toEqual({ x: 0, y: 0, z: 1 });
    expect(cameraAt(s, 50)).toEqual({ x: 50, y: 25, z: 1.5 });
    expect(cameraAt(s, 150)).toEqual({ x: 100, y: 50, z: 2 });
    expect(cameraAt(s, 999)).toEqual({ x: 100, y: 50, z: 2 });
    expect(cameraAt([...s, { t: 300, x: 0, y: 0, z: 1 }, { t: 400, x: 10, y: 0, z: 1 }], 350)).toEqual({ x: 5, y: 0, z: 1 });
  });
});
