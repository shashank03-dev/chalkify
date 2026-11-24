// Shared types for the voice board: what the model decides and what the board holds.

export type Item =
  | { kind: "component"; component: string; version: string; params: Record<string, unknown>; title: string }
  | { kind: "formula"; tex: string; variables: { symbol: string; meaning: string }[]; title: string }
  | { kind: "diagram"; title: string; nodes: { id: string; label: string }[]; edges: { from: string; to: string; label?: string }[] }
  | { kind: "note"; style: "heading" | "text"; text: string };

export type Action = "none" | "draw" | "undo" | "replace_last";

export interface Decision {
  action: Action;
  confidence: number;
  /** In the order the teacher said them; empty for none and undo. At most DECISION_MAX_ITEMS. */
  items: Item[];
}

export const DECISION_MAX_ITEMS = 3;

/** An AI drawing on the board, as the model sees it. */
export interface BoardItem {
  id: string;
  kind: Item["kind"];
  title: string;
  /** A note written as the lesson's topic heading (it names the topic; it does not cover what is taught under it). */
  heading?: boolean;
  /** Content key (see itemKey): the same key twice is a duplicate. */
  key?: string;
}

export interface DecideContext {
  /** Last ~30 s of final transcript, including `fresh`. */
  recent: string;
  /** What the teacher said since the last decision: only this may trigger a drawing. */
  fresh: string;
  /** Most recent AI drawings, oldest first. */
  board: BoardItem[];
}

export type DecideResult = { ok: true; decision: Decision; ms: number } | { ok: false; error: "busy" | "failed" | "limited" };

export const NONE: Decision = { action: "none", confidence: 0, items: [] };

export function itemTitle(item: Item): string {
  return item.kind === "note" ? item.text : item.title;
}

/** Loose text compare: case, punctuation and apostrophes ("Newton's" = "Newtons") do not matter. */
export const normText = (s: string) => s.toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * What a drawing shows, independent of the name the model gave it. Two items with the same key are the
 * same drawing: same formula (TeX, spacing ignored), same component with the same settings, same note text,
 * same diagram nodes. A heading and a formula about the same topic have different keys.
 */
export function itemKey(item: Item): string {
  switch (item.kind) {
    case "formula": return `formula:${item.tex.replace(/\s+/g, "")}`;
    case "component": return `component:${item.component}:${JSON.stringify(item.params)}`;
    case "note": return `note:${normText(item.text)}`;
    case "diagram": return `diagram:${item.nodes.map((n) => normText(n.label)).join("|")}`;
  }
}
