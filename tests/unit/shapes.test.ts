import { describe, expect, it } from "vitest";
import { parseDecision } from "@/board/decision";
import { buildShape } from "@/board/tldrawPort";
import { itemKey, itemTitle, type Item } from "@/board/types";
import { renderShape, SHAPE, SHAPE_KINDS, shapeKind } from "@/library/shapes";
import { HAND, handStrokes } from "@/canvas/handwriting/handwriting";

const decide = (item: unknown) => parseDecision(JSON.stringify({ action: "draw", confidence: 0.9, items: [item] }));

describe("plain shapes", () => {
  it.each(SHAPE_KINDS)("%s renders in the house hand: ink strokes, boil variants, no NaN, deterministic", (kind) => {
    const a = renderShape(kind);
    expect(a.svg).toContain("data-stroke");
    expect(a.svg).toContain('data-boil="3"');
    expect(a.svg).not.toContain("NaN");
    expect(a.svg).toContain(`aria-label="${kind}"`);
    expect(a.w).toBeGreaterThan(0);
    expect(a.h).toBeGreaterThan(0);
    expect(renderShape(kind)).toEqual(a);
  });

  it("a circle is round and a square is square, never a rounded box", () => {
    const c = renderShape("circle"), s = renderShape("square"), r = renderShape("rectangle");
    expect(c.w).toBe(c.h);
    expect(s.w).toBe(s.h);
    expect(r.w).toBeGreaterThan(r.h);
    for (const x of [c, s, r]) expect(x.svg).not.toMatch(/\brx=/);
    expect(c.svg).not.toEqual(s.svg);
  });

  it("a label is written under the shape and makes room for itself", () => {
    const plain = renderShape("square"), named = renderShape("square", "  Input  ");
    expect(named.h).toBeGreaterThan(plain.h);
    expect(named.svg).toContain('aria-label="square: Input"');
    const long = renderShape("line", "a very long label that is wider than the line itself");
    expect(long.w).toBeGreaterThan(renderShape("line").w);
    expect(renderShape("star", '<b>"x"</b>').svg).not.toContain("<b>");
  });

  it("the box is wide enough for every letter of a wide label (the svg clips anything past its edge)", () => {
    for (const label of ["WWWWWWWWWW", "MMMM mmmm", "HTTPS API GATEWAY", "roof"]) {
      const ink = handStrokes(label, { fontPx: SHAPE.label, seed: "x" }).width + 2 * HAND.padLeft * SHAPE.label;
      for (const kind of SHAPE_KINDS) expect(renderShape(kind, label).w, `${kind} ${label}`).toBeGreaterThanOrEqual(ink + 2 * SHAPE.pad);
    }
  });

  it("words that are JavaScript object keys are not shapes", () => {
    for (const w of ["constructor", "__proto__", "Constructor"]) expect(shapeKind(w), w).toBeNull();
  });

  it("knows shape words and plain synonyms, and nothing else", () => {
    expect(shapeKind(" Circle ")).toBe("circle");
    expect(shapeKind("oval")).toBe("ellipse");
    expect(shapeKind("box")).toBe("rectangle");
    expect(shapeKind("rhombus")).toBe("diamond");
    expect(shapeKind("book")).toBeNull();
    expect(shapeKind("")).toBeNull();
    expect(shapeKind(3)).toBeNull();
  });
});

