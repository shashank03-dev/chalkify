import { describe, expect, it } from "vitest";
import { CODE_INK, CODE_LOOK, codeLayout, codeLine, codeMarkup, codeParts, codeSvg, framePartsIn, linePart, NOW_PART, SAY_PART, textW, viewSize, viewSvg, wrapWords } from "@/library/code";
import { cleanTrace, partOf, statesOf, type CodeData, type Trace, type View, type ViewValue } from "@/board/trace";
import { BOIL } from "@/canvas/animation/motion";

const LINES = ["s = []", "s.append(3)", "s.append(5)", "", "s.pop()"];
const CARD: CodeData = { title: "Stack", language: "Python", lines: LINES, notes: [{ line: 2, text: "push 3" }] };
const st = (line: number, say: string, set: unknown[]) => ({ line, say, set });
const TRACE = cleanTrace({
  input: "push 3, push 5, pop", result: "3 is left", views: [{ id: "s", kind: "stack", label: "s" }],
  steps: [st(1, "empty", [{ view: "s", items: [] }]), st(2, "3 on top", [{ view: "s", items: [3] }]), st(3, "5 on top", [{ view: "s", items: [3, 5] }]), st(5, "5 off", [{ view: "s", items: [3] }])],
}, LINES)!;
const RUN: CodeData = { ...CARD, trace: TRACE };

/** Ids of the [data-part] groups in markup, in order, once each. */
const parts = (svg: string) => [...new Set([...svg.matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]!))];
const clean = (svg: string) => {
  expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  return svg;
};
const V = (o: Partial<ViewValue>): ViewValue => ({ items: [], pairs: [], edges: [], marks: [], ...o });

describe("measuring handwriting", () => {
  it("measures words like the handwriting lays them out, and wraps them to a width", () => {
    expect(textW("", 20)).toBe(0);
    expect(textW("ab cd", 20)).toBeGreaterThan(textW("abcd", 20));
    expect(wrapWords("one two three four", 20, textW("three four", 20))).toEqual(["one two", "three four"]);
    expect(wrapWords("a supercalifragilistic b", 20, 30)).toEqual(["a", "supercalifragilistic", "b"]);
    expect(wrapWords("", 20, 100)).toEqual([]);
  });
});

describe("a line of code", () => {
  it("puts every character in its own column, so indentation and dots line up; blank draws nothing", () => {
    expect(codeLine(0, 20, "")).toBe("");
    expect(codeLine(0, 20, "    ")).toBe("");
    const a = codeLine(0, 20, "s.pop()"), b = codeLine(0, 20, "s.pop()");
    expect(a).toBe(b); // deterministic
    expect(clean(a)).toContain('data-label="s.pop()"');
    // One stroke group per written character at least: the dot is written, not lost.
    expect((a.match(/<path /g) ?? []).length).toBeGreaterThan(6);
    expect(codeLine(0, 20, "<a & b>", 18, CODE_INK.now)).toContain('data-label="&lt;a &amp; b&gt;"');
    expect(codeLine(0, 20, "x", 18, CODE_INK.now)).toContain(CODE_INK.now);
  });
});

