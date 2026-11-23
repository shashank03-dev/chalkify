import { describe, expect, it } from "vitest";
import { buildTimeline, formatClock, segmentMarks, stateAt } from "@/replay/timeline";
import { buildTeachMePrompt, teachMeSteps } from "@/teachme/teachme";
import { applyAcceptedEdit, buildStylePrompt, DEFAULT_STYLE, deriveStyleProfile } from "@/ai/style/profile";
import { aiInkTint, handFontStack, layoutHandwriting, revealDelays, teacherFontFace } from "@/canvas/handwriting/handwriting";
import { DEFAULT_FLAGS, isLaunchSubject, visibleSubjects } from "@/library/subjects";
import type { BoardOp } from "@contracts/types";
import { node, seg } from "./fixtures";

const op = (id: string, ts: number, o: BoardOp["op"]): BoardOp => ({ id, lecture_id: "L", origin: "ai", segment_id: null, ai_action_id: null, op: o, ts });

describe("replay timeline", () => {
  const tl = buildTimeline(
    [seg({ id: "a", t_start: 1000, t_end: 3000, text: "gravity acts down" }), seg({ id: "p", is_final: false }), seg({ id: "b", t_start: 5000, t_end: 7000, text: "x".repeat(60) })],
    [
      op("3", 6000, { type: "update", shape_id: "s1", patch: { step: 1 }, segment_id: "b" }),
      op("1", 2000, { type: "create", shape_id: "s1", ref: null, segment_id: "a" }),
      op("2", 2500, { type: "create", shape_id: "s2", ref: null, segment_id: "a" }),
      op("4", 6500, { type: "connect", from_shape_id: "s1", to_shape_id: "s2", segment_id: "b" }),
      op("5", 8000, { type: "delete", shape_id: "s2" }),
      op("6", 8500, { type: "human_edit", shape_id: "s1" }),
    ],
  );
  it("orders segments and ops and spans them", () => {
    expect(tl.start).toBe(1000);
    expect(tl.end).toBe(8500);
    expect(tl.segments.map((s) => s.id)).toEqual(["a", "b"]);
  });
  it("reconstructs board and caption at any time", () => {
    expect(stateAt(tl, 0).shapes.size).toBe(0);
    const mid = stateAt(tl, 2600);
    expect([...mid.shapes.keys()]).toEqual(["s1", "s2"]);
    expect(mid.segment?.id).toBe("a");
    const late = stateAt(tl, 9000);
    expect([...late.shapes.keys()]).toEqual(["s1"]);
    expect(late.shapes.get("s1")).toMatchObject({ patches: [{ step: 1 }], humanEdited: true });
    expect(late.shapes.get("s1")!.connects).toHaveLength(1);
    expect(late.appliedOps).toBe(6);
  });
  it("marks and clock", () => {
    expect(segmentMarks(tl)[1].label.endsWith("…")).toBe(true);
    expect(formatClock(65_000)).toBe("1:05");
    expect(formatClock(-5)).toBe("0:00");
    expect(buildTimeline([], [])).toMatchObject({ start: 0, end: 0 });
  });
});

describe("teach-me (read-only)", () => {
  it("builds steps from the component and the textbook definition", () => {
    const steps = teachMeSteps({ component: "cmp_free_body_block", version: "1.0.0", params: {} }, node());
    expect(steps).toHaveLength(4);
    expect(steps[1].title).toBe("Gravity");
    expect(steps[3].text).toMatch(/Push harder/);
    expect(teachMeSteps({ component: "cmp_nope", version: "1.0.0", params: {} }, null)).toEqual([]);
    expect(teachMeSteps({ component: "cmp_free_body_block", version: "1.0.0", params: {} }, null)).toHaveLength(3);
  });
  it("prompt carries the style profile, examples, definition and question", () => {
    const p = buildTeachMePrompt({ component: "cmp_free_body_block", version: "1.0.0", params: {} }, node({ definition: { text: "Net force = ma", simplified: "", source: { book: "NCERT 9", page: 112 }, paraphrase: false } }), { ...DEFAULT_STYLE, analogies: ["cricket ball for momentum"] }, ["e1", "e2", "e3", "e4"], "why?");
    expect(p).toMatch(/cricket ball/);
    expect(p).toMatch(/NCERT 9, p\.112/);
    expect(p).toMatch(/Student asks: why\?/);
    expect(p).toMatch(/Do not change the board/);
    expect(p).not.toMatch(/Example 4/);
  });
});

