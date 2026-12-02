import { describe, expect, it } from "vitest";
import { buildSketch, HIDES, parsePrim, partName, SKETCH } from "@/library/sketch";
import { renderDoodleData } from "@/library/doodles/engine";
import { parsePlan } from "@/board/plan";
import { itemKey, ITEM_KINDS } from "@/board/types";
import { agentPrompt, agentTools } from "@/board/tools";

const ROCKET = [
  { id: "body", label: "rocket", draw: "path M200 30 Q240 80 240 150 L240 300 L160 300 L160 150 Q160 80 200 30 Z bold" },
  { id: "tank", label: "fuel tank", draw: "rect 170 160 60 110", fill: "amber" },
  { id: "nozzle", label: "nozzle", draw: "path M170 300 L150 350 L250 350 L230 300 Z", fill: "red" },
];

describe("parsePrim", () => {
  it("reads every primitive, long or short name, with a weight; closed shapes take the part's fill", () => {
    expect(parsePrim("circle 10 20 5")).toEqual(["c", 10, 20, 5]);
    expect(parsePrim("c 10 20 5 bold", "red")).toEqual(["c", 10, 20, 5, { w: "bold", f: "red" }]);
    expect(parsePrim("ellipse 1 2 3 4 thin")).toEqual(["e", 1, 2, 3, 4, { w: "thin" }]);
    expect(parsePrim("rect 0 0 10 10", "blue")).toEqual(["r", 0, 0, 10, 10, { f: "blue" }]);
    expect(parsePrim("line 0 0 10 10", "blue")).toEqual(["l", 0, 0, 10, 10]); // a line is not filled
    expect(parsePrim("path M0 0 L10,10 Z", "green")).toEqual(["p", "M0 0 L10 10 Z", { f: "green" }]);
    expect(parsePrim("p M0 0 Q5 5 10 0")).toEqual(["p", "M0 0 Q5 5 10 0"]); // open path: no fill even with one
  });
  it("trailing flags in any order: 'fill' uses the part's fill, a colour fills that primitive, weights still work (seen live: 'rect ... fill')", () => {
    expect(parsePrim("rect 180 160 40 200 fill")).toEqual(["r", 180, 160, 40, 200]);
    expect(parsePrim("rect 180 160 40 200 fill", "amber")).toEqual(["r", 180, 160, 40, 200, { f: "amber" }]);
    expect(parsePrim("circle 5 5 3 blue bold")).toEqual(["c", 5, 5, 3, { w: "bold", f: "blue" }]);
    expect(parsePrim("path M0 0 L10 10 Z filled thin", "red")).toEqual(["p", "M0 0 L10 10 Z", { w: "thin", f: "red" }]);
    expect(parsePrim("line 0 0 10 10 red")).toEqual(["l", 0, 0, 10, 10]); // a line still takes no fill
    expect(parsePrim("circle 5 5 3 sparkly")).toBeNull();
  });
  it("drops anything off-spec: unknown op, wrong count, not a number, out of the canvas, zero size, relative or arc paths", () => {
    for (const bad of ["star 1 2 3", "circle 1 2", "circle 1 2 x", "circle cx 1 cy 2", "circle q 1 2 3", "rect wide 0 0 10 10", "circle 1 2 0", `circle ${SKETCH.canvas + SKETCH.slack + 1} 2 3`, "rect 0 0 0 10", "rect 400 400 80 80", "line 5 5 5 5", "path m0 0 l10 10", "path M0 0 A5 5 0 0 1 10 10", "path L0 0", "path M0", "path M0 0 Z 1", "", "bold", `path M0 0 ${"L1 1 ".repeat(200)}`, "path M0 0 L1e3 2"]) expect(parsePrim(bad), bad).toBeNull();
  });
});

describe("numbers named the SVG way (seen live 2026-12-01: a bicycle's wheels as 'circle cx 120 cy 280 r 60' were dropped)", () => {
  it("drops the names, keeps the numbers in order, any case, with = or :", () => {
    expect(parsePrim("circle cx 120 cy 280 r 60 bold")).toEqual(["c", 120, 280, 60, { w: "bold" }]);
    expect(parsePrim("circle cx=120 cy=280 r=60")).toEqual(["c", 120, 280, 60]);
    expect(parsePrim("ellipse CX:200 CY:200 RX:100 RY:50")).toEqual(["e", 200, 200, 100, 50]);
    expect(parsePrim("rect x 10 y 20 width 30 height 40")).toEqual(["r", 10, 20, 30, 40]);
    expect(parsePrim("rect x=10 y=20 w=30 h=40")).toEqual(["r", 10, 20, 30, 40]);
    expect(parsePrim("line x1 0 y1 0 x2 10 y2 10")).toEqual(["l", 0, 0, 10, 10]);
    expect(parsePrim("rect x 0 0 10 10")).toEqual(["r", 0, 0, 10, 10]); // a bare name with its number after it
    // A path's letters are its commands: never stripped.
    expect(parsePrim("path M0 0 L10 10")).toEqual(["p", "M0 0 L10 10"]);
  });
  it("the bicycle the model sent now has both wheels", () => {
    const d = buildSketch("Bicycle", [{ id: "wheel1", label: "two wheels", draw: "circle cx 120 cy 280 r 60 bold" }, { id: "wheel2", label: "two wheels", draw: "circle cx 280 cy 280 r 60 bold" }, { id: "frame", label: "frame", draw: "path M120 280 L200 200 L280 280 Z bold" }])!;
    expect(d.parts.map((p) => [p.id, p.label, p.draw.length])).toEqual([["wheel1", "wheels", 2], ["frame", "frame", 1]]);
  });
});