describe("the code card", () => {
  it("is laid out from the code alone: title, card, a row per line, notes beside, room for the run arrow", () => {
    const l = codeLayout(CARD);
    expect(l.card.x).toBe(CODE_LOOK.pad + CODE_LOOK.arrow);
    expect(l.lines).toHaveLength(5);
    expect(l.lines[1]!.y - l.lines[0]!.y).toBe(CODE_LOOK.lineH);
    expect(l.noteX).toBeGreaterThan(l.card.x + l.card.w);
    expect(l.w).toBeGreaterThan(l.noteX);
    expect(l.panel).toBeNull();
    expect(l.caption).toBeNull();
    // A long line makes the card wider; a long title too.
    expect(codeLayout({ ...CARD, lines: ["x".repeat(80)] }).card.w).toBeGreaterThan(l.card.w);
    expect(codeLayout({ ...CARD, title: "A very long title for a short program indeed", notes: [], language: "" }).w).toBeGreaterThan(codeLayout({ ...CARD, notes: [], language: "" }).w);
  });

  it("draws the title, language, line numbers, each non-blank line as a part, and the notes", () => {
    const svg = clean(codeMarkup(CARD, null, 1));
    expect(parts(svg)).toEqual(["l1", "l2", "l3", "l5"]);
    expect(svg).toContain('data-label="Python"');
    expect(svg).toContain('data-label="← push 3"');
    expect(svg).toContain(CODE_INK.note);
    expect(svg).not.toContain(BOIL.group);
    expect(clean(codeMarkup({ ...CARD, language: "", notes: [] }, null, 1))).not.toContain('data-label="Python"');
  });

  it("boils on the board (every variant) and is one variant for exports", () => {
    expect(codeMarkup(CARD, null)).toContain(`${BOIL.group}="3"`);
    expect(codeMarkup(CARD, null)).toBe(codeMarkup(CARD, null));
  });

  it("names its lines as parts with their rows, blank lines left out", () => {
    const p = codeParts(CARD);
    expect(p.map((x) => x.id)).toEqual([linePart(0), linePart(1), linePart(2), linePart(4)]);
    expect(p[1]).toEqual({ id: "l2", label: "line 2: s.append(3)", bbox: codeLayout(CARD).lines[1] });
    expect(codeParts({ ...CARD, lines: ["x = " + "1".repeat(90)] })[0]!.label.length).toBe(60);
  });

  it("is a whole <svg> of its own size", () => {
    const s = codeSvg(CARD, null, 1), l = codeLayout(CARD);
    expect([s.w, s.h]).toEqual([l.w, l.h]);
    expect(s.svg).toMatch(new RegExp(`^<svg xmlns="http://www.w3.org/2000/svg" width="${l.w}" height="${l.h}" viewBox="0 0 ${l.w} ${l.h}">`));
  });
});

describe("a run", () => {
  it("adds the data beside the card and the caption below, the same size for every frame", () => {
    const l = codeLayout(RUN);
    expect(l.panel!.x).toBeGreaterThan(codeLayout(CARD).w - CODE_LOOK.pad);
    expect(l.views).toHaveLength(1);
    expect(l.caption!.y).toBeGreaterThan(l.card.y + l.card.h);
    expect(l.capLines).toBe(1);
    for (const f of [null, { step: 0, done: false }, { step: 3, done: true }]) expect(codeSvg(RUN, f, 1).w).toBe(l.w);
  });

  it("marks the line running now, shows its caption and data, the changed item in orange", () => {
    const svg = clean(codeMarkup(RUN, { step: 2, done: false }, 1));
    expect(parts(svg)).toEqual(expect.arrayContaining([NOW_PART, SAY_PART, partOf.item("s", 0), partOf.item("s", 1), partOf.mark("s", "top")]));
    expect(svg).toContain('data-label="Step 3 of 4: 5 on top"');
    expect(svg).toContain('data-label="Runs with: push 3, push 5, pop"');
    expect(svg).toContain(CODE_INK.now);
    expect(svg).toContain(CODE_INK.changed);
  });

  it("shows the example before it starts, and the result (no marker) when done", () => {
    const ready = clean(codeMarkup(RUN, null, 1));
    expect(ready).toContain('data-label="Runs with: push 3, push 5, pop"');
    expect(parts(ready)).not.toContain(NOW_PART);
    const done = clean(codeMarkup(RUN, { step: 3, done: true }, 1));
    expect(done).toContain('data-label="Result: 3 is left"');
    expect(parts(done)).not.toContain(NOW_PART);
    expect(done).not.toContain(CODE_INK.changed);
    const bare: CodeData = { ...RUN, trace: { ...TRACE, input: "", result: "" } };
    expect(codeMarkup(bare, null, 1)).toContain('data-label="Ready to run."');
    expect(codeMarkup(bare, { step: 3, done: true }, 1)).toContain('data-label="Done."');
    expect(codeMarkup(bare, { step: 99, done: false }, 1)).toContain('data-label="Step 4 of 4: 5 off"'); // clamped
  });

  it("wraps a long caption, and keeps room for the longest one", () => {
    const long: Trace = { ...TRACE, steps: TRACE.steps.map((s, i) => (i === 1 ? { ...s, say: "word ".repeat(23).trim() } : s)) };
    const l = codeLayout({ ...CARD, trace: long });
    expect(l.capLines).toBeGreaterThan(1);
    expect(l.caption!.h).toBe(l.capLines * CODE_LOOK.capLineH + 18);
  });

  it("draws in, each frame, the marker, the caption and what changed; once done, the caption only", () => {
    expect(framePartsIn(CARD, { step: 0, done: false })).toEqual([]);
    expect(framePartsIn(RUN, null)).toEqual([]);
    expect(framePartsIn(RUN, { step: 1, done: false })).toEqual([NOW_PART, SAY_PART, partOf.item("s", 0)]);
    expect(framePartsIn(RUN, { step: 3, done: true })).toEqual([SAY_PART]);
  });
});

