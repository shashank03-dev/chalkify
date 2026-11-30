// The board library: every starter shows as its drawing, and a placed starter's words can be fixed and redrawn.
import { describe, expect, it } from "vitest";
import { STARTERS, type Starter } from "@/account/library";
import { rewrite, wordsOf, WORD_MAX, type Placed } from "@/board/libraryEdit";
import { buildShape } from "@/board/tldrawPort";
import { SHAPE_TYPES } from "@/canvas/shapes/mapping";
import { starterArt, starterItem } from "@/components/board/Library";

/** A starter as the library places it (same meta as placeStarter). */
function placed(s: Starter, seed = "shape:t1"): Placed {
  const b = buildShape(starterItem(s)!, seed)!;
  return { type: b.type, props: { ...b.props }, meta: { origin: "teacher", starter: s.key, title: s.title, seed, base_w: b.w, base_h: b.h, ...(s.kind === "doodle" ? { doodle: s.doodle } : {}), ...(b.source ? { source: b.source } : {}) } };
}
const find = (key: string) => Object.values(STARTERS).flat().find((s) => s.key === key)!;

describe("library tiles", () => {
  it("every starter draws as a picture, with no broken numbers", () => {
    for (const s of new Set(Object.values(STARTERS).flat())) {
      const svg = starterArt(s);
      expect(svg, s.key).toMatch(/^<svg viewBox="0 0 [\d.]+ [\d.]+"|^<svg /);
      expect(svg, s.key).not.toContain("NaN");
    }
  });

  it("an unknown starter shows nothing instead of breaking", () => {
    expect(starterArt({ key: "d:nope", title: "Nope", kind: "doodle", doodle: "nope" })).toBeNull();
    expect(starterArt({ key: "c:nope", title: "Nope", kind: "component", component: "cmp_nope" })).toBeNull();
  });
});

describe("words on a placed drawing", () => {
  it("a doodle's part labels can be changed; the drawing is redrawn with them, the same size", () => {
    const s = placed(find("d:plant-cell"));
    const words = wordsOf(s)!;
    expect(words.map((w) => w.value)).toContain("vacuole");
    const vac = words.find((w) => w.value === "vacuole")!;
    const r = rewrite(s, { [vac.id]: "big vacuole" })!;
    expect(String(r.props.svg)).not.toBe(String(s.props.svg));
    expect(r.meta.labels).toMatchObject({ [vac.id]: "big vacuole" });
    expect(wordsOf({ ...s, ...r })!.find((w) => w.id === vac.id)!.value).toBe("big vacuole");
    expect(r.props.w).toBeCloseTo(Number(r.meta.base_w));
  });

  it("keeps the drawing's scale when it was resized on the board", () => {
    const s = placed(find("d:plant-cell"));
    const big = { ...s, props: { ...s.props, w: Number(s.props.w) * 2 } };
    const r = rewrite(big, { [wordsOf(s)![0]!.id]: "wall" })!;
    expect(Number(r.props.w)).toBeCloseTo(Number(r.meta.base_w) * 2);
  });

  it("a picture's name can be changed (an icon starter)", () => {
    const s = placed(find("i:server"));
    expect(wordsOf(s)).toEqual([{ id: "a", value: "Server" }]);
    const r = rewrite(s, { a: "API server" })!;
    expect(r.meta.title).toBe("API server");
    expect(String(r.props.svg)).not.toBe(String(s.props.svg));
  });

  it("a component's text settings can be changed, checked by the component", () => {
    const s = placed(find("c:cmp_flowchart"));
    expect(s.type).toBe(SHAPE_TYPES.component);
    const words = wordsOf(s)!;
    expect(words[0]).toEqual({ id: "steps.0", value: "Start" });
    const r = rewrite(s, { "steps.0": "Begin" })!;
    expect(JSON.parse(String(r.props.params)).steps[0]).toBe("Begin");
  });

  it("a component with no text settings has no words to change", () => {
    expect(wordsOf(placed(find("c:cmp_number_line")))).toBeNull();
  });

  it("nothing changed, or empty words, give no redraw; long words are cut", () => {
    const s = placed(find("i:server"));
    expect(rewrite(s, { a: "Server" })).toBeNull();
    expect(rewrite(s, { a: "   " })).toBeNull();
    expect(rewrite(s, {})).toBeNull();
    const r = rewrite(s, { a: `  ${"x".repeat(200)}  ` })!;
    expect(String(r.meta.title)).toHaveLength(WORD_MAX);
  });

  it("drawings that are not library starters, or are unknown, have no words here", () => {
    const s = placed(find("d:plant-cell"));
    expect(wordsOf({ ...s, meta: { ...s.meta, starter: undefined } })).toBeNull();
    expect(wordsOf({ ...s, meta: { ...s.meta, doodle: "gone" } })).toBeNull();
    expect(rewrite({ ...s, meta: { ...s.meta, doodle: "gone" } }, { x: "y" })).toBeNull();
    expect(wordsOf({ type: SHAPE_TYPES.freeform, props: {}, meta: { starter: "x" } })).toBeNull();
    expect(wordsOf({ type: SHAPE_TYPES.component, props: { params: "not json" }, meta: { starter: "x" } })).toBeNull();
  });
});

describe("words on a placed drawing: the rest", () => {
  it("a bigger diagram keeps its name when one of its words changes", () => {
    const b = buildShape({ kind: "diagram", title: "Flow", nodes: [{ id: "a", label: "App" }, { id: "b", label: "Db" }], edges: [{ from: "a", to: "b" }] }, "s")!;
    const s: Placed = { type: b.type, props: { ...b.props }, meta: { starter: "x", seed: "s", base_w: b.w, source: b.source } };
    const r = rewrite(s, { b: "Database" })!;
    expect(r.meta.title).toBe("Flow");
    expect((r.meta.source as { nodes: { label: string }[] }).nodes.map((n) => n.label)).toEqual(["App", "Database"]);
  });

  it("a component's plain text setting, and settings the component refuses", () => {
    const base = placed(find("c:cmp_flowchart"));
    const params = JSON.parse(String(base.props.params));
    const titled = { ...base, props: { ...base.props, params: JSON.stringify({ ...params, note: "hi" }) } };
    expect(wordsOf(titled)!.at(-1)).toEqual({ id: "note", value: "hi" });
    expect(rewrite(titled, { note: "hello" })).not.toBeNull();
    const broken = { ...base, props: { ...base.props, params: JSON.stringify({ ...params, decisionIndex: -9 }) } };
    expect(rewrite(broken, { "steps.0": "Begin" })).toBeNull();
    const gone = { ...base, props: { ...base.props, component: "cmp_gone" } };
    expect(rewrite(gone, { "steps.0": "Begin" })).toBeNull();
  });

  it("settings that are not words (numbers, lists of numbers, a list) are left alone", () => {
    expect(wordsOf(placed(find("c:cmp_binary_tree")))).toBeNull();
    const s = placed(find("c:cmp_flowchart"));
    expect(wordsOf({ ...s, props: { ...s.props, params: "[\"a\"]" } })).toBeNull();
    expect(wordsOf({ ...s, props: { ...s.props, params: "null" } })).toBeNull();
  });
});
