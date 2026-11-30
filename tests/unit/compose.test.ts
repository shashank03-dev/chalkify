import { describe, expect, it } from "vitest";
import { arrowRoom, COMPOSE, connector, exitPoint, growDiagram, OR_LINK, orLink, placeRect } from "@/board/compose";
import { dashPaths } from "@/library/design";
import { text } from "@/library/svg";
import { handStrokes } from "@/canvas/handwriting/handwriting";
import { FLOW, flowOrder, flowSvg, MOVES, moveTiming } from "@/canvas/animation/meaning";

const OF = { x: 100, y: 100, w: 200, h: 100 };

describe("placeRect", () => {
  it("inside: scaled to fit, centred, keeping proportions; a round drawing has less room inside", () => {
    const box = placeRect({ w: 100, h: 100 }, OF, "inside");
    expect(box).toEqual({ x: 200 - 39, y: 150 - 39, w: 78, h: 78 });
    expect(placeRect({ w: 100, h: 100 }, OF, "inside", true).w).toBeCloseTo(100 * COMPOSE.innerRound);
    const sq = placeRect({ w: 272, h: 272 }, { x: 0, y: 0, w: 272, h: 272 }, "inside", true);
    // A square inside a circle of the same box: its corners stay inside the circle (half diagonal < radius).
    expect(Math.hypot(sq.w / 2, sq.h / 2)).toBeLessThan(272 / 2);
  });

  it("around: big enough to enclose, past the sides for a box, past the corners for a round outline", () => {
    const box = placeRect({ w: 100, h: 100 }, OF, "around");
    expect(box.w).toBeCloseTo(200 * COMPOSE.around);
    expect(box.x + box.w / 2).toBe(200);
    const ring = placeRect({ w: 100, h: 100 }, OF, "around", false, true);
    expect(ring.w).toBeCloseTo(Math.hypot(200, 100) * COMPOSE.around);
  });

  it("beside, above and below keep the size and centre on that side; a zero size is treated as 1", () => {
    expect(placeRect({ w: 50, h: 20 }, OF, "left_of")).toEqual({ x: 100 - COMPOSE.gap - 50, y: 140, w: 50, h: 20 });
    expect(placeRect({ w: 50, h: 20 }, OF, "right_of")).toEqual({ x: 300 + COMPOSE.gap, y: 140, w: 50, h: 20 });
    expect(placeRect({ w: 50, h: 20 }, OF, "above")).toEqual({ x: 175, y: 100 - COMPOSE.gap - 20, w: 50, h: 20 });
    expect(placeRect({ w: 50, h: 20 }, OF, "below")).toEqual({ x: 175, y: 200 + COMPOSE.gap, w: 50, h: 20 });
    expect(placeRect({ w: 0, h: 0 }, OF, "below").w).toBe(1);
  });
});

describe("growDiagram", () => {
  const old = { nodes: [{ id: "a", label: "app" }, { id: "s", label: "server" }], edges: [{ from: "a", to: "s" }] };

  it("adds new nodes and arrows (arrows may join old nodes), and says which parts are new", () => {
    expect(growDiagram(old, [{ id: "d", label: "database" }], [{ from: "s", to: "d", label: "checks" }])).toEqual({
      nodes: [...old.nodes, { id: "d", label: "database" }],
      edges: [...old.edges, { from: "s", to: "d", label: "checks" }],
      added: { nodes: ["d"], edges: [{ from: "s", to: "d", label: "checks" }] },
    });
  });

  it("the same node again is not added; a taken id gets a fresh one and its arrows follow; a known label joins the old node", () => {
    const g = growDiagram(old, [{ id: "s", label: "Server" }, { id: "a", label: "phone" }, { id: "x", label: "APP" }], [{ from: "a", to: "s" }, { from: "x", to: "s", label: "again" }, { from: "s", to: "a" }])!;
    expect(g.added.nodes).toEqual(["a2"]);
    expect(g.nodes.at(-1)).toEqual({ id: "a2", label: "phone" });
    // a->s now means phone -> server; x is the old "app" node, so x->s is the existing app->server arrow (with a label: a new arrow).
    expect(g.added.edges).toEqual([{ from: "a2", to: "s" }, { from: "a", to: "s", label: "again" }, { from: "s", to: "a2" }].filter((e) => !(e.from === "a" && e.to === "s" && !e.label)).slice(0, 2).concat([{ from: "s", to: "a2" }]).filter((e, i, all) => all.findIndex((y) => y.from === e.from && y.to === e.to) === i).filter((e) => !(e.from === "a" && e.to === "s")));
    expect(growDiagram({ nodes: [{ id: "a", label: "x" }, { id: "a2", label: "y" }], edges: [] }, [{ id: "a", label: "z" }], [])!.added.nodes).toEqual(["a3"]);
  });

  it("drops arrows to unknown nodes, to themselves and repeats; nothing new is null; a full diagram takes no more nodes", () => {
    expect(growDiagram(old, [], [{ from: "a", to: "zz" }, { from: "a", to: "a" }, { from: "a", to: "s" }])).toBeNull();
    expect(growDiagram(old, [{ id: "n", label: "new" }], [], 2)).toBeNull();
    expect(growDiagram(old, [], [{ from: "s", to: "a" }, { from: "s", to: "a" }])!.added.edges).toEqual([{ from: "s", to: "a" }]);
  });
});

