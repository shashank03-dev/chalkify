import { describe, expect, it } from "vitest";
import { languageName, againSaid, changedAt, cleanCode, cleanNotes, cleanTrace, clip, CODE, codeSaid, controlRun, partOf, readCode, readRun, RUN, runAt, runSaid, statesOf, stepMs, TRACE } from "@/board/trace";

const LINES = ["s = []", "s.append(3)", "s.append(5)", "", "s.pop()"];
const step = (line: number, say: string, set: unknown[] = []) => ({ line, say, set });
const STACK = {
  input: "push 3, push 5, pop", result: "3 is left",
  views: [{ id: "s", kind: "stack", label: "s" }],
  steps: [
    step(1, "s starts empty.", [{ view: "s", items: [] }]),
    step(2, "3 goes on top.", [{ view: "s", items: ["3"] }]),
    step(3, "5 goes on top.", [{ view: "s", items: [3, 5] }]),
    step(5, "5 comes off.", [{ view: "s", items: ["3"] }]),
  ],
};
const stack = () => cleanTrace(STACK, LINES)!;
/** A trace whose single view of `kind` takes these values in two steps. */
const one = (kind: string, a: Record<string, unknown>, b: Record<string, unknown> = a) => cleanTrace({ input: "", result: "", views: [{ id: "v", kind, label: "" }], steps: [step(1, "a", [{ view: "v", ...a }]), step(2, "b", [{ view: "v", ...b }])] }, LINES);

describe("cleaning code", () => {
  it("keeps lines and indentation exactly, drops the indent they share, fences, edge blanks and runs of blanks", () => {
    expect(cleanCode("```python\n    def f(x):\n        if x:\n\t\t    return 1\n\n\n\n        return 2   \n```")).toEqual(["def f(x):", "    if x:", "        return 1", "", "    return 2"]);
    expect(cleanCode("\r\n\r\nx = 1\r\ny = 2\r\n\r\n")).toEqual(["x = 1", "y = 2"]);
  });

  it("opens a one-line answer with escaped line breaks and tabs, and drops control characters", () => {
    expect(cleanCode("for i in r:\\n\\tprint(i)")).toEqual(["for i in r:", "    print(i)"]);
    expect(cleanCode("a\u0007 = 1")).toEqual(["a = 1"]);
    expect(cleanCode("print('\\n')\nx = 1")).toEqual(["print('\\n')", "x = 1"]); // real lines: an escape in the code stays
  });

  it("is null when nothing is left, or the code is too long to draw whole", () => {
    expect(cleanCode("")).toBeNull();
    expect(cleanCode("```\n\n```")).toBeNull();
    expect(cleanCode(Array.from({ length: CODE.maxLines + 1 }, (_, i) => `x${i} = ${i}`).join("\n"))).toBeNull();
    expect(cleanCode("x".repeat(CODE.maxCols + 1))).toBeNull();
    expect(cleanCode(Array.from({ length: CODE.maxLines }, () => "x".repeat(CODE.maxCols)).join("\n"))).toHaveLength(CODE.maxLines);
  });
});

describe("clipping words", () => {
  it("makes one line, and cuts long text on a word with an ellipsis (or mid-word when no word fits)", () => {
    expect(clip("  a\n b\t c ", 10)).toBe("a b c");
    expect(clip("the quick brown fox", 12)).toBe("the quick…");
    expect(clip("abcdefghijklmnop", 6)).toBe("abcde…");
  });
});

describe("notes beside lines", () => {
  it("keeps short notes on real, non-blank lines, one per line, in line order, at most CODE.notes", () => {
    const raw = [{ line: 3, text: "adds 5" }, { line: 2, text: " adds 3 " }, { line: 2, text: "again" }, { line: 4, text: "blank line" }, { line: 9, text: "no line" }, { line: 1.5, text: "x" }, { line: 1, text: "   " }, "junk"];
    expect(cleanNotes(raw, LINES)).toEqual([{ line: 2, text: "adds 3" }, { line: 3, text: "adds 5" }]);
    expect(cleanNotes(undefined, LINES)).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) => ({ line: i + 1, text: `n${i}` }));
    expect(cleanNotes(many, Array.from({ length: 9 }, () => "x"))).toHaveLength(CODE.notes);
    expect(cleanNotes([{ line: 1, text: "x".repeat(80) }], LINES)[0]!.text.length).toBeLessThanOrEqual(CODE.noteChars);
  });
});

