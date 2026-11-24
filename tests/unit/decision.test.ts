import { describe, expect, it } from "vitest";
import { catalog, resolveComponent } from "@/board/catalog";
import { LIMITS, parseDecision, resolveRef } from "@/board/decision";
import { systemPrompt, userPrompt } from "@/board/prompt";
import { itemKey, itemTitle, normText, NONE, type BoardItem } from "@/board/types";

const j = (v: unknown) => JSON.stringify(v);

describe("catalog", () => {
  it("lists every component once, latest version, with a params schema", () => {
    const c = catalog();
    expect(c.length).toBe(16);
    expect(new Set(c.map((e) => e.id)).size).toBe(16);
    const nl = c.find((e) => e.id === "cmp_number_line")!;
    expect(JSON.stringify(nl.params)).toContain("points"); // v2 schema, not v1 "marks"
    for (const e of c) expect(e.title.length).toBeGreaterThan(0);
  });
  it("resolves params with defaults, and rejects unknown ids or bad params", () => {
    expect(resolveComponent("cmp_free_body_block", { angle_deg: 30 })).toMatchObject({ component: "cmp_free_body_block", version: "1.0.0", params: { angle_deg: 30 } });
    expect(resolveComponent("cmp_free_body_block", undefined)?.params).toBeTruthy();
    expect(resolveComponent("cmp_nope", {})).toBeNull();
    expect(resolveComponent("cmp_free_body_block", { angle_deg: "steep" })).toBeNull();
  });
});

describe("parseDecision", () => {
  it("turns anything off-spec into none", () => {
    expect(parseDecision("not json")).toEqual(NONE);
    expect(parseDecision(j({ action: "dance" }))).toEqual(NONE);
    expect(parseDecision(j({ action: "none", confidence: 0.9 }))).toEqual(NONE);
    expect(parseDecision(j({ action: "draw", confidence: 0.9 }))).toEqual(NONE); // no items
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "video" }] }))).toEqual(NONE);
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "component", component: "cmp_nope" }] }))).toEqual(NONE);
  });
  it("clamps confidence and tolerates a missing one", () => {
    const note = { kind: "note", style: "text", text: "Force is a push or a pull" };
    expect(parseDecision(j({ action: "draw", confidence: 7, items: [note] })).confidence).toBe(1);
    expect(parseDecision(j({ action: "draw", confidence: -1, items: [note] })).confidence).toBe(0);
    expect(parseDecision(j({ action: "draw", confidence: "high", items: [note] })).confidence).toBe(0);
  });
  it("ignores the model's 'taught' field (it only helps the model decide)", () => {
    expect(parseDecision(j({ taught: "speed = distance / time", action: "draw", confidence: 0.9, items: [{ kind: "note", text: "Speed" }] }))).toEqual({ action: "draw", confidence: 0.9, items: [{ kind: "note", style: "text", text: "Speed" }] });
  });
  it("undo carries no items", () => {
    expect(parseDecision(j({ action: "undo", confidence: 0.9, items: [{ kind: "note", text: "x" }] }))).toEqual({ action: "undo", confidence: 0.9, items: [] });
  });
  it("accepts the single-item shape and caps items at 3, keeping the valid ones in order", () => {
    const n = (t: string) => ({ kind: "note", style: "text", text: t });
    expect(parseDecision(j({ action: "draw", confidence: 0.9, item: n("a") })).items).toHaveLength(1);
    const d = parseDecision(j({ action: "replace_last", confidence: 0.9, items: [n("a"), { kind: "bad" }, n("b"), n("c"), n("d")] }));
    expect(d.action).toBe("replace_last");
    expect(d.items.map(itemTitle)).toEqual(["a", "b"]); // first 3 raw, invalid one dropped
  });
  it("component: resolves version and params, title falls back to the id", () => {
    const d = parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "component", component: "cmp_binary_tree" }] }));
    expect(d.items[0]).toMatchObject({ kind: "component", component: "cmp_binary_tree", version: "1.0.0", title: "cmp_binary_tree" });
  });
  it("formula: keeps only variables that appear in the TeX; title falls back to the TeX", () => {
    const d = parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "formula", tex: "F = m a", variables: [{ symbol: "F", meaning: "force" }, { symbol: "q", meaning: "charge" }] }] }));
    expect(d.items[0]).toEqual({ kind: "formula", tex: "F = m a", variables: [{ symbol: "F", meaning: "force" }], title: "F = m a" });
    const bad = parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "formula", tex: "v = d / t", variables: "lots" }] }));
    expect(bad.items[0]).toMatchObject({ variables: [] }); // malformed variables -> none, formula kept
    const none = parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "formula", tex: "E = mc^2" }] }));
    expect(none.items[0]).toMatchObject({ variables: [] });
  });
  it("diagram: drops edges to unknown nodes, self-loops and empty labels; needs 2+ nodes", () => {
    const d = parseDecision(j({
      action: "draw", confidence: 0.9,
      items: [{ kind: "diagram", title: "Water cycle", nodes: [{ id: "a", label: "Rain" }, { id: "b", label: "River" }], edges: [{ from: "a", to: "b", label: "flows" }, { from: "a", to: "z" }, { from: "a", to: "a" }, { from: "b", to: "a", label: "" }] }],
    }));
    expect(d.items[0]).toEqual({ kind: "diagram", title: "Water cycle", nodes: [{ id: "a", label: "Rain" }, { id: "b", label: "River" }], edges: [{ from: "a", to: "b", label: "flows" }, { from: "b", to: "a" }] });
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "diagram", title: "x", nodes: [{ id: "a", label: "A" }] }] }))).toEqual(NONE);
    const noEdges = parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "diagram", title: "x", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }] }] }));
    expect(noEdges.items[0]).toMatchObject({ edges: [] });
  });
  it("doodle: matches ids ignoring case and spaces, title falls back to the doodle's; unknown doodles are dropped", () => {
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "doodle", doodle: "plant cell" }] })).items[0]).toEqual({ kind: "doodle", doodle: "plant-cell", title: "Plant cell" });
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "doodle", doodle: "heart", title: "The heart" }] })).items[0]).toMatchObject({ doodle: "heart", title: "The heart" });
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "doodle", doodle: "qwzx" }] }))).toEqual(NONE);
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "doodle", doodle: "binary tree" }] }))).toEqual(NONE); // not the botanical tree
    expect(itemKey({ kind: "doodle", doodle: "heart", title: "x" })).toBe("doodle:heart");
  });
  it("note: unknown style becomes text; over-long text is rejected", () => {
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "note", style: "shout", text: "Hi" }] })).items[0]).toEqual({ kind: "note", style: "text", text: "Hi" });
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "note", text: "x".repeat(LIMITS.note + 1) }] }))).toEqual(NONE);
  });
});

