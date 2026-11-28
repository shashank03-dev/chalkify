// Pure geometry and merging for the board tools: where a drawing goes relative to another ("a square inside the
// circle"), how a diagram grows (add_to), and the arrow between two drawings (connect). No editor, no DOM.
import type { Rect } from "@contracts/types";
import { DIAGRAM, boiled, dashPaths, esc, oneStroke } from "@/library/design";
import { arrow, path, text } from "@/library/svg";
import { HAND, handStrokes } from "@/canvas/handwriting/handwriting";
import type { DiagramEdge, DiagramNode, Relation } from "./plan";

export const COMPOSE = {
  /** Gap between drawings placed side by side. */
  gap: 48,
  /** Share of a round drawing's box that is safely inside it (a circle's inscribed square is ~0.7). */
  innerRound: 0.62,
  /** Share of a boxy drawing's box that is inside it, leaving its outline and label clear. */
  innerBox: 0.78,
  /** How far an enclosing drawing reaches past what it encloses. */
  around: 1.3,
  /** Shortest arrow connect draws, and the room each letter of its label needs (18 px hand lettering). */
  minArrow: 72,
  letterPx: 11,
} as const;

/** How long an arrow must be for its head and its label to read clearly. */
export const arrowRoom = (label?: string) => Math.max(COMPOSE.minArrow, (label?.trim().length ?? 0) * COMPOSE.letterPx + 40);

/**
 * The box a drawing of size `size` takes when placed `relation` to the drawing at `of`. Inside and around keep the
 * drawing's proportions and scale it to fit; beside, above and below keep its size and centre it on that side.
 * `roundAnchor`: the drawing it goes inside is round (circle, ellipse, star...), so less of its box is inside it.
 * `roundSelf`: the new drawing is round, so to enclose a box it must reach its corners.
 */
export function placeRect(size: { w: number; h: number }, of: Rect, relation: Relation, roundAnchor = false, roundSelf = false): Rect {
  const cx = of.x + of.w / 2, cy = of.y + of.h / 2;
  const centred = (w: number, h: number): Rect => ({ x: cx - w / 2, y: cy - h / 2, w, h });
  const w = Math.max(1, size.w), h = Math.max(1, size.h);
  switch (relation) {
    case "inside": {
      const f = roundAnchor ? COMPOSE.innerRound : COMPOSE.innerBox;
      const k = Math.min((of.w * f) / w, (of.h * f) / h);
      return centred(w * k, h * k);
    }
    case "around": {
      // A round outline must reach the corners of what it encloses (the diagonal); a box only its sides.
      const need = roundSelf ? { w: Math.hypot(of.w, of.h), h: Math.hypot(of.w, of.h) } : { w: of.w, h: of.h };
      const k = Math.max((need.w * COMPOSE.around) / w, (need.h * COMPOSE.around) / h);
      return centred(w * k, h * k);
    }
    case "left_of": return { x: of.x - COMPOSE.gap - w, y: cy - h / 2, w, h };
    case "right_of": return { x: of.x + of.w + COMPOSE.gap, y: cy - h / 2, w, h };
    case "above": return { x: cx - w / 2, y: of.y - COMPOSE.gap - h, w, h };
    case "below": return { x: cx - w / 2, y: of.y + of.h + COMPOSE.gap, w, h };
  }
}

/** The diagram after add_to, and which parts are new (they draw in; the old ones stay as they are). */
export interface Grown { nodes: DiagramNode[]; edges: DiagramEdge[]; added: { nodes: string[]; edges: DiagramEdge[] } }

/**
 * Merges new nodes and arrows into a diagram. A node whose id is taken by a different thing gets a fresh id (its
 * new arrows follow it); one with the same id and label is the same node. Arrows must join two nodes of the merged
 * diagram, never a node to itself, and an arrow that already exists is not drawn twice. Null when nothing is new.
 */