describe("cleaning a trace", () => {
  it("keeps a good trace: views, steps on real lines, values as text", () => {
    expect(stack()).toEqual({
      input: "push 3, push 5, pop", result: "3 is left", views: [{ id: "s", kind: "stack", label: "s" }],
      steps: [
        { line: 1, say: "s starts empty.", set: { s: { items: [], pairs: [], edges: [], marks: [] } } },
        { line: 2, say: "3 goes on top.", set: { s: { items: ["3"], pairs: [], edges: [], marks: [] } } },
        { line: 3, say: "5 goes on top.", set: { s: { items: ["3", "5"], pairs: [], edges: [], marks: [] } } },
        { line: 5, say: "5 comes off.", set: { s: { items: ["3"], pairs: [], edges: [], marks: [] } } },
      ],
    });
  });

  it("gives a checked trace back unchanged when checked again (the browser and a saved board check it too)", () => {
    const t = stack();
    expect(cleanTrace(t, LINES)).toEqual(t);
    expect(cleanTrace(JSON.parse(JSON.stringify(t)), LINES)).toEqual(t);
    const rich = cleanTrace({ input: "x", result: "y", views: [{ id: "a", kind: "array" }, { id: "m", kind: "map" }, { id: "g", kind: "graph" }], steps: [
      step(1, "one", [{ view: "a", items: [1, 2], marks: [{ name: "i", at: 1 }] }, { view: "m", pairs: [{ key: "k", value: 1 }] }, { view: "g", items: ["A", "B"], edges: [{ from: "A", to: "B" }] }]),
      step(2, "two"),
    ] }, LINES)!;
    expect(cleanTrace(rich, LINES)).toEqual(rich);
    // A by-view value that is not an object fails its step, like any bad value.
    expect(cleanTrace({ ...t, steps: [...t.steps, { line: 2, say: "bad", set: { s: 3 } }] }, LINES)!.steps).toHaveLength(5);
    expect(cleanTrace({ ...t, steps: [...t.steps, { line: 2, say: "odd", set: "x" }] }, LINES)!.steps).toHaveLength(5);
  });

  it("is null when it is not a trace, has no usable view, or too few good steps", () => {
    for (const bad of [null, "x", {}, { views: "x", steps: [] }, { ...STACK, views: [{ id: "s", kind: "heap" }] }, { ...STACK, steps: STACK.steps.slice(0, 1) }]) expect(cleanTrace(bad, LINES)).toBeNull();
    // More than a quarter of the steps off the code: it does not follow this code.
    expect(cleanTrace({ ...STACK, steps: [...STACK.steps.slice(0, 2), step(4, "blank line"), step(9, "no such line")] }, LINES)).toBeNull();
    expect(cleanTrace({ ...STACK, steps: [...STACK.steps, step(4, "a blank line")] }, LINES)?.steps).toHaveLength(4);
  });

  it("defaults input and result, and gives a view with no label its kind's name", () => {
    const t = cleanTrace({ views: [{ id: "Main List!", kind: " LIST " }, { id: "q", kind: "queue", label: 3 }], steps: [step(1, "a"), step(2, "b")] }, LINES)!;
    expect(t.input).toBe("");
    expect(t.result).toBe("");
    expect(t.views).toEqual([{ id: "main_list", kind: "list", label: "linked list" }, { id: "q", kind: "queue", label: "queue" }]);
  });

  it("drops a view that is unknown, unnamed or repeated, and keeps at most TRACE.views", () => {
    const views = [{ id: "a", kind: "nope" }, { id: "!!", kind: "vars" }, { id: "a", kind: "vars" }, { id: "A", kind: "map" }, { id: "b", kind: "stack" }, { id: "c", kind: "queue" }, { id: "d", kind: "output" }, 7];
    const t = cleanTrace({ ...STACK, views, steps: [step(1, "x"), step(2, "y")] }, LINES)!;
    expect(t.views.map((v) => v.id)).toEqual(["a", "b", "c"]);
    expect(TRACE.views).toBe(3);
  });

  it("drops a step off the code, without words, setting an unknown view or a value of the wrong kind", () => {
    const t = cleanTrace({ ...STACK, steps: [
      ...STACK.steps, step(1.5, "half a line"), step(2, "  "), step(2, "unknown view", [{ view: "zz", items: [] }]), step(2, "a pair on a stack", [{ view: "s", items: [{}] }]), "junk",
    ] }, LINES);
    // 4 good of 9: dropped as a whole (it does not follow the code).
    expect(t).toBeNull();
    const ok = cleanTrace({ ...STACK, steps: [...STACK.steps, ...STACK.steps, step(2, "unknown view", [{ view: "zz", items: [] }])] }, LINES)!;
    expect(ok.steps).toHaveLength(8);
    // A step that sets nothing is kept (a line that only checks something); a set entry that is not a value fails it.
    expect(cleanTrace({ ...STACK, steps: [...STACK.steps, { line: 2, say: "checks" }, step(2, "junk", ["junk"])] }, LINES)!.steps.map((x) => x.say)).toEqual([...STACK.steps.map((x) => x.say), "checks"]);
  });

  it("keeps at most TRACE.steps steps, and cuts long words", () => {
    const steps = Array.from({ length: 40 }, () => step(2, "x ".repeat(200)));
    const t = cleanTrace({ ...STACK, input: "i".repeat(200), result: "r".repeat(200), steps }, LINES)!;
    expect(t.steps).toHaveLength(TRACE.steps);
    expect(t.steps[0]!.say.length).toBeLessThanOrEqual(TRACE.say);
    expect(t.input.length).toBeLessThanOrEqual(TRACE.input);
    expect(t.result.length).toBeLessThanOrEqual(TRACE.result);
  });

  it("checks key/value views: unique keys, values in words, at most TRACE.pairs", () => {
    expect(one("vars", { pairs: [{ key: "i", value: 0 }, { key: "ok", value: true }, { key: "x", value: null }, { key: 7, value: "seven" }] })!.steps[0]!.set.v!.pairs).toEqual([{ key: "i", value: "0" }, { key: "ok", value: "true" }, { key: "x", value: "null" }, { key: "7", value: "seven" }]);
    expect(one("map", { pairs: [{ key: "a", value: 1 }, { key: "a", value: 2 }] })).toBeNull();
    expect(one("map", { pairs: [{ key: " ", value: 1 }] })).toBeNull();
    expect(one("map", { pairs: [{ key: "a", value: [1] }] })).toBeNull();
    expect(one("map", { pairs: Array.from({ length: TRACE.pairs + 1 }, (_, i) => ({ key: `k${i}`, value: i })) })).toBeNull();
    expect(one("vars", {})!.steps[0]!.set.v!.pairs).toEqual([]);
    expect(one("map", { pairs: [{ key: "k", value: "v".repeat(40) }] })!.steps[0]!.set.v!.pairs[0]!.value.length).toBeLessThanOrEqual(TRACE.value);
  });

  it("checks item views: values in words, at most TRACE.items (output lines: TRACE.output)", () => {
    expect(one("array", { items: [1, "b", false, null] })!.steps[0]!.set.v!.items).toEqual(["1", "b", "false", "null"]);
    expect(one("array", { items: [{ x: 1 }] })).toBeNull();
    expect(one("queue", { items: Array.from({ length: TRACE.items + 1 }, (_, i) => i) })).toBeNull();
    expect(one("output", { items: Array.from({ length: TRACE.output + 1 }, () => "line") })).toBeNull();
    expect(one("output", { items: ["a long printed line that is longer than a cell"] })!.steps[0]!.set.v!.items[0]).toBe("a long printed line that is longer than a cell");
    expect(one("list", {})!.steps[0]!.set.v!.items).toEqual([]);
  });

  it("reads a tree in level order: empty slots, no trailing empties, no child without a parent", () => {
    expect(one("tree", { items: [5, 3, 8, "null", 4, "None", "", "-"] })!.steps[0]!.set.v!.items).toEqual(["5", "3", "8", "", "4"]);
    expect(one("tree", { items: [5, null, 8, 1] })).toBeNull(); // 1 would hang under the empty left slot
    expect(one("tree", { items: Array.from({ length: TRACE.treeSlots + 1 }, (_, i) => i) })).toBeNull();
  });

  it("reads a graph: unique named nodes, edges between two different nodes, each pair once, at most TRACE.edges", () => {
    const g = one("graph", { items: ["A", "B", "C"], edges: [{ from: "A", to: "B" }, { from: "B", to: "A" }, { from: 1, to: 2 }].slice(0, 2) })!;
    expect(g.steps[0]!.set.v!.edges).toEqual([{ from: "A", to: "B" }]);
    expect(one("graph", { items: ["A", "A"] })).toBeNull();
    expect(one("graph", { items: ["A", ""] })).toBeNull();
    expect(one("graph", { items: ["A"], edges: [{ from: "A", to: "A" }] })).toBeNull();
    expect(one("graph", { items: ["A"], edges: [{ from: "A", to: "Z" }] })).toBeNull();
    expect(one("graph", { items: ["A"], edges: ["junk"] })).toBeNull();
    const nodes = Array.from({ length: 6 }, (_, i) => `n${i}`);
    const all = nodes.flatMap((a, i) => nodes.slice(i + 1).map((b) => ({ from: a, to: b })));
    expect(one("graph", { items: nodes, edges: all })).toBeNull(); // 15 edges
    expect(one("graph", { items: [1, 2], edges: [{ from: 1, to: 2 }] })!.steps[0]!.set.v!.edges).toEqual([{ from: "1", to: "2" }]);
    expect(one("graph", { items: ["A"] })!.steps[0]!.set.v!.edges).toEqual([]);
  });

  it("keeps pointers that point at an item, once per name, at most TRACE.marks; never on key/value or output views", () => {
    const marks = [{ name: "i", at: 0 }, { name: "i", at: 1 }, { name: "j", at: 9 }, { name: "k", at: -1 }, { name: " ", at: 0 }, { name: "x", at: 0.5 }, "junk", { name: "a", at: 1 }, { name: "b", at: 1 }, { name: "c", at: 1 }, { name: "d", at: 1 }];
    expect(one("array", { items: [1, 2], marks })!.steps[0]!.set.v!.marks).toEqual([{ name: "i", at: 0 }, { name: "a", at: 1 }, { name: "b", at: 1 }, { name: "c", at: 1 }]);
    expect(one("tree", { items: [5, "", 8], marks: [{ name: "x", at: 1 }, { name: "y", at: 2 }] })!.steps[0]!.set.v!.marks).toEqual([{ name: "y", at: 2 }]);
    expect(one("output", { items: ["a"], marks: [{ name: "x", at: 0 }] })!.steps[0]!.set.v!.marks).toEqual([]);
    expect(one("vars", { pairs: [], marks: [{ name: "x", at: 0 }] })!.steps[0]!.set.v!.marks).toEqual([]);
    expect(one("array", { items: [1], marks: [{ name: "pointer", at: 0 }] })!.steps[0]!.set.v!.marks[0]!.name.length).toBeLessThanOrEqual(TRACE.mark);
  });
});

