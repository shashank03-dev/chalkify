// analyze's co-presenter fields: retake_of, recalls and covers, and the OLDER and ROADMAP
// lists the model reads them from.
import { describe, expect, it } from "vitest";
import { parsePlan, type ToolCall } from "@/board/plan";
import { agentTools, agentUserPrompt } from "@/board/tools";
import type { BoardItem, DecideContext } from "@/board/types";

const call = (name: string, args: unknown): ToolCall => ({ name, args });
const BOARD: BoardItem[] = [
  { id: "shape:a", kind: "diagram", title: "Water cycle", parts: [{ id: "sea", label: "sea" }] },
  { id: "shape:b", kind: "note", title: "Evaporation" },
];
const analyze = (more: object) => call("analyze", { to: "teaching", heard: "h", plan: "p", sure: 0.9, ...more });
const pic = call("draw_picture", { picture: "sun" });

describe("analyze redraw_of (board-composition rule 10)", () => {
  it("with a drawing step it marks the drawing to replace (a part means its whole drawing); never also a take; the model's own erase of it goes", () => {
    const p = parsePlan([analyze({ redraw_of: "s1.sea", retake_of: "s1", sure: 0.9 }), call("erase", { what: "it", target: "s1" }), call("erase", { what: "it", target: "s2" }), pic], BOARD);
    expect(p.redrawOf).toEqual({ id: "shape:a" });
    expect(p.retakeOf).toBeUndefined();
    expect(p.steps.map((s) => s.do)).toEqual(["erase", "draw"]); // s2's erase stays
  });
  it("with no drawing it is nothing, and its erase is dropped (seen live: the model erased a sundial and never drew the new one); an unknown ref is nothing", () => {
    const p = parsePlan([analyze({ redraw_of: "s1" }), call("erase", { what: "it", target: "s1" })], BOARD);
    expect(p.redrawOf).toBeUndefined();
    expect(p.steps).toEqual([]);
    expect(parsePlan([analyze({ redraw_of: "s9" }), pic], BOARD).redrawOf).toBeUndefined();
    expect(parsePlan([analyze({ redraw_of: 4 }), pic], BOARD).redrawOf).toBeUndefined();
  });
});

describe("analyze retake_of", () => {
  it("a board ref with a drawing after it is the take's original; a part ref means its whole drawing", () => {
    expect(parsePlan([analyze({ retake_of: "s1" }), pic], BOARD).retakeOf).toEqual({ id: "shape:a" });
    expect(parsePlan([analyze({ retake_of: "s1.sea" }), pic], BOARD).retakeOf).toEqual({ id: "shape:a" });
  });

  it("ignored with no drawing step, with a bad ref, a ref made in this answer, or not a string", () => {
    expect(parsePlan([analyze({ retake_of: "s1" }), call("animate", { target: "s1", motion: "point" })], BOARD).retakeOf).toBeUndefined();
    expect(parsePlan([analyze({ retake_of: "s9" }), pic], BOARD).retakeOf).toBeUndefined();
    expect(parsePlan([analyze({ retake_of: "n1" }), call("draw_picture", { picture: "sun", ref: "n1" })], BOARD).retakeOf).toBeUndefined();
    expect(parsePlan([analyze({ retake_of: 3 }), pic], BOARD).retakeOf).toBeUndefined();
    expect(parsePlan([analyze({ retake_of: "" }), pic], BOARD).retakeOf).toBeUndefined();
  });
});

describe("analyze recalls", () => {
  it("a board ref, as its whole drawing; anything else is ignored", () => {
    expect(parsePlan([analyze({ recalls: "s2" })], BOARD).recalls).toEqual({ id: "shape:b" });
    expect(parsePlan([analyze({ recalls: "s1.sea" })], BOARD).recalls).toEqual({ id: "shape:a" });
    expect(parsePlan([analyze({ recalls: "s7" })], BOARD).recalls).toBeUndefined();
    expect(parsePlan([analyze({ recalls: null })], BOARD).recalls).toBeUndefined();
  });

  it("a ref only in OLDER resolves: OLDER drawings come first in the numbering", () => {
    const older: BoardItem[] = [{ id: "shape:old", kind: "diagram", title: "Cell" }];
    expect(parsePlan([analyze({ recalls: "s1" })], [...older, ...BOARD]).recalls).toEqual({ id: "shape:old" });
  });
});

describe("analyze covers", () => {
  const roadmap = ["r1", "r2", "r3"];
  it("keeps roadmap ids only, each once, in the order given", () => {
    expect(parsePlan([analyze({ covers: ["r2", "r9", "r2", " r1 ", 4] })], BOARD, undefined, roadmap).covers).toEqual(["r2", "r1"]);
  });
  it("unset when none are known, when there is no roadmap, or when it is not a list", () => {
    expect(parsePlan([analyze({ covers: ["x"] })], BOARD, undefined, roadmap).covers).toBeUndefined();
    expect(parsePlan([analyze({ covers: ["r1"] })], BOARD).covers).toBeUndefined();
    expect(parsePlan([analyze({ covers: "r1" })], BOARD, undefined, roadmap).covers).toBeUndefined();
  });
});

