// Clean-board limits (spec section 2, board-composition rules 2, 4, 5, 6): each test breaks one limit and checks
// what the code does instead.
import { describe, expect, it } from "vitest";
import { CLEAN, crossings, fitsCallback, linkCheck, takeScale } from "@/board/place";
import { capGrowth, PLAN, type Step } from "@/board/plan";
import type { BoardItem } from "@/board/types";

const box = (x: number, y = 0, w = 100, h = 100) => ({ x, y, w, h });
const D = (id: string, b = box(0), more: Partial<BoardItem> = {}): BoardItem => ({ id, kind: "diagram", title: id, box: b, ...more });
const link = (id: string, a: string, b: string): BoardItem => ({ id, kind: "shape", title: `${a} to ${b}`, ends: [a, b] });

describe("linkCheck", () => {
  it("two separate drawings may be linked", () => {
    expect(linkCheck([D("a", box(0)), D("b", box(300))], "a", "b")).toBeNull();
  });

  it("at most 1 link between two drawings, either way round", () => {
    const board = [D("a", box(0)), D("b", box(300)), link("l", "a", "b")];
    expect(linkCheck(board, "a", "b")).toBe("pair");
    expect(linkCheck(board, "b", "a")).toBe("pair");
  });

  it(`at most ${CLEAN.clusterDrawings} drawings in a cluster: a link that would join a fourth is refused`, () => {
    const board = [D("a", box(0)), D("b", box(300)), D("c", box(600)), D("d", box(900)), link("l1", "a", "b"), link("l2", "b", "c")];
    expect(linkCheck(board, "c", "d")).toBe("cluster");
    expect(linkCheck([...board.slice(0, 4), link("l1", "a", "b")], "c", "d")).toBeNull(); // two clusters of 2 and 1+1
    // Two clusters of two would make four: refused.
    expect(linkCheck([...board.slice(0, 4), link("l1", "a", "b"), link("l3", "c", "d")], "b", "c")).toBe("cluster");
  });

  it("an end that is not on the board counts as one drawing", () => {
    expect(linkCheck([D("a", box(0))], "a", "zz")).toBeNull();
  });

  it("a link between two drawings already in the same cluster adds no drawing to it", () => {
    const board = [D("a", box(0)), D("b", box(300)), D("c", box(600, 300)), link("l1", "a", "b"), link("l2", "b", "c")];
    expect(linkCheck(board, "a", "c")).toBeNull();
  });

  it(`a link may cross at most ${CLEAN.crossMax} other drawing`, () => {
    const one = [D("a", box(0)), D("x", box(200)), D("b", box(400))];
    expect(linkCheck(one, "a", "b")).toBeNull();
    const two = [...one.slice(0, 2), D("y", box(400)), D("b", box(600))];
    expect(linkCheck(two, "a", "b")).toBe("crossing");
  });

  it("drawings with no box, arrows and the two ends never count as crossed; an end with no box is not checked", () => {
    const board = [D("a", box(0)), { ...D("x"), box: undefined }, link("l", "x", "y"), D("y", box(200)), D("b", box(400))];
    expect(crossings(box(0), box(400), [box(200)])).toBe(1);
    expect(linkCheck(board, "a", "b")).toBeNull();
    expect(linkCheck([...board, D("q", undefined as never)], "a", "q")).toBeNull();
  });
});

describe("crossings", () => {
  it("counts boxes the straight line between two centres passes through", () => {
    expect(crossings(box(0), box(600), [box(200), box(400), box(200, 400)])).toBe(2);
    expect(crossings(box(0), box(0, 600), [box(0, 200), box(300, 300)])).toBe(1);
    expect(crossings(box(0), box(0), [box(300)])).toBe(0); // no length
  });
});

describe("fitsCallback", () => {
  it(`a callback drawing may take at most ${CLEAN.callbackShare * 100}% of the visible board`, () => {
    const view = { x: 0, y: 0, w: 1000, h: 800 };
    expect(fitsCallback({ w: 400, h: 500 }, view)).toBe(true); // exactly 25%
    expect(fitsCallback({ w: 401, h: 500 }, view)).toBe(false);
  });
});