describe("states and changes", () => {
  it("carries each view's value until a step sets it; a view never set is empty", () => {
    const t = cleanTrace({ ...STACK, views: [...STACK.views, { id: "o", kind: "output" }] }, LINES)!;
    const s = statesOf(t);
    expect(s.map((x) => x.s!.items)).toEqual([[], ["3"], ["3", "5"], ["3"]]);
    expect(s.every((x) => x.o!.items.length === 0)).toBe(true);
  });

  it("names what is new or different at each step (items, pairs, pointers, edges), not what stayed", () => {
    const t = cleanTrace({ input: "", result: "", views: [{ id: "a", kind: "array" }, { id: "v", kind: "vars" }, { id: "g", kind: "graph" }], steps: [
      step(1, "one", [{ view: "a", items: [1, 2], marks: [{ name: "i", at: 0 }] }, { view: "v", pairs: [{ key: "x", value: 1 }] }, { view: "g", items: ["A", "B"], edges: [] }]),
      step(2, "two", [{ view: "a", items: [1, 3], marks: [{ name: "i", at: 1 }] }, { view: "v", pairs: [{ key: "x", value: 1 }, { key: "y", value: 2 }] }, { view: "g", items: ["A", "B"], edges: [{ from: "A", to: "B" }] }]),
    ] }, LINES)!;
    const s = statesOf(t);
    expect(changedAt(t, s, 0)).toEqual([partOf.item("a", 0), partOf.item("a", 1), partOf.mark("a", "i"), partOf.pair("v", "x"), partOf.item("g", 0), partOf.item("g", 1)]);
    expect(changedAt(t, s, 1)).toEqual([partOf.item("a", 1), partOf.mark("a", "i"), partOf.pair("v", "y"), partOf.edge("g", "A", "B")]);
    // An empty tree slot is no piece.
    const tree = one("tree", { items: [5, "", 8] })!;
    expect(changedAt(tree, statesOf(tree), 0)).toEqual([partOf.item("v", 0), partOf.item("v", 2)]);
  });
});