describe("colour", () => {
  const one = (item: unknown) => parseDecision(j({ action: "draw", confidence: 0.9, items: [item] })).items[0];
  it("keeps a known colour on notes, formulas, diagrams and diagram boxes; ink, unknown or bad colours are dropped", () => {
    expect(one({ kind: "note", style: "text", text: "Blood", color: "red" })).toMatchObject({ color: "red" });
    expect(one({ kind: "formula", tex: "E = m c^2", color: "orange" })).toMatchObject({ color: "orange" });
    const d = one({ kind: "diagram", title: "Water", color: "blue", nodes: [{ id: "a", label: "Sun", color: "orange" }, { id: "b", label: "Sea", color: "pink" }], edges: [] });
    expect(d).toMatchObject({ color: "blue", nodes: [{ id: "a", label: "Sun", color: "orange" }, { id: "b", label: "Sea" }] });
    expect(d && "nodes" in d && d.nodes[1]).not.toHaveProperty("color");
    for (const color of ["ink", "pink", 3, "toString"]) expect(one({ kind: "note", style: "text", text: "x", color })).not.toHaveProperty("color");
  });
});

describe("orders and refs", () => {
  const board: BoardItem[] = [
    { id: "shape:a", kind: "note", title: "Trees" },
    { id: "shape:b", kind: "diagram", title: "Tree", parts: [{ id: "root", label: "Root" }] },
  ];
  it("resolves s<n> and s<n>.<part> refs; unknown drawing is null, unknown part is the whole drawing", () => {
    expect(resolveRef("s2.root", board)).toEqual({ id: "shape:b", part: "root" });
    expect(resolveRef(" s1 ", board)).toEqual({ id: "shape:a" });
    expect(resolveRef("s2.leaf", board)).toEqual({ id: "shape:b" });
    expect(resolveRef("s1.root", board)).toEqual({ id: "shape:a" }); // s1 has no parts
    expect(resolveRef("s9", board)).toBeNull();
    expect(resolveRef("shape:b", board)).toBeNull();
    expect(resolveRef(3, board)).toBeNull();
  });
  it("command: keeps the first 3 valid ops, drops bad ones and ops whose target is unknown", () => {
    const d = parseDecision(j({ action: "command", confidence: 0.9, ops: [{ op: "highlight", target: "s2.root" }, { op: "dance" }, { op: "remove", target: "s7" }, { op: "zoom_in" }, { op: "clear" }, { op: "back" }] }), board);
    expect(d).toEqual({ action: "command", confidence: 0.9, items: [], ops: [{ op: "highlight", target: { id: "shape:b", part: "root" } }, { op: "zoom_in" }, { op: "clear" }] });
    expect(parseDecision(j({ action: "command", confidence: 0.9, ops: [{ op: "remove" }] }), board)).toEqual(NONE);
    expect(parseDecision(j({ action: "command", confidence: 0.9 }))).toEqual(NONE);
  });
  it("draw may carry ops; a draw whose items are all invalid but has ops becomes a command", () => {
    const n = { kind: "note", text: "Root" };
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [n], ops: [{ op: "zoom_fit" }] }), board)).toEqual({ action: "draw", confidence: 0.9, items: [{ kind: "note", style: "text", text: "Root" }], ops: [{ op: "zoom_fit" }] });
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "bad" }], ops: [{ op: "zoom_fit" }] }), board)).toEqual({ action: "command", confidence: 0.9, items: [], ops: [{ op: "zoom_fit" }] });
  });
  it("replace_last carries the resolved target; draw ignores target", () => {
    const n = { kind: "note", text: "x" };
    expect(parseDecision(j({ action: "replace_last", confidence: 0.9, items: [n], target: "s1" }), board).replaces).toEqual({ id: "shape:a" });
    expect(parseDecision(j({ action: "replace_last", confidence: 0.9, items: [n], target: "s9" }), board).replaces).toBeUndefined();
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [n], target: "s1" }), board).replaces).toBeUndefined();
  });
});