describe("part names and repeated parts", () => {
  it("a count or an article in front goes; the rest of the name stays", () => {
    expect(["four sails", "Two wheels", "the six strings", "a lid", "3 pedals", "tall tower", "two", "One-way valve", "  four  sails "].map(partName)).toEqual(["sails", "wheels", "strings", "lid", "pedals", "tall tower", "two", "One-way valve", "sails"]);
  });
  it("parts with the same name (any case) are one part: drawn together, labelled once, under the first id", () => {
    const d = buildSketch("Drone", [
      { id: "p1", label: "Propellers", draw: "circle 50 50 20" }, { id: "body", label: "body", draw: "rect 150 150 100 100" },
      { id: "p2", label: "propellers", draw: "circle 350 50 20" }, { id: "p3", label: "four propellers", draw: "circle 50 350 20" },
    ])!;
    expect(d.parts.map((p) => [p.id, p.label, p.draw.length])).toEqual([["p1", "Propellers", 3], ["body", "body", 1]]);
    expect(renderDoodleData(d, { seed: "x", labels: true }).svg.match(/data-label="[^"]*propellers"/gi)).toHaveLength(1); // the word written once
  });
});

describe("a fill never hides an earlier part (seen live 2026-12-01: Saturn's filled ring covered the planet)", () => {
  it("a later shape whose fill would cover half or more of an earlier part is drawn as an outline; its weight stays", () => {
    const d = buildSketch("Saturn", [{ id: "body", label: "Saturn", draw: "circle 200 200 80 bold", fill: "amber" }, { id: "rings", label: "rings", draw: "ellipse 200 200 160 50 bold", fill: "amber" }])!;
    expect(d.parts[0]!.draw[0]).toEqual(["c", expect.any(Number), expect.any(Number), expect.any(Number), { w: "bold", f: "amber" }]);
    expect(d.parts[1]!.draw[0]).toEqual(["e", expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number), { w: "bold" }]);
    // No weight: no style left at all.
    const plain = buildSketch("x", [{ id: "a", label: "a", draw: "rect 100 100 100 100" }, { id: "b", label: "b", draw: "rect 90 90 120 120", fill: "red" }])!;
    expect(plain.parts[1]!.draw[0]).toHaveLength(5);
  });
  it("a fill that covers less than HIDES of every earlier part keeps its colour (a basket under ropes, a lamp on a tower)", () => {
    const d = buildSketch("Lighthouse", [{ id: "tower", label: "tower", draw: "rect 160 100 80 280" }, { id: "lamp", label: "lamp", draw: "rect 170 60 60 50", fill: "amber" }, { id: "basket", label: "basket", draw: "rect 0 0 10 10 thin", fill: "red" }])!;
    expect(HIDES).toBe(0.5);
    expect(d.parts[1]!.draw[0]!.at(-1)).toEqual({ f: "amber" });
    expect(d.parts[2]!.draw[0]!.at(-1)).toEqual({ w: "thin", f: "red" });
  });
});

