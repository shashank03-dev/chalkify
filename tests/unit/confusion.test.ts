import { describe, expect, it } from "vitest";
import { ConfusionDetector, classifyRepetition, mergeShown, routeSegment, simplifyForNode } from "@/ai/confusion";
import type { AiActionLog } from "@/ai/log";
import { gate, node, seg } from "./fixtures";

const shown = { terms: ["force", "mass", "acceleration"], claims: ["force equals mass times acceleration"], angles: [] as string[] };

describe("repetition with addition (F2 rule)", () => {
  it("new term, claim or angle -> addition", () => {
    expect(classifyRepetition({ terms: ["newton"], claims: [], angle: null }, shown)).toBe("addition");
    expect(classifyRepetition({ terms: ["force"], claims: ["double the force doubles the acceleration"], angle: null }, shown)).toBe("addition");
    expect(classifyRepetition({ terms: ["mass"], claims: [], angle: "pushing a shopping cart" }, shown)).toBe("addition");
  });
  it("same terms and claims, paraphrased -> identical", () => {
    expect(classifyRepetition({ terms: ["Force", "masses"], claims: ["Force equals mass times acceleration, see?"], angle: null }, shown)).toBe("identical");
  });
  it("unsure -> addition", () => {
    expect(classifyRepetition(null, shown)).toBe("addition");
    expect(classifyRepetition({ terms: [], claims: [], angle: null }, shown)).toBe("addition");
  });
  it("merges what was added", () => {
    const m = mergeShown(shown, { terms: ["newton", "force"], claims: [], angle: "cart" });
    expect(m.terms).toEqual(["force", "mass", "acceleration", "newton"]);
    expect(m.angles).toEqual(["cart"]);
    expect(mergeShown(shown, { terms: [], claims: [], angle: null }).angles).toEqual([]);
  });
});

function detector(hasSimpler = true) {
  const logs: AiActionLog[] = [];
  const d = new ConfusionDetector({ log: (r) => logs.push(r), hasSimplerVariant: () => hasSimpler });
  d.setShown("n1", shown);
  d.setActiveNode("n1");
  return { d, logs };
}

describe("ConfusionDetector", () => {
  it("addition updates in place and adds zero confusion, logged as addition", () => {
    const { d, logs } = detector();
    for (let i = 0; i < 5; i++) {
      const out = d.onRepeat(gate({ new_content: { terms: [`term${i}`], claims: [], angle: null } }), i * 1000);
      expect(out).toEqual({ kind: "addition", node_id: "n1", update_shape_id: "shape1" });
    }
    expect(d.score("n1", 5000)).toBe(0);
    expect(logs.every((l) => l.meta.repeat_kind === "addition")).toBe(true);
  });
  it("identical repeats count only from the third within 2 minutes", () => {
    const { d, logs } = detector();
    const same = gate({ new_content: { terms: ["force"], claims: ["force equals mass times acceleration"], angle: null } });
    d.onRepeat(same, 0);
    d.onRepeat(same, 10_000);
    expect(d.score("n1", 10_000)).toBe(0);
    d.onRepeat(same, 20_000);
    expect(d.score("n1", 20_000)).toBeGreaterThanOrEqual(1);
    expect(d.score("n1", 20_000 + 130_000)).toBe(0); // outside the window
    expect(logs.at(-1)!.meta.repeat_kind).toBe("identical");
  });
  it("ignores repeats for nodes that have no diagram yet", () => {
    const { d } = detector();
    expect(d.onRepeat(gate({ target_node: "other" }), 0)).toBeNull();
    expect(d.onRepeat(gate({ target_node: null }), 0)).toBeNull();
  });
  it("counts teacher cue phrases but never student audio", () => {
    const { d } = detector();
    expect(d.onSegment(seg({ text: "No, no, look here!" }))).toBe(true);
    expect(d.onSegment(seg({ text: "Does everyone get this?", voice_score: 0.2 }))).toBe(false);
    expect(d.onSegment(seg({ text: "does everyone get this", overlap: true }))).toBe(false);
    expect(d.onSegment(seg({ text: "does everyone get this", is_final: false }))).toBe(false);
    expect(d.onSegment(seg({ text: "the block slides" }))).toBe(false);
    d.setActiveNode(null);
    expect(d.onSegment(seg({ text: "let me explain again" }))).toBe(false);
  });
  it("suggests at most once per node per lecture", () => {
    const { d, logs } = detector();
    d.onLostShare("n1", 0.8);
    const first = d.maybeSuggest(node(), 0);
    expect(first).toMatchObject({ kind: "simplified", node_id: "n1" });
    expect(d.maybeSuggest(node(), 1)).toBeNull();
    expect(logs.at(-1)!.meta).toMatchObject({ stage: "confusion", miss: false });
  });
  it("below threshold suggests nothing; lost share is clamped", () => {
    const { d } = detector();
    d.onLostShare("n1", -3);
    expect(d.maybeSuggest(node(), 0)).toBeNull();
    d.onLostShare("n1", 9);
    expect(d.score("n1", 0)).toBe(1.5);
  });
  it("library miss falls back to the definition card alone", () => {
    const { d, logs } = detector(false);
    d.onLostShare("n1", 1);
    expect(d.maybeSuggest(node(), 0)).toEqual({ kind: "definition_card", node_id: "n1", score: 1.5, definition: node().definition!.simplified });
    expect(logs.at(-1)!.meta.miss).toBe(true);
    const { d: d2 } = detector(false);
    d2.onLostShare("n2", 1);
    expect(d2.maybeSuggest(node({ id: "n2", definition: null }), 0)).toMatchObject({ definition: "Newton's second law" });
  });
});