describe("itemKey", () => {
  it("keys drawings by content, not by the name the model gave them", () => {
    expect(itemKey({ kind: "formula", tex: "F = m a", variables: [], title: "A" })).toBe(itemKey({ kind: "formula", tex: "F=ma", variables: [], title: "B" }));
    expect(itemKey({ kind: "component", component: "cmp_x", version: "1.0.0", params: { a: 1 }, title: "t" })).not.toBe(itemKey({ kind: "component", component: "cmp_x", version: "1.0.0", params: { a: 2 }, title: "t" }));
    expect(itemKey({ kind: "note", style: "heading", text: "Newton's Law" })).toBe(itemKey({ kind: "note", style: "text", text: "newtons law!" }));
    expect(itemKey({ kind: "diagram", title: "x", nodes: [{ id: "a", label: "Rain" }], edges: [] })).toBe("diagram:rain");
    expect(normText("Newton\u2019s  2nd-Law")).toBe("newtons 2nd law");
  });
});

describe("prompts", () => {
  it("system prompt is stable (cacheable) and carries the rules and the whole library", () => {
    const s = systemPrompt();
    expect(s).toBe(systemPrompt());
    for (const id of catalog().map((c) => c.id)) expect(s).toContain(id);
    expect(s).toContain("Never draw for greetings");
    expect(s).toContain('"items"');
    expect(s).toContain("plant-cell: Plant cell");
  });
  it("user prompt lists the board, or says it is empty", () => {
    expect(userPrompt({ recent: "r", fresh: "f", board: [] })).toBe("BOARD:\n(empty)\n\nRECENT:\nr\n\nFRESH:\nf");
    expect(userPrompt({ recent: "r", fresh: "f", board: [{ id: "1", kind: "formula", title: "F = ma" }] })).toContain("- s1 formula: F = ma (newest)");
    expect(userPrompt({ recent: "r", fresh: "f", board: [{ id: "1", kind: "note", title: "Speed", heading: true }] })).toContain("- s1 topic heading (names the topic only): Speed");
  });
  it("user prompt gives refs, parts, newest and off-screen marks", () => {
    const p = userPrompt({ recent: "r", fresh: "f", board: [
      { id: "1", kind: "diagram", title: "Tree", parts: [{ id: "root", label: "Root" }], inView: false },
      { id: "2", kind: "note", title: "Stem" },
      { id: "3", kind: "note", title: "Leaves", inView: true },
    ] });
    expect(p).toContain("- s2 note: Stem\n");
    expect(p).toContain('- s1 diagram: Tree (off screen) | parts: s1.root "Root"');
    expect(p).toContain("- s3 note: Leaves (newest)");
  });
});