export function growDiagram(old: { nodes: DiagramNode[]; edges: DiagramEdge[] }, nodes: DiagramNode[], edges: DiagramEdge[], maxNodes = 12): Grown | null {
  const merged = [...old.nodes];
  const rename = new Map<string, string>();
  const addedNodes: string[] = [];
  const norm = (s: string) => s.trim().toLowerCase();
  for (const n of nodes) {
    const same = merged.find((m) => m.id === n.id);
    if (same && norm(same.label) === norm(n.label)) continue;
    const byLabel = merged.find((m) => norm(m.label) === norm(n.label));
    if (byLabel) { rename.set(n.id, byLabel.id); continue; } // already there under another id: join to it
    if (merged.length >= maxNodes) continue;
    let id = n.id;
    for (let i = 2; merged.some((m) => m.id === id); i++) id = `${n.id}${i}`;
    if (id !== n.id) rename.set(n.id, id);
    merged.push({ ...n, id });
    addedNodes.push(id);
  }
  const ids = new Set(merged.map((n) => n.id));
  const key = (e: DiagramEdge) => `${e.from}\u0000${e.to}`;
  const have = new Set(old.edges.map(key));
  const addedEdges: DiagramEdge[] = [];
  for (const e of edges) {
    const from = rename.get(e.from) ?? e.from, to = rename.get(e.to) ?? e.to;
    const edge: DiagramEdge = e.label ? { from, to, label: e.label } : { from, to };
    if (!ids.has(from) || !ids.has(to) || from === to || have.has(key(edge))) continue;
    have.add(key(edge));
    addedEdges.push(edge);
  }
  if (!addedNodes.length && !addedEdges.length) return null;
  return { nodes: merged, edges: [...old.edges, ...addedEdges], added: { nodes: addedNodes, edges: addedEdges } };
}

const f1 = (v: number) => Number(v.toFixed(1));
/** Arrow labels are hand lettering at this size. */
const LABEL_PX = 18;

/** Where the segment from the centre of `r` towards `to` leaves `r`, plus a small gap. */
export function exitPoint(r: Rect, to: { x: number; y: number }, gap = 10): { x: number; y: number } {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = to.x - cx, dy = to.y - cy, len = Math.hypot(dx, dy) || 1;
  const t = Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity);
  return { x: cx + dx * Math.min(t, 1) + (dx / len) * gap, y: cy + dy * Math.min(t, 1) + (dy / len) * gap };
}

/**
 * An arrow from one drawing's edge to the other's, as a standalone boiled svg in the house hand, with its page box
 * and its path in the svg's own coordinates (for the flow motion). Null when the drawings touch or overlap.
 */