describe("running", () => {
  const t = stack();
  const ms = t.steps.map(stepMs);
  it("shows each step long enough to read its caption, capped", () => {
    expect(stepMs(t.steps[0]!)).toBe(RUN.baseMs + "s starts empty.".length * RUN.perCharMs);
    expect(stepMs({ line: 1, say: "x".repeat(500), set: {} })).toBe(RUN.maxMs);
  });

  it("is a function of the run state and the clock alone: step by step, then done", () => {
    const run = { at: 10_000, from: 0 };
    expect(runAt(t, run, 9_000)).toEqual({ step: 0, done: false, since: 10_000, paused: false, next: 10_000 + ms[0]! });
    expect(runAt(t, run, 10_000 + ms[0]!)).toEqual({ step: 1, done: false, since: 10_000 + ms[0]!, paused: false, next: 10_000 + ms[0]! + ms[1]! });
    const end = 10_000 + ms.reduce((a, b) => a + b, 0);
    expect(runAt(t, run, end - 1).step).toBe(3);
    expect(runAt(t, run, end)).toEqual({ step: 3, done: true, since: end, paused: false, next: null });
    expect(runAt(t, run, end + 1e9).done).toBe(true);
  });

  it("starts from any step (clamped), and holds a paused one", () => {
    expect(runAt(t, { at: 0, from: 2 }, 1).step).toBe(2);
    expect(runAt(t, { at: 0, from: 99 }, 1).step).toBe(3);
    expect(runAt(t, { at: 0, from: -3 }, 1).step).toBe(0);
    expect(runAt(t, { at: 0, from: Number.NaN }, 1).step).toBe(0);
    expect(runAt(t, { at: 500, from: 1, paused: true }, 1e9)).toEqual({ step: 1, done: false, since: 500, paused: true, next: null });
  });

  it("is moved by voice: next, back, pause, play and again, each from where the run is now", () => {
    const run = { at: 0, from: 0 }, now = 100;
    expect(controlRun(t, run, "next", now)).toEqual({ at: now, from: 1 });
    expect(controlRun(t, run, "back", now)).toBeNull(); // nothing before the first step
    expect(controlRun(t, { at: 0, from: 2 }, "back", now)).toEqual({ at: now, from: 1 });
    expect(controlRun(t, run, "pause", now)).toEqual({ at: now, from: 0, paused: true });
    expect(controlRun(t, run, "play", now)).toBeNull(); // already playing
    expect(controlRun(t, run, "again", now)).toEqual({ at: now, from: 0 });
    const paused = { at: 0, from: 2, paused: true };
    expect(controlRun(t, paused, "pause", now)).toBeNull();
    expect(controlRun(t, paused, "play", now)).toEqual({ at: now, from: 2 });
    expect(controlRun(t, paused, "next", now)).toEqual({ at: now, from: 3, paused: true });
    expect(controlRun(t, paused, "back", now)).toEqual({ at: now, from: 1, paused: true });
    expect(controlRun(t, { at: 0, from: 3, paused: true }, "next", now)).toBeNull(); // the last step
    const done = { at: -1e9, from: 0 };
    expect(controlRun(t, done, "next", now)).toBeNull();
    expect(controlRun(t, done, "pause", now)).toBeNull();
    expect(controlRun(t, done, "play", now)).toEqual({ at: now, from: 0 });
    expect(controlRun(t, done, "back", now)).toEqual({ at: now, from: 3, paused: true });
    // No run yet: play and again start one; the rest do nothing.
    expect(controlRun(t, undefined, "play", now)).toEqual({ at: now, from: 0 });
    expect(controlRun(t, undefined, "again", now)).toEqual({ at: now, from: 0 });
    for (const c of ["next", "back", "pause"] as const) expect(controlRun(t, undefined, c, now)).toBeNull();
  });
});