describe("connector and exitPoint", () => {
  it("the label sits above a level arrow, centred; beside a steep one; never on either end", () => {
    const level = connector({ x: 0, y: 0, w: 100, h: 100 }, { x: 400, y: 20, w: 100, h: 100 }, "HTTPS")!;
    const [p, q] = level.points as [{ x: number; y: number }, { x: number; y: number }];
    expect(level.svg).toContain(text((p.x + q.x) / 2, (p.y + q.y) / 2 - 14, "HTTPS", 18, "middle"));
    const steep = connector({ x: 0, y: 0, w: 100, h: 100 }, { x: 20, y: 400, w: 100, h: 100 }, "SQL")!;
    const [s, e] = steep.points as [{ x: number; y: number }, { x: number; y: number }];
    expect(steep.svg).toContain(text((s.x + e.x) / 2 + 14, (s.y + e.y) / 2 + 6, "SQL", 18, "start"));
  });

  it("arrowRoom: a short arrow still has room for its head; a long label needs a longer arrow", () => {
    expect(arrowRoom()).toBe(COMPOSE.minArrow);
    expect(arrowRoom("  ")).toBe(COMPOSE.minArrow);
    expect(arrowRoom("goes through the load balancer")).toBe(30 * COMPOSE.letterPx + 40);
  });

  it("leaves each box towards the other, with a gap", () => {
    expect(exitPoint({ x: 0, y: 0, w: 100, h: 100 }, { x: 500, y: 50 })).toEqual({ x: 110, y: 50 });
    expect(exitPoint({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: -400 }, 0)).toEqual({ x: 50, y: 0 });
    expect(exitPoint({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 50 }, 0)).toEqual({ x: 50, y: 50 }); // centre: nowhere to go
  });

  it("an arrow between two drawings in the house hand, its box and its path; none when they overlap", () => {
    const c = connector({ x: 0, y: 0, w: 100, h: 100 }, { x: 400, y: 0, w: 100, h: 100 }, " sends ")!;
    expect(c.svg).toContain("data-stroke");
    expect(c.svg).toContain('aria-label="arrow: sends"');
    expect(c.svg).not.toContain("NaN");
    // From 10 px off one drawing to 10 px off the other, level; the box reaches up past the pad to hold the label.
    const [s0, e0] = c.points as [{ x: number; y: number }, { x: number; y: number }];
    expect([s0.x + c.x, e0.x + c.x, s0.y + c.y, e0.y]).toEqual([110, 390, 50, s0.y]);
    expect(c.x).toBe(70);
    expect(c.y).toBeLessThan(10);
    expect(c.w).toBe(360);
    const plain = connector({ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 300, w: 100, h: 100 })!;
    expect(plain.svg).toContain('aria-label="arrow"');
    expect(plain.w).toBe(80); // a steep arrow with no label: just the pad either side
    // A steep arrow's label is written beside it: the box widens to hold every letter (the svg clips the rest).
    const steep = connector({ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 300, w: 100, h: 100 }, "sends the request")!;
    expect(steep.w).toBeGreaterThan(40 + 14 + handStrokes("sends the request", { fontPx: 18, seed: "w" }).width);
    expect(steep.x).toBe(plain.x);
    expect(connector({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 50, w: 100, h: 100 })).toBeNull();
  });
});

