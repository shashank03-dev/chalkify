// Parses and validates the model's JSON into a Decision. Anything off-spec becomes "none":
// a wrong drawing on a live board is worse than no drawing.
import { z } from "zod";
import { resolveComponent } from "./catalog";
import { DECISION_MAX_ITEMS, NONE, type Decision, type Item } from "./types";

export const LIMITS = { title: 80, note: 140, tex: 300, variables: 4, symbol: 12, meaning: 40, nodes: 8, label: 40, edges: 12 } as const;

const str = (max: number) => z.string().trim().min(1).max(max);

const Raw = z.object({
  action: z.enum(["none", "draw", "undo", "replace_last"]),
  confidence: z.number().catch(0),
  items: z.array(z.unknown()).optional(),
  item: z.unknown().optional(), // tolerate the single-item shape too
});

const Component = z.object({ kind: z.literal("component"), component: z.string(), params: z.unknown().optional(), title: str(LIMITS.title).optional() });
const Formula = z.object({
  kind: z.literal("formula"),
  tex: str(LIMITS.tex),
  title: str(LIMITS.title).optional(),
  variables: z.array(z.object({ symbol: str(LIMITS.symbol), meaning: str(LIMITS.meaning) })).max(LIMITS.variables).catch([]).optional(),
});
const Diagram = z.object({
  kind: z.literal("diagram"),
  title: str(LIMITS.title),
  nodes: z.array(z.object({ id: str(32), label: str(LIMITS.label) })).min(2).max(LIMITS.nodes),
  edges: z.array(z.object({ from: str(32), to: str(32), label: z.string().trim().max(LIMITS.label).optional() })).max(LIMITS.edges).catch([]).optional(),
});
const Note = z.object({ kind: z.literal("note"), style: z.enum(["heading", "text"]).catch("text"), text: str(LIMITS.note) });
const AnyItem = z.discriminatedUnion("kind", [Component, Formula, Diagram, Note]);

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
      return { kind: "formula", tex: i.tex, variables, title: i.title ?? i.tex };
    }
    case "diagram": {
      const ids = new Set(i.nodes.map((n) => n.id));
      const edges = (i.edges ?? []).filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to).map((e) => (e.label ? e : { from: e.from, to: e.to }));
      return { kind: "diagram", title: i.title, nodes: i.nodes, edges };
    }
    case "note":
      return { kind: "note", style: i.style, text: i.text };
  }
}

export function parseDecision(text: string): Decision {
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
  const raw = r.data.items ?? (r.data.item === undefined ? [] : [r.data.item]);
  const items = raw.slice(0, DECISION_MAX_ITEMS).map(toItem).filter((i): i is Item => i !== null);
  return items.length ? { action, confidence, items } : NONE;
}