describe("the stored drawing", () => {
  const data = { title: "Stack", language: "Python", lines: LINES, notes: [{ line: 2, text: "push" }] };
  it("reads back a payload, its trace checked again, and refuses anything else", () => {
    expect(readCode(JSON.stringify(data))).toEqual(data);
    expect(readCode(JSON.stringify({ ...data, trace: STACK }))?.trace).toEqual(stack());
    expect(readCode(JSON.stringify({ ...data, trace: { views: [] } }))).toEqual(data); // a broken trace: the code alone
    expect(readCode(JSON.stringify({ ...data, notes: "x", lines: ["a\u0000b"] }))).toEqual({ ...data, lines: ["ab"], notes: [] });
    for (const bad of ["", "{", "null", JSON.stringify({ ...data, lines: [] }), JSON.stringify({ ...data, title: 3 })]) expect(readCode(bad)).toBeNull();
    expect(readCode(JSON.stringify({ ...data, title: "t".repeat(150) }))!.title.length).toBeLessThanOrEqual(CODE.title);
  });

  it("reads a run state, or null", () => {
    expect(readRun({ at: 5, from: 1 })).toEqual({ at: 5, from: 1 });
    expect(readRun({ at: 5, from: 1, paused: true })).toEqual({ at: 5, from: 1, paused: true });
    expect(readRun({ at: 5, from: 1, paused: false })).toEqual({ at: 5, from: 1 });
    for (const bad of [undefined, null, {}, { at: "5", from: 0 }, { at: 5, from: -1 }, { at: Infinity, from: 0 }, { at: 1, from: 0.5 }]) expect(readRun(bad)).toBeNull();
  });
});