describe("style profile (A10)", () => {
  it("derives sentence length, signature phrases and register from transcripts", () => {
    const lec = "See, it's simple. Write this down now. Is that fair? See, it's simple. Why does it move? What pushes it? See, it's simple.";
    const p = deriveStyleProfile([lec, lec], { ...DEFAULT_STYLE, analogies: ["water tank for current"] });
    expect(p.signature_phrases).toContain("see it's simple");
    expect(p.register).toMatch(/rhetorical/);
    expect(p.analogies).toEqual(["water tank for current"]);
    expect(p.avg_sentence_words).toBeGreaterThan(2);
    expect(deriveStyleProfile([], DEFAULT_STYLE)).toEqual(DEFAULT_STYLE);
  });
  it("applies accepted edits without duplicates and builds the prompt", () => {
    let p = applyAcceptedEdit(DEFAULT_STYLE, { kind: "notation", concept: "velocity", symbol: "v" });
    p = applyAcceptedEdit(applyAcceptedEdit(p, { kind: "analogy", text: "a" }), { kind: "analogy", text: "a" });
    p = applyAcceptedEdit(p, { kind: "avoid", text: "jargon before definition" });
    expect(p.analogies).toEqual(["a"]);
    expect(p.avoid).toEqual(["jargon before definition"]);
    const prompt = buildStylePrompt(p);
    expect(prompt).toMatch(/velocity = v/);
    expect(() => buildStylePrompt({ ...p, avg_sentence_words: -1 })).toThrow();
  });
});

describe("handwriting (A9)", () => {
  it("AI ink tint is 85% teacher ink blended toward indigo", () => {
    expect(aiInkTint("#000000")).toBe("#090920");
    expect(aiInkTint("#ffffff")).toBe("#e2e2f9");
    expect(aiInkTint("#fff")).toBe("#e2e2f9");
    expect(aiInkTint("not a colour")).toBe(aiInkTint("#1C1D22"));
  });
  it("uses the Calligraphr font when valid, else Kalam", () => {
    expect(handFontStack(null)).toMatch(/^Kalam/);
    expect(handFontStack("https://cdn.example/fonts/t1.ttf")).toMatch(/^"chalk-teacher-hand", Kalam/);
    expect(teacherFontFace("javascript:alert(1).ttf")).toBeNull();
    expect(teacherFontFace('https://x/a.ttf");}body{x:url(')).toBeNull();
    expect(teacherFontFace("/fonts/me.otf")).toMatch(/@font-face/);
  });
  it("jitters glyphs, wobbles the baseline, rotates alternates, wraps, and is deterministic", () => {
    const a = layoutHandwriting("aaaa banana", { fontPx: 40, seed: "s" });
    const b = layoutHandwriting("aaaa banana", { fontPx: 40, seed: "s" });
    expect(a).toEqual(b);
    expect(new Set(a.glyphs.map((g) => g.y)).size).toBeGreaterThan(1);
    const as = a.glyphs.filter((g) => g.ch === "a").map((g) => g.alt);
    for (let i = 1; i < as.length; i++) expect(as[i]).not.toBe(as[i - 1]);
    for (const g of a.glyphs) expect(Math.abs(g.rot)).toBeLessThanOrEqual(1.2);
    const wrapped = layoutHandwriting("one two three four five", { fontPx: 20, maxWidth: 60 });
    expect(Math.max(...wrapped.glyphs.map((g) => g.line))).toBeGreaterThan(1);
    expect(layoutHandwriting("   ", { fontPx: 20 })).toEqual({ glyphs: [], width: 0, height: 0 });
  });
  it("stroke-dash reveal delays are increasing and capped", () => {
    expect(revealDelays(3)).toEqual([0, 60, 120]);
    const long = revealDelays(500, 2500);
    expect(long[499]).toBeLessThanOrEqual(2500);
    expect(revealDelays(0)).toEqual([]);
  });
});

describe("STEM scope (4.13)", () => {
  it("shows only the launch subjects unless the flag is on", () => {
    expect(visibleSubjects()).toEqual(["maths", "chemistry", "physics", "biology", "computer_science"]);
    expect(visibleSubjects({ ...DEFAULT_FLAGS, nonStemSubjects: true })).toContain("history");
    expect(isLaunchSubject("physics")).toBe(true);
    expect(isLaunchSubject("history")).toBe(false);
  });
});
