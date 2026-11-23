import { describe, expect, it } from "vitest";
import { fuzzyEq, lineScore, parseScript, ScriptAligner } from "@/modes/rehearsal/align";
import { preloadDiagrams, RehearsalSession } from "@/modes/rehearsal/session";
import type { Ghost } from "@contracts/types";
import { seg } from "./fixtures";

const FBD = { component: "cmp_free_body_block", version: "1.0.0", params: {} };
const SCRIPT = `Today we look at forces on a block resting on a ramp.
First, gravity pulls the block straight down with weight mg.
The ramp pushes back with the normal force at right angles.
Friction acts along the slope and opposes the sliding.
Finally we write Newton's second law as force equals mass times acceleration.`;
const lines = parseScript(SCRIPT, (l) => (/gravity pulls/.test(l) ? FBD : /second law/.test(l) ? { component: "cmp_number_line", version: "2.0.0", params: {} } : null));

describe("rehearsal alignment", () => {
  it("parses lines and attaches diagrams", () => {
    expect(lines).toHaveLength(5);
    expect(lines[1].diagram).toEqual(FBD);
    expect(parseScript("One idea. Two Ideas!\n\n  Three")).toHaveLength(3);
  });
  it("fuzzy token match tolerates ASR slips", () => {
    expect(fuzzyEq("friction", "fricton")).toBe(true);
    expect(fuzzyEq("mass", "mask")).toBe(false);
    expect(lineScore("Friction acts along the slope", "so fricton acts along this slope")).toBeGreaterThan(0.5);
    expect(lineScore("", "x")).toBe(0);
  });
  it("follows the teacher line by line, paraphrased", () => {
    const a = new ScriptAligner(lines);
    expect(a.onSpoken("so today we're looking at the forces on a block on a ramp")).toMatchObject({ kind: "aligned", index: 0, skipped: 0 });
    expect(a.onSpoken("gravity pulls the block down, the weight is mg")).toMatchObject({ kind: "aligned", index: 1 });
  });
  it("readies the next diagram a beat early", () => {
    const a = new ScriptAligner(lines);
    expect(a.onSpoken("today forces on a block resting on a ramp")).toMatchObject({ ghosts: [1] });
    expect(a.onSpoken("gravity pulls the block down with weight mg")).toMatchObject({ ghosts: [1] });
  });
  it("re-syncs after a skipped line and after reordering", () => {
    const a = new ScriptAligner(lines);
    a.onSpoken("today forces on a block resting on a ramp");
    expect(a.onSpoken("friction acts along the slope opposing sliding")).toMatchObject({ kind: "aligned", index: 3, skipped: 2, reordered: false });
    expect(a.onSpoken("the ramp pushes back with the normal force")).toMatchObject({ kind: "aligned", index: 2, reordered: true });
  });
  it("holds on one stray sentence, goes off-script after two, then re-syncs", () => {
    const a = new ScriptAligner(lines);
    a.onSpoken("today forces on a block resting on a ramp");
    expect(a.onSpoken("by the way the cricket match yesterday was great")).toEqual({ kind: "hold", index: 0 });
    expect(a.onSpoken("anyone watched it on television")).toEqual({ kind: "off_script", index: 0 });
    expect(a.isOffScript).toBe(true);
    expect(a.onSpoken("ok, gravity pulls the block down with weight mg")).toMatchObject({ kind: "aligned", index: 1, resynced: true });
    expect(a.isOffScript).toBe(false);
  });
  it("works with an empty script", () => {
    const a = new ScriptAligner([]);
    expect(a.onSpoken("hello there class").kind).toBe("hold");
    expect(a.nextDiagramIndex()).toBeNull();
  });
});

describe("rehearsal session", () => {
  it("pre-loads every diagram and reports failures", () => {
    const r = preloadDiagrams([...lines, { id: "bad", text: "x", diagram: { component: "cmp_nope", version: "1.0.0", params: {} } }, { id: "bad2", text: "y", diagram: { component: "cmp_free_body_block", version: "1.0.0", params: { angle_deg: 999 } } }]);
    expect(r.ready).toBe(2);
    expect(r.failed).toEqual(["bad", "bad2"]);
  });
  it("emits each early ghost once, ignores non-teacher speech, hands off and back", () => {
    const ghosts: Ghost[] = [];
    const handoffs: boolean[] = [];
    const lineIdx: number[] = [];
    const s = new RehearsalSession(lines, { onGhost: (g) => ghosts.push(g), onHandoff: (l) => handoffs.push(l), onLine: (i) => lineIdx.push(i) }, () => 42);
    const say = (text: string, over = {}) => s.handle({ type: "transcript", segment: seg({ text, ...over }) });
    say("today forces on a block resting on a ramp");
    say("today forces on a block resting on a ramp again");
    expect(ghosts).toHaveLength(1);
    expect(ghosts[0]).toMatchObject({ kind: "rehearsal", created_at: 42, action: { ref: FBD } });
    say("gravity pulls the block down with weight mg", { voice_score: 0.1 }); // student/other voice: ignored
    expect(lineIdx).toEqual([0, 0]);
    say("unrelated chatter about lunch break plans");
    say("more unrelated chatter about the weekend");
    expect(s.handedOff).toBe(true);
    say("gravity pulls the block down with weight mg");
    expect(handoffs).toEqual([true, false]);
    // Reaching the diagram's own line re-emits it once (the early ghost may have faded).
    expect(ghosts).toHaveLength(2);
    say("gravity pulls the block down with weight mg again");
    expect(ghosts).toHaveLength(2);
    s.handle({ type: "latency", stage: "asr", ms: 10 });
  });
});