describe("what was said", () => {
  it("knows speech about code", () => {
    for (const s of ["write the code for a stack", "can you implement binary search", "show it in C++", "a for loop", "use C# here", "the function returns", "pseudocode please", "a Python class"]) expect(codeSaid(s), s).toBe(true);
    for (const s of ["a stack is last in first out", "plants make food", "the class is quiet today?"]) expect(codeSaid(s), s).toBe(s.includes("class"));
  });

  it("knows a request to run code, and to run it again", () => {
    for (const s of ["run it", "walk us through it", "walk through it line by line", "dry run this", "trace it with 5", "show me how it works", "what happens to the stack", "let's execute it", "step through the loop"]) expect(runSaid(s), s).toBe(true);
    for (const s of ["the stack holds plates", "rivers flow"]) expect(runSaid(s), s).toBe(false);
    for (const s of ["run it again", "replay that", "once more please", "from the top"]) expect(againSaid(s), s).toBe(true);
    expect(againSaid("run it with 7")).toBe(false);
  });
});

describe("language names", () => {
  it("writes a language the way a class reads it; an unknown one stays as written", () => {
    expect(["cpp", "C++", " javascript ", "py", "csharp", "golang"].map(languageName)).toEqual(["C++", "C++", "JavaScript", "Python", "C#", "Go"]);
    expect(languageName("Zig")).toBe("Zig");
    expect(languageName("")).toBe("");
  });
});
