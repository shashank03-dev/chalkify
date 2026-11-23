import { describe, expect, it } from "vitest";
import { advanceOnSpeech, createPlacedDiagram, cycleMode, finalStateForExport, matchStep, nextMode, setMode, shouldShowAnimateHint, stepAtTime, stepByClicker, timerStepAllowed, visibleStepCount } from "@/canvas/animation/timeline";
import { clampFps, clampFrames, frameAt, framesForStep, stopMotionCacheSize } from "@/canvas/animation/stopMotion";
import { getComponent } from "@/library/registry";

const def = getComponent("cmp_free_body_block", "1.0.0")!;
const base = createPlacedDiagram({ id: "d1", lecture_id: "L", component_version_id: "cv1", ai_controlled: true });

describe("A key cycle and never-auto-animate", () => {
  it("creates static diagrams", () => {
    expect(base.mode).toBe("static");
    expect(base.current_step).toBe(0);
  });
  it("A cycles static -> stop-motion -> smooth -> static", () => {
    expect(nextMode("static")).toBe("stop-motion");
    let d = cycleMode(base, "hotkey");
    expect(d.mode).toBe("stop-motion");
    d = cycleMode(d, "clicker");
    expect(d.mode).toBe("smooth");
    d = cycleMode(d, "menu");
    expect(d.mode).toBe("static");
  });
  it("the AI can never switch a diagram to animated", () => {
    expect(cycleMode(base, "ai")).toBe(base);
    expect(setMode(base, "stop-motion", "ai")).toBe(base);
    expect(setMode(base, "smooth", "ai")).toBe(base);
    expect(setMode({ ...base, mode: "smooth" }, "static", "ai").mode).toBe("static");
    expect(setMode(base, "smooth", "menu").mode).toBe("smooth");
  });
  it("sequential speech does not animate a static diagram", () => {
    const d = advanceOnSpeech(base, def, "first the block, then gravity, then the normal force and friction", 10);
    expect(d).toBe(base);
    expect(visibleStepCount(d, def)).toBe(3);
  });
  it("only demo and rehearsal may step on a timer", () => {
    expect(timerStepAllowed("live")).toBe(false);
    expect(timerStepAllowed("sandbox")).toBe(false);
    expect(timerStepAllowed("demo")).toBe(true);
    expect(timerStepAllowed("rehearsal")).toBe(true);
  });
  it("shows a dismissible animate hint only on static multi-step diagrams", () => {
    expect(shouldShowAnimateHint(base, def, new Set())).toBe(true);
    expect(shouldShowAnimateHint(base, def, new Set(["d1"]))).toBe(false);
    expect(shouldShowAnimateHint({ ...base, mode: "smooth" }, def, new Set())).toBe(false);
    expect(shouldShowAnimateHint(base, { ...def, steps: [def.steps[0]] }, new Set())).toBe(false);
  });
});

describe("step advance on say-terms", () => {
  const anim = cycleMode(base, "hotkey");
  it("holds when nothing matches (teacher pauses)", () => {
    expect(advanceOnSpeech(anim, def, "so let us think for a second", 5)).toBe(anim);
    expect(visibleStepCount(anim, def)).toBe(1);
  });
  it("advances to the matching step and stamps the time", () => {
    const d = advanceOnSpeech(anim, def, "now gravity pulls it down, that's mg", 12);
    expect(d.current_step).toBe(1);
    expect(d.step_timestamps[1]).toBe(12);
  });
  it("skips ahead when the teacher speeds up, stamping skipped steps", () => {
    const d = advanceOnSpeech(anim, def, "and the friction acts up the slope", 20);
    expect(d.current_step).toBe(2);
    expect(d.step_timestamps.slice(1)).toEqual([20, 20]);
  });
  it("never goes backwards on speech, and matches whole words only", () => {
    const d = advanceOnSpeech({ ...anim, current_step: 2 }, def, "gravity again", 30);
    expect(d.current_step).toBe(2);
    expect(matchStep(def, 0, "abnormal")).toBe(-1);
  });
  it("clicker steps one at a time both ways, clamped, not in static", () => {
    let d = stepByClicker(anim, def, 1, 1);
    expect(d.current_step).toBe(1);
    d = stepByClicker(stepByClicker(d, def, 1, 2), def, 1, 3);
    expect(d.current_step).toBe(2);
    expect(stepByClicker(d, def, -1, 4).current_step).toBe(1);
    expect(stepByClicker({ ...anim }, def, -1, 4)).toEqual(anim);
    expect(stepByClicker(base, def, 1, 4)).toBe(base);
  });
  it("replay uses stored timestamps; export uses the final static state", () => {
    const d = advanceOnSpeech(advanceOnSpeech(anim, def, "gravity", 10), def, "normal", 20);
    expect(stepAtTime(d, def, 5)).toBe(0);
    expect(stepAtTime(d, def, 15)).toBe(1);
    expect(stepAtTime(d, def, 25)).toBe(2);
    expect(stepAtTime(base, def, 0)).toBe(2);
    expect(finalStateForExport(d, def)).toMatchObject({ mode: "static", current_step: 2 });
  });
});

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