describe("meaning motion", () => {
  const e = (from: string, to: string) => ({ from, to, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] });

  it("flowOrder: from the starts outwards, a cycle from its first arrow, every arrow once", () => {
    const order = flowOrder([e("b", "c"), e("a", "b"), e("c", "d"), e("x", "y"), e("y", "x")]);
    expect(order.map((x) => `${x.from}${x.to}`)).toEqual(["ab", "bc", "cd", "xy", "yx"]);
    expect(flowOrder([e("p", "q"), e("q", "r"), e("r", "p")]).map((x) => x.from)).toEqual(["p", "q", "r"]);
    expect(flowOrder([e("a", "b"), e("c", "b")]).map((x) => x.from)).toEqual(["a", "c"]);
    expect(flowOrder([])).toEqual([]);
  });

  it("flowSvg: one stepped dot per arrow, played twice; nothing without an arrow to travel", () => {
    const f = flowSvg([e("a", "b"), e("b", "c")], 300, 200, "#E5484D")!;
    expect(f.ms).toBe(2 * 2 * FLOW.framesPerEdge * 100);
    expect(f.svg.match(/<circle/g)).toHaveLength(4);
    expect(f.svg).toContain('calcMode="discrete"');
    expect(f.svg).toContain('begin="600ms"');
    expect(flowSvg([{ from: "a", to: "b", points: [{ x: 1, y: 1 }] }], 10, 10, "red")).toBeNull();
  });

  it("moves are whole-frame steps", () => {
    expect(moveTiming("spin")).toEqual({ duration: MOVES.spin.frames * 100, iterations: 2, easing: "steps(12, jump-end)" });
    for (const m of ["pulse", "shake", "spin", "grow"] as const) expect(MOVES[m].keyframes.length).toBeGreaterThanOrEqual(2);
  });
});

describe("orLink (second take)", () => {
  it("one big handwritten 'or' in grey, centred in the gap between the two drawings; no line, no head", () => {
    const l = orLink({ x: 0, y: 0, w: 100, h: 100 }, { x: 300, y: 0, w: 100, h: 100 })!;
    expect(l.svg).toContain('aria-label="or"');
    expect(l.svg).toContain(OR_LINK.color);
    expect(l.svg).not.toContain("NaN");
    expect(l.svg).not.toContain("data-stroke"); // no curve: only the word's strokes are drawn
    expect(l.x + l.w / 2).toBeCloseTo(200); // centred between the facing edges (100 and 300)
    expect(l.y + l.h / 2).toBeCloseTo(50);
    expect(l.w).toBeLessThan(200); // fits in the gap
    // The gap's two edge points, so it follows the drawings like any link.
    expect(l.points.map((p) => [Math.round(p.x + l.x), Math.round(p.y + l.y)])).toEqual([[110, 50], [290, 50]]); // the facing edges, less the usual link margin
  });

  it("works above, below and to the left; deterministic; none when the two touch", () => {
    const below = orLink({ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 300, w: 100, h: 100 })!;
    expect(below.y + below.h / 2).toBeCloseTo(200);
    const left = orLink({ x: 300, y: 0, w: 100, h: 100 }, { x: 0, y: 0, w: 100, h: 100 })!;
    expect(left.x + left.w / 2).toBeCloseTo(200);
    expect(orLink({ x: 0, y: 0, w: 100, h: 100 }, { x: 300, y: 0, w: 100, h: 100 })!.svg).toBe(orLink({ x: 0, y: 0, w: 100, h: 100 }, { x: 300, y: 0, w: 100, h: 100 })!.svg);
    expect(orLink({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 0, w: 100, h: 100 })).toBeNull();
  });

  it("null when the drawings overlap", () => {
    expect(orLink({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 0, w: 100, h: 100 })).toBeNull();
  });
});

describe("dashPaths", () => {
  it("cuts a line into dashes along it; nothing for no points; a short line is one dash", () => {
    expect(dashPaths([{ x: 0, y: 0 }, { x: 100, y: 0 }], 20, 10)).toEqual(["M0.0 0.0 L20.0 0.0", "M30.0 0.0 L50.0 0.0", "M60.0 0.0 L80.0 0.0", "M90.0 0.0 L100.0 0.0"]);
    expect(dashPaths([], 20, 10)).toEqual([]);
    expect(dashPaths([{ x: 0, y: 0 }, { x: 5, y: 0 }], 20, 10)).toEqual(["M0.0 0.0 L5.0 0.0"]);
  });
});