describe("the tools and the user prompt", () => {
  it("15 tools; analyze declares the three fields, none required", () => {
    const t = agentTools();
    expect(t).toHaveLength(15);
    const a = t.find((x) => x.name === "analyze")!.parameters;
    expect(Object.keys(a.properties!)).toEqual(expect.arrayContaining(["retake_of", "recalls", "covers"]));
    expect(a.required).toEqual(["to", "heard", "plan", "sure"]);
    expect(a.properties!.covers!.type).toBe("ARRAY");
  });

  const CTX: DecideContext = { recent: "r", fresh: "f", board: [{ id: "b1", kind: "note", title: "Now" }] };
  it("OLDER lists older drawings by title and kind, numbered first; BOARD carries on from there", () => {
    const u = agentUserPrompt({ ...CTX, older: [{ id: "o1", kind: "diagram", title: "Cell" }, { id: "o2", kind: "note", title: "Atoms", heading: true }] });
    expect(u).toContain("OLDER (drawn earlier, further back; use these refs too):\n- s1 diagram: Cell\n- s2 heading: Atoms\n\nBOARD:\n- s3 note: Now (newest)");
  });

  it("ROADMAP lists each item with its id and state; neither list when empty", () => {
    const u = agentUserPrompt({ ...CTX, roadmap: [{ id: "r1", title: "Evaporation", state: "done" }, { id: "r2", title: "Rain", state: "todo" }] });
    expect(u).toContain("ROADMAP (what this talk plans to cover; see ROADMAP rules):\n- r1 Evaporation (done)\n- r2 Rain (todo)\n\nBOARD:");
    expect(agentUserPrompt({ ...CTX, older: [], roadmap: [] })).toBe(agentUserPrompt(CTX));
  });
});

describe("board lines for takes and copies", () => {
  it("a take says which drawing it is a take of, a copy what it copies, across OLDER and BOARD; unknown originals say nothing", () => {
    const u = agentUserPrompt({
      recent: "r", fresh: "f",
      older: [{ id: "o", kind: "diagram", title: "Cell" }],
      board: [{ id: "d", kind: "diagram", title: "Heart" }, { id: "t", kind: "doodle", title: "Pump", takeOf: "d", take: 1 }, { id: "c", kind: "diagram", title: "Cell", copyOf: "o" }, { id: "x", kind: "doodle", title: "Lost", takeOf: "gone", take: 2 }],
    });
    expect(u).toContain("- s3 doodle: Pump (take 1 of s2)");
    expect(u).toContain("- s4 diagram: Cell (small copy of s1)");
    expect(u).toContain("- s5 doodle: Lost (newest)");
  });
});

describe("labels and the speaker's ink in the user prompt (annotate)", () => {
  it("a drawing lists its labels after its parts; INK lists their own ink as i1, i2 with where it is and its labels, after BOARD", () => {
    const u = agentUserPrompt({
      recent: "r", fresh: "f",
      board: [{ id: "a", kind: "doodle", title: "Leaf", parts: [{ id: "blade", label: "leaf blade" }], notes: ["veins", "stomata"] }],
      ink: [{ id: "k1", where: "top left" }, { id: "k2", where: "middle", notes: ["sun"] }],
    });
    expect(u).toContain('- s1 doodle: Leaf (newest) | parts: s1.blade "leaf blade" | labelled: "veins", "stomata"');
    expect(u).toContain("BOARD:\n- s1 doodle: Leaf (newest) | parts: s1.blade \"leaf blade\" | labelled: \"veins\", \"stomata\"\n\nINK (the speaker's own hand drawings, oldest first; you may only annotate them, point at them or zoom to them):\n- i1 ink at the top left of the board\n- i2 ink at the middle of the board | labelled: \"sun\"\n\nRECENT:");
  });
  it("no INK section without ink; an empty ink list changes nothing", () => {
    const ctx: DecideContext = { recent: "r", fresh: "f", board: [] };
    expect(agentUserPrompt(ctx)).not.toContain("INK");
    expect(agentUserPrompt({ ...ctx, ink: [] })).toBe(agentUserPrompt(ctx));
  });
  it("the annotate tool: target and label required, spot one of nine; the prompt tells the model when to use it", () => {
    const a = agentTools().find((x) => x.name === "annotate")!.parameters;
    expect(a.required).toEqual(["target", "label"]);
    expect(a.properties!.spot!.enum).toHaveLength(9);
    const d = agentTools().find((x) => x.name === "draw_diagram")!.parameters;
    expect(d.required).toEqual(["title", "nodes", "edges"]); // arrows are not optional (audit 2026-12-01: 7 of 24 diagrams came with none)
  });
});