export function connector(a: Rect, b: Rect, label?: string): { x: number; y: number; w: number; h: number; svg: string; points: { x: number; y: number }[] } | null {
  const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const p = exitPoint(a, cb), q = exitPoint(b, ca);
  // The points crossed over: the drawings overlap, there is no room for an arrow between them.
  if ((q.x - p.x) * (cb.x - ca.x) + (q.y - p.y) * (cb.y - ca.y) <= 0) return null;
  const words = label?.trim();
  // The label sits above a level arrow, centred on it; beside a steep one. Never over either end.
  const level = Math.abs(q.x - p.x) >= Math.abs(q.y - p.y), mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
  const at = level ? { x: mx, y: my - 14, anchor: "middle" as const } : { x: mx + 14, y: my + 6, anchor: "start" as const };
  // The box holds the arrow and all of its label: the svg clips whatever lies outside it.
  const lw = words ? handStrokes(words, { fontPx: LABEL_PX, seed: "w" }).width + HAND.padLeft * LABEL_PX * 2 : 0;
  const lx = level ? at.x - lw / 2 : at.x - HAND.padLeft * LABEL_PX;
  const pad = 40, m = 8;
  const x = Math.min(p.x, q.x) - pad, y = Math.min(p.y, q.y) - pad;
  const x2 = Math.max(Math.max(p.x, q.x) + pad, words ? lx + lw + m : -Infinity), y2 = Math.max(p.y, q.y) + pad;
  const left = Math.min(x, words ? lx - m : Infinity), top = Math.min(y, words ? at.y - LABEL_PX * 1.3 - m : Infinity);
  const w = Math.ceil(x2 - left), h = Math.ceil(y2 - top);
  const s = { x: f1(p.x - left), y: f1(p.y - top) }, e = { x: f1(q.x - left), y: f1(q.y - top) };
  const caption = () => (words ? text(f1(at.x - left), f1(at.y - top), words, LABEL_PX, at.anchor) : "");
  const body = () => arrow(s.x, s.y, e.x, e.y, DIAGRAM.stroke.normal) + caption();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="${esc(words ? `arrow: ${words}` : "arrow")}">${boiled(body)}</svg>`;
  return { x: left, y: top, w, h, svg, points: [s, e] };
}

/** The link between a drawing and its second take: a dashed curve, bowed, with "or" beside its middle. */
export const OR_LINK = { label: "or", bow: 0.2, dash: 14, gap: 10, samples: 24, labelGap: 20 } as const;

/**
 * The "or" link from drawing `a` to its second take `b`: a dashed hand-drawn curve between their edges, no arrow head
 * (neither comes from the other), "or" written beside its middle. Same box and path shape as connector. Null when the
 * drawings touch or overlap.
 */
export function orLink(a: Rect, b: Rect): ReturnType<typeof connector> {
  const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const p = exitPoint(a, cb), q = exitPoint(b, ca);
  if ((q.x - p.x) * (cb.x - ca.x) + (q.y - p.y) * (cb.y - ca.y) <= 0) return null;
  const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy);
  // Bowed to the side that points up the board (or left when the link is upright), so "or" sits over the curve.
  let n = { x: -dy / len, y: dx / len };
  if (n.y > 0 || (n.y === 0 && n.x > 0)) n = { x: -n.x, y: -n.y };
  const bow = len * OR_LINK.bow, c = { x: (p.x + q.x) / 2 + n.x * bow, y: (p.y + q.y) / 2 + n.y * bow };
  const at = (t: number) => ({ x: (1 - t) ** 2 * p.x + 2 * (1 - t) * t * c.x + t ** 2 * q.x, y: (1 - t) ** 2 * p.y + 2 * (1 - t) * t * c.y + t ** 2 * q.y });
  const pts = Array.from({ length: OR_LINK.samples + 1 }, (_, i) => at(i / OR_LINK.samples));
  const mid = at(0.5), lab = { x: mid.x + n.x * OR_LINK.labelGap, y: mid.y + n.y * OR_LINK.labelGap + LABEL_PX * 0.35 };
  const lw = handStrokes(OR_LINK.label, { fontPx: LABEL_PX, seed: "w" }).width + HAND.padLeft * LABEL_PX * 2;
  const pad = 24;
  const left = Math.min(...pts.map((v) => v.x), lab.x - lw / 2) - pad, top = Math.min(...pts.map((v) => v.y), lab.y - LABEL_PX * 1.3) - pad;
  const w = Math.ceil(Math.max(...pts.map((v) => v.x), lab.x + lw / 2) + pad - left), h = Math.ceil(Math.max(...pts.map((v) => v.y), lab.y) + pad - top);
  const local = pts.map((v) => ({ x: f1(v.x - left), y: f1(v.y - top) }));
  const body = () => oneStroke(dashPaths(local, OR_LINK.dash, OR_LINK.gap).map((d) => path(d, "none", DIAGRAM.stroke.thin)).join("")) + text(f1(lab.x - left), f1(lab.y - top), OR_LINK.label, LABEL_PX, "middle");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="or">${boiled(body)}</svg>`;
  return { x: left, y: top, w, h, svg, points: local };
}