describe("buildSketch", () => {
  it("trims to its ink, scales the longer side to SKETCH.size with a pad, and keeps parts in order", () => {
    const d = buildSketch("Early rocket", ROCKET)!;
    expect(d.parts.map((p) => p.id)).toEqual(["body", "tank", "nozzle"]);
    expect(d.id).toBe("sketch-early_rocket");
    expect(Math.max(d.w, d.h)).toBe(SKETCH.size + 2 * SKETCH.pad);
    expect(d.parts[1]!.draw[0]).toEqual(["r", expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number), { f: "amber" }]);
  });
  it("drops bad primitives and empty parts, makes ids unique and safe, cuts labels, caps parts and primitives", () => {
    const d = buildSketch("x", [
      { id: "A Part!", label: "", draw: "circle 50 50 20; nonsense; line 0 0 10 10" },
      { id: "a part", label: "y".repeat(80), draw: "circle 100 100 10" },
      { id: "", label: "nothing", draw: "nonsense" },
      { id: "", label: "z", draw: "circle 10 10 5" },
    ])!;
    expect(d.parts.map((p) => p.id)).toEqual(["a_part", "a_part_2", "part"]);
    expect(d.parts[0]!.label).toBe("a part");
    expect(d.parts[0]!.draw).toHaveLength(2);
    expect(d.parts[1]!.label).toHaveLength(SKETCH.maxLabel);
    const many = buildSketch("m", Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, label: `l${i}`, draw: Array.from({ length: 20 }, () => "circle 50 50 10").join(";") })))!;
    expect(many.parts).toHaveLength(Math.min(SKETCH.maxParts, Math.ceil(SKETCH.maxTotal / SKETCH.maxPrims)));
    expect(many.parts.every((p) => p.draw.length <= SKETCH.maxPrims)).toBe(true);
    expect(many.parts.reduce((n, p) => n + p.draw.length, 0)).toBeLessThanOrEqual(SKETCH.maxTotal);
    expect(buildSketch("none", [{ id: "a", label: "b", draw: "x" }])).toBeNull();
    expect(buildSketch("none", [])).toBeNull();
  });
  it("an ellipse is measured by both radii and moved with the rest", () => {
    const d = buildSketch("eye", [{ id: "eye", label: "eye", draw: "ellipse 200 200 100 50" }])!;
    expect([d.w, d.h]).toEqual([SKETCH.size + 2 * SKETCH.pad, SKETCH.size / 2 + 2 * SKETCH.pad]);
    expect(d.parts[0]!.draw[0]).toEqual(["e", SKETCH.pad + SKETCH.size / 2, SKETCH.pad + SKETCH.size / 4, SKETCH.size / 2, SKETCH.size / 4]);
  });
  it("a dot is scaled at most 3x; a huge drawing at least by half", () => {
    const dot = buildSketch("dot", [{ id: "a", label: "a", draw: "circle 200 200 2" }])!;
    expect(dot.w).toBe(Math.ceil(4 * 3 + 2 * SKETCH.pad));
    const big = buildSketch("big", [{ id: "a", label: "a", draw: "line -40 -40 440 440" }])!;
    expect(big.w).toBe(Math.ceil(480 * 0.75 + 2 * SKETCH.pad));
  });
  it("renders through the doodle engine: house strokes, every part, labels, no NaN, the same every time", () => {
    const d = buildSketch("Early rocket", ROCKET)!;
    const a = renderDoodleData(d, { seed: "s", labels: true }), b = renderDoodleData(d, { seed: "s", labels: true });
    expect(a.svg).toBe(b.svg);
    expect(a.svg).toContain("data-stroke");
    for (const id of ["body", "tank", "nozzle"]) expect(a.svg).toContain(`data-part="${id}"`);
    expect(a.svg).toContain('data-label="tank"');
    expect(a.svg).not.toMatch(/NaN|undefined/);
    expect(a.parts.map((p) => p.label)).toEqual(["rocket", "fuel tank", "nozzle"]);
  });
});

describe("draw_sketch in a plan", () => {
  it("becomes a sketch drawing; a sketch with nothing that checks out is dropped; placement works like any drawing", () => {
    const p = parsePlan([{ name: "draw_sketch", args: { ref: "r1", title: "Early rocket", parts: ROCKET } }, { name: "draw_sketch", args: { title: "bad", parts: [{ id: "a", label: "b", draw: "nope" }] } }, { name: "draw_shape", args: { shape: "circle", at: { relation: "right_of", of: "r1" } } }], []);
    expect(p.steps).toHaveLength(2);
    expect(p.steps[0]).toMatchObject({ do: "draw", ref: "r1", item: { kind: "sketch", title: "Early rocket" } });
    expect(p.steps[1]).toMatchObject({ at: { relation: "right_of", of: { ref: "r1" } } });
    expect(parsePlan([{ name: "draw_sketch", args: { title: "t", parts: ["junk", { id: 3 }, ROCKET[0]] } }], []).steps).toHaveLength(1);
    expect(parsePlan([{ name: "draw_sketch", args: { title: "", parts: ROCKET } }], []).steps).toHaveLength(0);
  });
  it("is a drawing kind with its own repeat key, and the model is told how to draw one", () => {
    expect(ITEM_KINDS).toContain("sketch");
    const d = buildSketch("Early rocket", ROCKET)!;
    expect(itemKey({ kind: "sketch", title: "Early Rocket!", sketch: d })).toBe("sketch:early rocket");
    expect(agentTools().map((t) => t.name)).toContain("draw_sketch");
    expect(agentPrompt()).toContain("draw_sketch{title:\"Hot-air balloon\"");
  });
});