describe("simplified variant", () => {
  it("keeps the component and adds a sticker and plain caption", () => {
    const v = simplifyForNode(node())!;
    expect(v.ref).toEqual(node().candidate);
    expect(v.caption).toMatch(/Push harder/);
    expect(v.sticker).not.toBeNull();
  });
  it("returns null with no candidate or an unknown component", () => {
    expect(simplifyForNode(node({ candidate: null }))).toBeNull();
    expect(simplifyForNode(node({ candidate: { component: "cmp_x", version: "1.0.0", params: {} } }))).toBeNull();
    expect(simplifyForNode(node({ candidate: { component: "cmp_free_body_block", version: "1.0.0", params: { angle_deg: 999 } } }))).toBeNull();
  });
});

describe("edge cases 7 and 12: segment routing", () => {
  it("edge 7: a student question is rejected by the voice check and hints D", () => {
    expect(routeSegment(seg({ text: "Why does the block slide?", voice_score: 0.3 }))).toEqual({ kind: "student_question", hint: "press_d" });
    expect(routeSegment(seg({ text: "what about friction", voice_score: 0.2 }))).toEqual({ kind: "student_question", hint: "press_d" });
  });
  it("edge 12: overlap or low voice gives previews only", () => {
    expect(routeSegment(seg({ overlap: true, text: "gravity acts down" }))).toEqual({ kind: "preview_only", reason: "overlap" });
    expect(routeSegment(seg({ voice_score: 0.4, text: "gravity acts down" }))).toEqual({ kind: "preview_only", reason: "low_voice" });
    expect(routeSegment(seg({ voice_score: null, text: "gravity acts down" }))).toEqual({ kind: "preview_only", reason: "low_voice" });
  });
  it("drops short, partial, code-mixed and low-confidence segments; passes the teacher", () => {
    expect(routeSegment(seg({ t_end: 1000 }))).toEqual({ kind: "drop", reason: "short" });
    expect(routeSegment(seg({ is_final: false }))).toEqual({ kind: "drop", reason: "not_final" });
    expect(routeSegment(seg({ language: "hi" }))).toEqual({ kind: "drop", reason: "language" });
    expect(routeSegment(seg({ asr_confidence: 0.3 }))).toEqual({ kind: "drop", reason: "low_asr" });
    expect(routeSegment(seg({ text: "why does it slide?" }))).toEqual({ kind: "teacher" });
  });
});