describe("the data views", () => {
  const sized = (kind: View["kind"], vals: ViewValue[]) => {
    const view: View = { id: "v", kind, label: kind };
    return { view, size: viewSize(view, vals) };
  };
  const draw = (kind: View["kind"], v: ViewValue, all: ViewValue[] = [v], hot = new Set<string>()) => {
    const { view, size } = sized(kind, all);
    return { svg: clean(viewSvg(view, v, size, 10, 10, hot)), size };
  };

  it("sizes each view from every value it takes, so it never changes size during a run", () => {
    const small = V({ items: ["1"] }), big = V({ items: ["1", "2", "3", "4", "5"] });
    expect(sized("stack", [small, big]).size.h).toBe(sized("stack", [big]).size.h);
    expect(sized("stack", [small]).size.slots).toBe(3); // an empty stack still looks like one
    expect(sized("array", [V({ items: ["a long value"] })]).size.cell).toBeGreaterThan(CODE_LOOK.cellMin);
  });

  it("stack: a pile from the floor, the top pointed at (or the pointers given)", () => {
    const { svg } = draw("stack", V({ items: ["3", "5"] }));
    expect(parts(svg)).toEqual([partOf.item("v", 0), partOf.item("v", 1), partOf.mark("v", "top")]);
    expect(svg).toContain('data-label="top"');
    const m = draw("stack", V({ items: ["3", "5"], marks: [{ name: "sp", at: 0 }] })).svg;
    expect(parts(m)).toContain(partOf.mark("v", "sp"));
    expect(m).not.toContain('data-label="top"');
    expect(parts(draw("stack", V({})).svg)).toEqual([]);
  });

  it("queue: front and back, pointers above", () => {
    const q = draw("queue", V({ items: ["a", "b"], marks: [{ name: "f", at: 0 }] }), undefined, new Set([partOf.item("v", 1)])).svg;
    expect(q).toContain('data-label="front"');
    expect(q).toContain('data-label="back"');
    expect(q).toContain(CODE_INK.changed);
    expect(parts(q)).toContain(partOf.mark("v", "f"));
    const one = draw("queue", V({ items: ["a"] })).svg;
    expect(one).toContain('data-label="front"');
    expect(one).not.toContain('data-label="back"');
    expect(draw("queue", V({})).svg).not.toContain("front");
  });

  it("array: cells with their index, pointers sharing a cell written together", () => {
    const a = draw("array", V({ items: ["4", "2"], marks: [{ name: "i", at: 0 }, { name: "j", at: 0 }] }), [V({ items: ["4", "2", "9"] })]).svg;
    expect(a).toContain('data-label="i, j"');
    expect(a).toContain('data-label="1"');
    expect(parts(a)).toEqual([partOf.item("v", 0), partOf.mark("v", "i"), partOf.item("v", 1)]);
  });

  it("linked list: nodes and arrows from the head, ending in null", () => {
    const l = draw("list", V({ items: ["3", "2"], marks: [{ name: "cur", at: 1 }] })).svg;
    expect(l).toContain('data-label="head"');
    expect(l).toContain('data-label="null"');
    expect(parts(l)).toEqual([partOf.item("v", 0), partOf.item("v", 1), partOf.mark("v", "cur")]);
  });

  it("variables and maps: key = value rows (key: value for a map)", () => {
    const v = draw("vars", V({ pairs: [{ key: "i", value: "0" }, { key: "best", value: "9" }] }), undefined, new Set([partOf.pair("v", "best")])).svg;
    expect(parts(v)).toEqual([partOf.pair("v", "i"), partOf.pair("v", "best")]);
    expect(v).toContain('data-label="="');
    expect(v).toContain(CODE_INK.changed);
    expect(draw("map", V({ pairs: [{ key: "a", value: "2" }] })).svg).toContain('data-label=":"');
  });

  it("binary tree: level order, empty slots skipped, each child joined to its parent", () => {
    const { svg, size } = draw("tree", V({ items: ["5", "3", "8", "", "4"], marks: [{ name: "new", at: 4 }] }), undefined, new Set([partOf.item("v", 4)]));
    expect(size.depth).toBe(2);
    expect(parts(svg)).toEqual([partOf.item("v", 0), partOf.item("v", 1), partOf.item("v", 2), partOf.item("v", 4), partOf.mark("v", "new")]);
    expect(svg).toContain(CODE_INK.changed);
  });

  it("graph: nodes round a circle at fixed places, edges between them, pointers ringed", () => {
    const v = V({ items: ["A", "B", "C", "D"], edges: [{ from: "A", to: "B" }, { from: "C", to: "D" }], marks: [{ name: "at", at: 1 }, { name: "u", at: 3 }] });
    const { svg } = draw("graph", v, undefined, new Set([partOf.item("v", 0)]));
    expect(parts(svg)).toEqual([partOf.edge("v", "A", "B"), partOf.edge("v", "C", "D"), partOf.item("v", 0), partOf.item("v", 1), partOf.mark("v", "at"), partOf.item("v", 2), partOf.item("v", 3), partOf.mark("v", "u")]);
    // Node A stays where it was when a node is added later.
    const grown = [V({ items: ["A"] }), V({ items: ["A", "B"] })];
    const at = (x: string) => /translate\(([\d.]+) /.exec(x.slice(x.indexOf('data-part="v.i0"')))![1];
    expect(at(draw("graph", grown[0]!, grown).svg)).toBe(at(draw("graph", grown[1]!, grown).svg));
  });

  it("output: a box of printed lines", () => {
    const o = draw("output", V({ items: ["9", "done"] }), undefined, new Set([partOf.item("v", 1)])).svg;
    expect(parts(o)).toEqual([partOf.item("v", 0), partOf.item("v", 1)]);
    expect(o).toContain(CODE_INK.changed);
  });

  it("draws every kind empty without breaking", () => {
    for (const k of ["vars", "array", "stack", "queue", "list", "map", "tree", "graph", "output"] as const) expect(draw(k, V({})).size.w).toBeGreaterThan(0);
  });

  it("lays several views out in a column beside the code, each under its name", () => {
    const t = cleanTrace({ input: "", result: "", views: [{ id: "a", kind: "array", label: "nums" }, { id: "v", kind: "vars", label: "a.very.long.label.here" }, { id: "o", kind: "output" }], steps: [st(1, "x", [{ view: "a", items: [1] }]), st(2, "y", [{ view: "o", items: ["1"] }])] }, LINES)!;
    const d: CodeData = { ...CARD, trace: t }, l = codeLayout(d);
    expect(l.views.map((v) => v.view.id)).toEqual(["a", "v", "o"]);
    expect(l.views[1]!.y).toBeGreaterThan(l.views[0]!.y + l.views[0]!.size.h);
    expect(l.panel!.w).toBeGreaterThanOrEqual(("a.very.long.label.here".length * CODE_LOOK.col * CODE_LOOK.labelPx) / CODE_LOOK.codePx);
    const svg = clean(codeMarkup(d, { step: 1, done: false }, 1));
    expect(svg).toContain('data-label="a.very.long.label.here"');
    expect(statesOf(t)[1]!.a!.items).toEqual(["1"]);
  });
});
