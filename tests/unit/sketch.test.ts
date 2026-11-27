import { describe, expect, it } from "vitest";
import { buildSketch, parsePrim, SKETCH } from "@/library/sketch";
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
    for (const bad of ["star 1 2 3", "circle 1 2", "circle 1 2 x", "circle 1 2 0", `circle ${SKETCH.canvas + SKETCH.slack + 1} 2 3`, "rect 0 0 0 10", "rect 400 400 80 80", "line 5 5 5 5", "path m0 0 l10 10", "path M0 0 A5 5 0 0 1 10 10", "path L0 0", "path M0", "path M0 0 Z 1", "", "bold", `path M0 0 ${"L1 1 ".repeat(200)}`, "path M0 0 L1e3 2"]) expect(parsePrim(bad), bad).toBeNull();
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
    const many = buildSketch("m", Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, label: "l", draw: Array.from({ length: 20 }, () => "circle 50 50 10").join(";") })))!;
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