describe("takeScale (a second take's space budget)", () => {
  const view = { x: 0, y: 0, w: 1000, h: 800 };
  it("a take that fits is drawn as is; a bigger one shrinks to exactly a quarter; never below takeMin", () => {
    expect(takeScale({ w: 400, h: 500 }, view)).toBe(1);
    const k = takeScale({ w: 800, h: 1000 }, view);
    expect(800 * k * 1000 * k).toBeCloseTo(CLEAN.callbackShare * 1000 * 800);
    expect(takeScale({ w: 4000, h: 4000 }, view)).toBe(CLEAN.takeMin);
    expect(takeScale({ w: 0, h: 0 }, view)).toBe(1);
  });
});

describe("capGrowth (never past 8 nodes)", () => {
  const nodes = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `n${from + i}`, label: `thing ${from + i}` }));
  const board: BoardItem[] = [D("d", box(0), { parts: nodes(6) })];

  it("growth that fits is left alone", () => {
    const s: Step[] = [{ do: "add_to", target: { id: "d" }, nodes: nodes(2, 6), edges: [] }];
    expect(capGrowth(s, board)).toEqual(s);
  });

  it("the nodes past 8 become a new diagram, joined to the grown one by one link; arrows go where their ends are", () => {
    const s: Step[] = [{ do: "add_to", target: { id: "d" }, nodes: nodes(4, 6), edges: [{ from: "n5", to: "n6" }, { from: "n7", to: "n8" }, { from: "n8", to: "n9" }, { from: "n6", to: "n8", label: "x" }] }];
    const out = capGrowth(s, board);
    expect(out).toEqual([
      { do: "add_to", target: { id: "d" }, nodes: nodes(2, 6), edges: [{ from: "n5", to: "n6" }] },
      { do: "draw", ref: "@grow1", item: { kind: "diagram", title: "thing 8, thing 9", nodes: nodes(2, 8), edges: [{ from: "n8", to: "n9" }] } },
      { do: "connect", from: { id: "d" }, to: { ref: "@grow1" } },
    ]);
  });

  it("a full diagram: the add_to becomes only the new diagram and its link; nodes already there by label don't count", () => {
    const full: BoardItem[] = [D("d", box(0), { parts: nodes(PLAN.maxNodes) })];
    const out = capGrowth([{ do: "add_to", target: { id: "d" }, nodes: [{ id: "z", label: "thing 0" }, ...nodes(1, 20)], edges: [] }], full);
    expect(out).toEqual([
      { do: "draw", ref: "@grow1", item: { kind: "diagram", title: "thing 20", nodes: nodes(1, 20), edges: [] } },
      { do: "connect", from: { id: "d" }, to: { ref: "@grow1" } },
    ]);
  });

  it("growing a diagram drawn earlier in the same answer counts its nodes; an unknown target is left for the board to refuse", () => {
    const drawn: Step = { do: "draw", ref: "n1", item: { kind: "diagram", title: "T", nodes: nodes(7), edges: [] } };
    const out = capGrowth([drawn, { do: "add_to", target: { ref: "n1" }, nodes: nodes(2, 7), edges: [] }], []);
    expect(out[1]).toEqual({ do: "add_to", target: { ref: "n1" }, nodes: nodes(1, 7), edges: [] });
    expect(out[2]).toMatchObject({ do: "draw", ref: "@grow1" });
    const lost: Step = { do: "add_to", target: { id: "gone" }, nodes: nodes(9), edges: [] };
    expect(capGrowth([lost], [])).toEqual([lost]);
    const growRef: Step = { do: "add_to", target: { ref: "nope" }, nodes: nodes(2), edges: [] };
    expect(capGrowth([growRef], [])).toEqual([growRef]);
  });

  it("a long title for the new diagram is cut", () => {
    const long = Array.from({ length: 10 }, (_, i) => ({ id: `L${i}`, label: `a much longer label ${i}` }));
    const out = capGrowth([{ do: "add_to", target: { id: "d" }, nodes: long, edges: [] }], board);
    const d = out[1] as Extract<Step, { do: "draw" }>;
    expect(d.item.kind === "diagram" && d.item.title.length).toBeLessThanOrEqual(80);
  });
});