describe("shape items from the model", () => {
  it("draws the named shape with its label, colour and a title", () => {
    expect(decide({ kind: "shape", shape: "Circle" }).items).toEqual([{ kind: "shape", shape: "circle", title: "circle" }]);
    expect(decide({ kind: "shape", shape: "square", label: "Input", color: "blue" }).items).toEqual([{ kind: "shape", shape: "square", title: "Input", label: "Input", color: "blue" }]);
    expect(decide({ kind: "shape", shape: "oval", title: "Egg", color: "ink" }).items).toEqual([{ kind: "shape", shape: "ellipse", title: "Egg" }]);
  });

  it("an unknown shape word is not drawn as some other shape; a bad label or colour is dropped, not the shape", () => {
    expect(decide({ kind: "shape", shape: "book" }).action).toBe("none");
    expect(decide({ kind: "shape" }).action).toBe("none");
    expect(decide({ kind: "shape", shape: "star", label: "x".repeat(200), color: "glitter" }).items).toEqual([{ kind: "shape", shape: "star", title: "star" }]);
  });

  it("two of the same shape with the same label are one drawing; a different label is another", () => {
    const a: Item = { kind: "shape", shape: "circle", title: "A", label: "Sun" };
    expect(itemKey(a)).toBe(itemKey({ ...a, title: "other", label: "sun!" }));
    expect(itemKey(a)).not.toBe(itemKey({ ...a, label: "Moon" }));
    expect(itemKey({ kind: "shape", shape: "circle", title: "circle" })).toBe("shape:circle:");
    expect(itemTitle(a)).toBe("A");
  });

  it("becomes a freeform shape on the board, with its meaning colour", () => {
    const b = buildShape({ kind: "shape", shape: "triangle", title: "Tri", label: "Roof", color: "red" }, "s1")!;
    expect(b.type).toBe("chalk-freeform");
    expect(b.props.svg).toContain("triangle: Roof");
    expect(b).toMatchObject({ w: b.props.w, h: b.props.h, tone: "red" });
    expect(buildShape({ kind: "shape", shape: "circle", title: "circle" }, "s2")!.tone).toBeUndefined();
  });
});

describe("draw requests the model answers in the wrong shape", () => {
  const raw = (o: unknown) => parseDecision(JSON.stringify(o));

  it("a drawing put inside an order op is drawn (seen live: 'draw a triangle with roof under it')", () => {
    const d = raw({ action: "command", confidence: 0.9, ops: [{ op: "draw", items: [{ kind: "shape", shape: "triangle", label: "roof", title: "Triangle" }] }] });
    expect(d).toEqual({ action: "draw", confidence: 0.9, items: [{ kind: "shape", shape: "triangle", title: "Triangle", label: "roof" }] });
  });

  it("keeps real orders next to the lifted drawing, and a nested draw with nothing valid is nothing", () => {
    const board = [{ id: "shape:x", kind: "note" as const, title: "X" }];
    const d = parseDecision(JSON.stringify({ action: "command", confidence: 0.9, ops: [{ op: "zoom_in" }, { op: "draw", items: [{ kind: "shape", shape: "circle" }] }] }), board);
    expect(d).toMatchObject({ action: "draw", items: [{ kind: "shape", shape: "circle" }], ops: [{ op: "zoom_in" }] });
    expect(raw({ action: "command", confidence: 0.9, ops: [{ op: "draw", items: [{ kind: "shape", shape: "book" }] }] }).action).toBe("none");
    expect(raw({ action: "command", confidence: 0.9, ops: [{ op: "draw", items: "x" }, null, 3] }).action).toBe("none");
  });

  it("a doodle that doesn't exist but has an icon is drawn as that one picture (seen live: 'draw a book')", () => {
    const d = raw({ action: "draw", confidence: 0.9, items: [{ kind: "doodle", doodle: "book", title: "Book" }] });
    expect(d.items).toEqual([{ kind: "diagram", title: "Book", nodes: [{ id: "a", label: "book", icon: "book" }], edges: [] }]);
    const b = buildShape(d.items[0]!, "s1")!;
    expect(b.type).toBe("chalk-freeform");
    expect(b.props.svg).toContain("data-stroke");
    expect(b.props.svg).not.toContain("NaN");
    expect(b.w).toBeGreaterThan(0);
    expect(raw({ action: "draw", confidence: 0.9, items: [{ kind: "doodle", doodle: "book" }] }).items[0]).toMatchObject({ title: "book" });
    expect(raw({ action: "draw", confidence: 0.9, items: [{ kind: "doodle", doodle: "spaceship-zz" }] }).action).toBe("none");
  });
});
