import { describe, expect, it } from "vitest";
import { catalog, resolveComponent } from "@/board/catalog";
import { LIMITS, parseDecision } from "@/board/decision";
import { systemPrompt, userPrompt } from "@/board/prompt";
import { itemKey, itemTitle, normText, NONE } from "@/board/types";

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
  it("note: unknown style becomes text; over-long text is rejected", () => {
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "note", style: "shout", text: "Hi" }] })).items[0]).toEqual({ kind: "note", style: "text", text: "Hi" });
    expect(parseDecision(j({ action: "draw", confidence: 0.9, items: [{ kind: "note", text: "x".repeat(LIMITS.note + 1) }] }))).toEqual(NONE);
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
  });
  it("user prompt lists the board, or says it is empty", () => {
    expect(userPrompt({ recent: "r", fresh: "f", board: [] })).toBe("BOARD:\n(empty)\n\nRECENT:\nr\n\nFRESH:\nf");
    expect(userPrompt({ recent: "r", fresh: "f", board: [{ id: "1", kind: "formula", title: "F = ma" }] })).toContain("- formula: F = ma");
    expect(userPrompt({ recent: "r", fresh: "f", board: [{ id: "1", kind: "note", title: "Speed", heading: true }] })).toContain("- topic heading (names the topic only): Speed");
  });
});
