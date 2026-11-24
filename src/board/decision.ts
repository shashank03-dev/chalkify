// Parses and validates the model's JSON into a Decision. Anything off-spec becomes "none":
// a wrong drawing on a live board is worse than no drawing.
import { z } from "zod";
import { TONE_NAMES, type Tone } from "@/library/design";
import { doodleCatalog } from "@/library/doodles";
import { ICON_IDS } from "@/library/icons";
import { shapeKind } from "@/library/shapes";
import { resolveComponent } from "./catalog";
import { DECISION_MAX_ITEMS, DECISION_MAX_OPS, NONE, type BoardItem, type Decision, type Item, type Op, type Target } from "./types";

export const LIMITS = { title: 80, note: 140, tex: 300, variables: 4, symbol: 12, meaning: 40, nodes: 8, label: 40, edges: 12 } as const;

const str = (max: number) => z.string().trim().min(1).max(max);
/** An unknown colour is dropped (normal ink), never a reason to lose the drawing. */
const color = z.enum(TONE_NAMES).optional().catch(undefined);
const withColor = <const T extends object>(item: T, c: Tone | undefined): T & { color?: Tone } => (c && c !== "ink" ? { ...item, color: c } : item);

const Raw = z.object({
  action: z.enum(["none", "draw", "undo", "replace_last", "command"]),
  confidence: z.number().catch(0),
  items: z.array(z.unknown()).optional(),
  item: z.unknown().optional(), // tolerate the single-item shape too
  ops: z.array(z.unknown()).optional(),
  target: z.unknown().optional(),
});

const RawOp = z.object({
  op: z.enum(["clear", "zoom_in", "zoom_out", "zoom_fit", "back", "remove", "zoom_to", "highlight", "enlarge", "shrink"]),
  target: z.unknown().optional(),
});
const TARGETED = new Set(["remove", "zoom_to", "highlight", "enlarge", "shrink"]);

/**
 * The model names drawings by the short refs the prompt listed ("s3", or "s3.root" for a part).
 * Maps a ref back to the real id; an unknown drawing is null, an unknown part falls back to the whole drawing.
 */
export function resolveRef(ref: unknown, board: BoardItem[]): Target | null {
  if (typeof ref !== "string") return null;
  const m = /^s(\d+)(?:\.(.+))?$/.exec(ref.trim());
  const item = m ? board[Number(m[1]) - 1] : undefined;
  if (!item) return null;
  const part = m![2];
  return part && item.parts?.some((p) => p.id === part) ? { id: item.id, part } : { id: item.id };
}

function toOp(raw: unknown, board: BoardItem[]): Op | null {
  const p = RawOp.safeParse(raw);
  if (!p.success) return null;
  const { op } = p.data;
  if (!TARGETED.has(op)) return { op } as Op;
  const target = resolveRef(p.data.target, board);
  return target ? ({ op, target } as Op) : null;
}

const Component = z.object({ kind: z.literal("component"), component: z.string(), params: z.unknown().optional(), title: str(LIMITS.title).optional() });
const Formula = z.object({
  kind: z.literal("formula"),
  tex: str(LIMITS.tex),
  title: str(LIMITS.title).optional(),
  variables: z.array(z.object({ symbol: str(LIMITS.symbol), meaning: str(LIMITS.meaning) })).max(LIMITS.variables).catch([]).optional(),
  color,
});
const Diagram = z.object({
  kind: z.literal("diagram"),
  title: str(LIMITS.title),
  nodes: z.array(z.object({ id: str(32), label: str(LIMITS.label), icon: z.string().optional().catch(undefined), color })).min(2).max(LIMITS.nodes),
  edges: z.array(z.object({ from: str(32), to: str(32), label: z.string().trim().max(LIMITS.label).optional() })).max(LIMITS.edges).catch([]).optional(),
  color,
});
const Note = z.object({ kind: z.literal("note"), style: z.enum(["heading", "text"]).catch("text"), text: str(LIMITS.note), color });
const Doodle = z.object({ kind: z.literal("doodle"), doodle: str(60), title: str(LIMITS.title).optional() });
const Shape = z.object({ kind: z.literal("shape"), shape: z.string(), label: z.string().trim().max(LIMITS.label).optional().catch(undefined), title: str(LIMITS.title).optional(), color });
const AnyItem = z.discriminatedUnion("kind", [Component, Formula, Diagram, Note, Doodle, Shape]);

