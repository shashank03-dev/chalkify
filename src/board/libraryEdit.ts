// The words on a drawing placed from the library, and the drawing redrawn with new ones. A library doodle's part
// labels, a picture's name (one-node diagram), a component's text settings (a flowchart's steps). The same renderers
// draw it again, so a fixed typo looks exactly like the original. Pure: the library panel applies what this returns.
import { boilMarkup, MOTION } from "@/canvas/animation/motion";
import { SHAPE_TYPES } from "@/canvas/shapes/mapping";
import { DOODLES } from "@/library/doodles";
import { renderDoodleData } from "@/library/doodles/engine";
import { registry } from "@/library/registry";
import { buildShape } from "./tldrawPort";
import type { DiagramNode } from "./plan";

/** One editable word or line on a drawing. */
export interface Word { id: string; value: string }
/** What a drawing looks like to this module (a tldraw shape's type, props and meta). */
export interface Placed { type: string; props: Record<string, unknown>; meta: Record<string, unknown> }
/** The props and meta to write back. */
export interface Rewritten { props: Record<string, unknown>; meta: Record<string, unknown> }

/** Longest a word may be: the drawing's labels are short. */
export const WORD_MAX = 60;

const doodleOf = (id: unknown) => DOODLES.find((d) => d.id === id);
const clean = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, WORD_MAX);

function parseParams(s: unknown): Record<string, unknown> {
  try { const v = JSON.parse(String(s)); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return {}; }
}

/** A component's text settings, flattened: `steps.0`, `steps.1`, `label`. */
function textParams(params: Record<string, unknown>): Word[] {
  return Object.entries(params).flatMap(([k, v]) =>
    typeof v === "string" ? [{ id: k, value: v }] : Array.isArray(v) && v.every((x) => typeof x === "string") ? v.map((x, i) => ({ id: `${k}.${i}`, value: x as string })) : []);
}

/** The words on a placed library drawing, or null when it has none this can change. */
export function wordsOf(s: Placed): Word[] | null {
  if (!s.meta.starter) return null;
  if (typeof s.meta.doodle === "string") {
    const d = doodleOf(s.meta.doodle);
    if (!d) return null;
    const labels = (s.meta.labels ?? {}) as Record<string, string>;
    return d.parts.map((p) => ({ id: p.id, value: labels[p.id] ?? p.label }));
  }
  const src = s.meta.source as { kind?: string; nodes?: DiagramNode[] } | undefined;
  if (src?.kind === "diagram" && src.nodes) return src.nodes.map((n) => ({ id: n.id, value: n.label }));
  if (s.type === SHAPE_TYPES.component) {
    const w = textParams(parseParams(s.props.params));
    return w.length ? w : null;
  }
  return null;
}

/** The drawing with `values` (word id → new text). Null when nothing changed or the new words don't fit the drawing. */
export function rewrite(s: Placed, values: Record<string, string>): Rewritten | null {
  const before = wordsOf(s);
  if (!before) return null;
  const next = Object.fromEntries(before.map((w) => [w.id, clean(values[w.id] ?? w.value) || w.value]));
  if (before.every((w) => next[w.id] === w.value)) return null;
  // How much it was resized on the board (placed starters keep their drawn size in base_w).
  const k = Number(s.props.w) / Number(s.meta.base_w);

  if (typeof s.meta.doodle === "string") {
    const d = doodleOf(s.meta.doodle)!;
    const relabelled = { ...d, parts: d.parts.map((p) => ({ ...p, label: next[p.id]! })) };
    const seed = String(s.meta.seed);
    const v = Array.from({ length: MOTION.boilVariants }, (_, i) => renderDoodleData(relabelled, { seed, variant: i, labels: true }));
    const r = v[0]!;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${r.w}" height="${r.h}" viewBox="0 0 ${r.w} ${r.h}" aria-label="${d.title.replace(/[<>&"]/g, "")}">${boilMarkup(v.map((x) => x.svg))}</svg>`;
    return { props: { svg, w: r.w * k, h: r.h * k }, meta: { ...s.meta, labels: next, base_w: r.w, base_h: r.h } };
  }

  const src = s.meta.source as { kind: string; title: string; nodes?: DiagramNode[]; edges: { from: string; to: string }[] } | undefined;
  if (src?.kind === "diagram" && src.nodes) {
    const nodes = src.nodes.map((n) => ({ ...n, label: next[n.id]! }));
    // A picture (one node) is named by its words; a bigger diagram keeps its name.
    const title = nodes.length === 1 ? nodes[0]!.label : src.title;
    const b = buildShape({ kind: "diagram", title, nodes, edges: src.edges }, String(s.meta.seed))!; // a diagram always builds
    return { props: { svg: b.props.svg, w: b.w * k, h: b.h * k }, meta: { ...s.meta, title, base_w: b.w, base_h: b.h, source: b.source } };
  }

  // A component: its text settings back into its params, checked by the component itself.
  const params = parseParams(s.props.params);
  for (const [id, value] of Object.entries(next)) {
    const [key, i] = id.split(".");
    if (i === undefined) params[key!] = value;
    else (params[key!] as string[])[Number(i)] = value;
  }
  const c = registry.get(String(s.props.component), String(s.props.version));
  const ok = c?.params.safeParse(params);
  return ok?.success ? { props: { params: JSON.stringify(ok.data) }, meta: s.meta } : null;
}
