// Second take: the plan check (spec section 1, board-composition rule 7). Each check that fails drops the take, not
// the whole answer.
import { describe, expect, it } from "vitest";
import { checkTake, formOf, TAKES, type Plan, type Step } from "@/board/plan";
import type { BoardItem, Item } from "@/board/types";

const diagram = (n: number): Item => ({ kind: "diagram", title: "Flow", nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label: `thing ${i}` })), edges: [] });
const doodle: Item = { kind: "doodle", doodle: "heart", title: "Heart" };
const draw = (item: Item, more: Partial<Extract<Step, { do: "draw" }>> = {}): Step => ({ do: "draw", item, ...more });
const plan = (retakeOf: string | undefined, ...steps: Step[]): Plan => ({ heard: "", plan: "", sure: 0.9, steps, ...(retakeOf ? { retakeOf: { id: retakeOf } } : {}) });
const B = (id: string, kind: BoardItem["kind"], more: Partial<BoardItem> = {}): BoardItem => ({ id, kind, title: id, ...more });
const DIAG = B("d", "diagram", { parts: [{ id: "a", label: "a" }, { id: "b", label: "b" }] });

describe("formOf", () => {
  it("diagrams and library drawings are diagrams; one-node diagrams, doodles, sketches and shapes are pictures", () => {
    expect(formOf(diagram(2))).toBe("diagram");
    expect(formOf(diagram(1))).toBe("picture");
    expect(formOf({ kind: "component", component: "incline", version: "1", params: {}, title: "x" })).toBe("diagram");
    expect(formOf(doodle)).toBe("picture");
    expect(formOf({ kind: "sketch", title: "x", sketch: { w: 1, h: 1, parts: [] } as never })).toBe("picture");
    expect(formOf({ kind: "shape", shape: "circle", title: "c" })).toBe("picture");
    expect(formOf({ kind: "formula", tex: "x", variables: [], title: "x" })).toBe("formula");
    expect(formOf({ kind: "note", style: "text", text: "x" })).toBe("note");
    expect(formOf({ kind: "recap", titles: [] })).toBeNull();
  });
  it("a board line by its kind and parts", () => {
    expect(formOf(DIAG)).toBe("diagram");
    expect(formOf(B("p", "diagram", { parts: [{ id: "a", label: "a" }] }))).toBe("picture");
    expect(formOf(B("p", "diagram"))).toBe("picture");
    expect(formOf(B("t", "team"))).toBeNull();
  });
});

describe("checkTake", () => {
  it("no retake_of: no take, plan unchanged", () => {
    const p = plan(undefined, draw(doodle));
    expect(checkTake(p, [DIAG])).toEqual({ plan: p, take: null });
  });

  it("a diagram re-explained as a picture is take 1 of it: its first drawing step", () => {
    const p = plan("d", draw(doodle), draw({ kind: "note", style: "text", text: "pump" }));
    expect(checkTake(p, [DIAG])).toEqual({ plan: p, take: { of: "d", n: 1, step: 0 } });
  });

  it("the original gone from the board: not a take, the drawing is still drawn", () => {
    const p = plan("gone", draw(doodle));
    expect(checkTake(p, [DIAG])).toEqual({ plan: { ...p, retakeOf: undefined }, take: null });
  });

  it("the same form is a copy: that step is dropped, the rest of the answer runs", () => {
    const rest: Step = { do: "animate", target: { id: "d" }, motion: "point" };
    const r = checkTake(plan("d", draw(diagram(3)), rest), [DIAG]);
    expect(r.take).toBeNull();
    expect(r.plan.steps).toEqual([rest]);
    expect(r.plan.retakeOf).toBeUndefined();
  });

  it("a drawing that can never be a take (a recap) is not one, and is left as it is", () => {
    const p = plan("d", draw({ kind: "recap", titles: [] }));
    expect(checkTake(p, [DIAG]).take).toBeNull();
    expect(checkTake(p, [DIAG]).plan.steps).toHaveLength(1);
    const team = plan("t", draw(doodle));
    expect(checkTake(team, [B("t", "team")]).take).toBeNull();
  });

  it(`at most ${TAKES.max} takes: the second is take 2; a third replaces the newest`, () => {
    const one = [DIAG, B("t1", "doodle", { takeOf: "d", take: 1 })];
    expect(checkTake(plan("d", draw(doodle)), one).take).toEqual({ of: "d", n: 2, step: 0 });
    const two = [...one, B("t2", "sketch", { takeOf: "d", take: 2 })];
    expect(checkTake(plan("d", draw(doodle)), two).take).toEqual({ of: "d", n: 2, step: 0, replaces: "t2" });
    // Takes with no number (never made by this board, but listed): the newest is replaced as take 2.
    expect(checkTake(plan("d", draw(doodle)), [DIAG, B("x1", "doodle", { takeOf: "d" }), B("x2", "doodle", { takeOf: "d" })]).take).toEqual({ of: "d", n: TAKES.max, step: 0, replaces: "x2" });
    // Take 1 erased by hand: the free number is used, nothing is replaced.
    expect(checkTake(plan("d", draw(doodle)), [DIAG, B("t2", "sketch", { takeOf: "d", take: 2 })]).take).toEqual({ of: "d", n: 1, step: 0 });
  });

  it("a take of a take, or of a copy, is a take of the original", () => {
    const board = [DIAG, B("t1", "doodle", { takeOf: "d", take: 1 }), B("c1", "diagram", { copyOf: "d", parts: DIAG.parts! })];
    expect(checkTake(plan("t1", draw({ kind: "shape", shape: "circle", title: "c" })), board).take).toEqual({ of: "d", n: 2, step: 0 });
    expect(checkTake(plan("c1", draw(doodle)), board).take).toEqual({ of: "d", n: 2, step: 0 });
    // Its original gone: then the take (or copy) itself is the original.
    expect(checkTake(plan("t1", draw(diagram(2))), [B("t1", "doodle", { takeOf: "gone", take: 1 })]).take).toEqual({ of: "t1", n: 1, step: 0 });
  });

  it("a plan with no drawing step (only possible from a hand-made plan) is not a take", () => {
    const p = plan("d", { do: "animate", target: { id: "d" }, motion: "point" });
    expect(checkTake(p, [DIAG]).take).toBeNull();
  });
});