const DOODLE_IDS = new Map(doodleCatalog().map((d) => [d.id, d]));

function toItem(raw: unknown): Item | null {
  const p = AnyItem.safeParse(raw);
  if (!p.success) return null;
  const i = p.data;
  switch (i.kind) {
    case "component": {
      const ref = resolveComponent(i.component, i.params);
      return ref ? { kind: "component", ...ref, title: i.title ?? i.component } : null;
    }
    case "formula": {
      // Meaning cards only for symbols that actually appear in the formula.
      const variables = (i.variables ?? []).filter((v) => i.tex.includes(v.symbol));
      return withColor({ kind: "formula", tex: i.tex, variables, title: i.title ?? i.tex }, i.color);
    }
    case "diagram": {
      const ids = new Set(i.nodes.map((n) => n.id));
      const edges = (i.edges ?? []).filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to).map((e) => (e.label ? e : { from: e.from, to: e.to }));
      // An icon outside the list is dropped (the node keeps its words), never a reason to lose the diagram.
      const nodes = i.nodes.map((n) => {
        const icon = n.icon?.trim().toLowerCase();
        return withColor({ id: n.id, label: n.label, ...(icon && ICON_IDS.has(icon) ? { icon } : {}) }, n.color);
      });
      return withColor({ kind: "diagram", title: i.title, nodes, edges }, i.color);
    }
    case "note":
      return withColor({ kind: "note", style: i.style, text: i.text }, i.color);
    case "doodle": {
      // Exact id, ignoring case and spaces vs dashes ("Plant cell" = "plant-cell"). Never a loose word match:
      // "binary tree" must not become the botanical tree.
      const id = i.doodle.trim().toLowerCase().replace(/[\s_]+/g, "-");
      const d = DOODLE_IDS.get(id);
      if (d) return { kind: "doodle", doodle: d.id, title: i.title ?? d.title };
      // One thing with no doodle but an icon ("draw a book"): that picture alone, never nothing and never a box.
      if (!ICON_IDS.has(id)) return null;
      const name = id.replace(/-/g, " ");
      return { kind: "diagram", title: i.title ?? name, nodes: [{ id: "a", label: name, icon: id }], edges: [] };
    }
    case "shape": {
      // Only the real shape names (and plain synonyms like "oval"): an unknown word is not drawn as some other shape.
      const shape = shapeKind(i.shape);
      if (!shape) return null;
      return withColor({ kind: "shape", shape, title: i.title ?? (i.label || shape), ...(i.label ? { label: i.label } : {}) }, i.color);
    }
  }
}

/** `board` is the list the prompt showed, in the same order, so refs like "s3" can be resolved. */
export function parseDecision(text: string, board: BoardItem[] = []): Decision {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return NONE;
  }
  const r = Raw.safeParse(json);
  if (!r.success) return NONE;
  const confidence = Math.min(1, Math.max(0, r.data.confidence));
  const { action } = r.data;
  if (action === "none") return NONE;
  if (action === "undo") return { action, confidence, items: [] };
  const ops = (r.data.ops ?? []).slice(0, 10).map((o) => toOp(o, board)).filter((o): o is Op => o !== null).slice(0, DECISION_MAX_OPS);
  // "Draw X" answered as an order with the drawing inside it ({"op":"draw","items":[...]}): it is a draw.
  const nested = (r.data.ops ?? []).flatMap((o) => (o && typeof o === "object" && (o as { op?: unknown }).op === "draw" && Array.isArray((o as { items?: unknown }).items) ? (o as { items: unknown[] }).items : []));
  if (action === "command" && !nested.length) return ops.length ? { action, confidence, items: [], ops } : NONE;
  const raw = action === "command" ? nested : r.data.items ?? (r.data.item === undefined ? [] : [r.data.item]);
  const items = raw.slice(0, DECISION_MAX_ITEMS).map(toItem).filter((i): i is Item => i !== null);
  if (!items.length) return ops.length ? { action: "command", confidence, items: [], ops } : NONE;
  const replaces = action === "replace_last" ? resolveRef(r.data.target, board) : null;
  return { action: action === "command" ? "draw" : action, confidence, items, ...(ops.length ? { ops } : {}), ...(replaces ? { replaces } : {}) };
}
