// Pure geometry and merging for the board tools: where a drawing goes relative to another ("a square inside the
// circle"), how a diagram grows (add_to), and the arrow between two drawings (connect). No editor, no DOM.
import type { Rect } from "@contracts/types";
import { DIAGRAM, boiled, esc } from "@/library/design";
import { arrow, text } from "@/library/svg";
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
export function placeRect(size: { w: number; h: number }, of: Rect, relation: Relation, roundAnchor = false, roundSelf = false, gap: number = COMPOSE.gap): Rect {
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
    case "left_of": return { x: of.x - gap - w, y: cy - h / 2, w, h };
    case "right_of": return { x: of.x + of.w + gap, y: cy - h / 2, w, h };
    case "above": return { x: cx - w / 2, y: of.y - gap - h, w, h };
    case "below": return { x: cx - w / 2, y: of.y + of.h + gap, w, h };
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

/**
 * The mark between a drawing and its second take: one big handwritten "or" in grey, centred in the gap, no line.
 * It was a dashed curve with a small "or": the drawings' own padding left the curve touching neither, and it read as a
 * stray mark (seen live 2026-11-30); Shashank picked the word alone. `room`: how far a take sits from its original,
 * so the word has space (at the normal 48 px gap it had none).
 */
export const OR_LINK = { label: "or", size: 34, color: "#6b6f7b", room: 160 } as const;

/**
 * The "or" between drawing `a` and its take `b`: centred between their facing edges. Null when they touch or overlap
 * (no gap to sit in). `points` is the gap's two edge points, so it follows the drawings like any link.
 */
export function orLink(a: Rect, b: Rect): ReturnType<typeof connector> {
  const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const p = exitPoint(a, cb), q = exitPoint(b, ca);
  if ((q.x - p.x) * (cb.x - ca.x) + (q.y - p.y) * (cb.y - ca.y) <= 0) return null;
  const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  const px = OR_LINK.size, lw = handStrokes(OR_LINK.label, { fontPx: px }).width + HAND.padLeft * px * 2;
  const w = Math.ceil(lw + 16), h = Math.ceil(px * 1.6);
  const left = mid.x - w / 2, top = mid.y - h / 2;
  const body = () => text(f1(w / 2), f1(h / 2 + px * 0.35), OR_LINK.label, px, "middle", OR_LINK.color);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="or">${boiled(body)}</svg>`;
  return { x: left, y: top, w, h, svg, points: [{ x: f1(p.x - left), y: f1(p.y - top) }, { x: f1(q.x - left), y: f1(q.y - top) }] };
}

/** Where on a drawing (or one part of it) an annotation points, when no named part is the thing. */
export const SPOTS = ["top_left", "top", "top_right", "left", "middle", "right", "bottom_left", "bottom", "bottom_right"] as const;
export type Spot = (typeof SPOTS)[number];

/**
 * Annotations: the label's lettering, how far it sits outside the drawing, the gap between two labels stacked on one
 * side, the arrow's pen and head, and how far in from the edge a spot is (a spot at the very corner of a round
 * drawing's box points at nothing).
 */
export const NOTE_MARK = { px: 22, gap: 44, stack: 10, pen: DIAGRAM.stroke.normal, head: 14, inset: 0.22, tries: 12 } as const;

/** The point `spot` names inside `r`: a third of the way in from its sides, or its middle. */
export function spotPoint(r: Rect, spot: Spot = "middle"): { x: number; y: number } {
  const fx = spot.endsWith("left") ? NOTE_MARK.inset : spot.endsWith("right") ? 1 - NOTE_MARK.inset : 0.5;
  const fy = spot.startsWith("top") ? NOTE_MARK.inset : spot.startsWith("bottom") ? 1 - NOTE_MARK.inset : 0.5;
  return { x: r.x + r.w * fx, y: r.y + r.h * fy };
}

const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
/** Whether the straight line from `p` to `q` passes through the inside of `r` (clipped against its four sides). */
const crosses = (p: { x: number; y: number }, q: { x: number; y: number }, r: Rect) => {
  const dx = q.x - p.x, dy = q.y - p.y;
  let t0 = 0, t1 = 1;
  for (const [d, gap] of [[-dx, p.x - r.x], [dx, r.x + r.w - p.x], [-dy, p.y - r.y], [dy, r.y + r.h - p.y]] as const) {
    if (d === 0) { if (gap <= 0) return false; continue; } // parallel to this side, and outside it (or on it)
    const t = gap / d;
    if (d < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
  }
  return t0 < t1;
};

/**
 * An annotation on a drawing (whose box, with what is joined to it, is `drawing`): a short handwritten label outside
 * it, on the side the point is on (right when it is in the middle), level with the point, and an arrow from the
 * label to the point. When the label would sit on one of the `taken` boxes (the drawing's own labels and its other
 * annotations), or its arrow would run through one, it moves a row down, then up, until it is clear. `label` is the
 * label's own box, so the next one can keep clear of it. Where it can, the arrow also misses the `avoid` boxes (the
 * drawing's other parts: an arrow across them reads as pointing at them). Page coordinates.
 */
export function noteMark(drawing: Rect, point: { x: number; y: number }, words: string, taken: readonly Rect[] = [], avoid: readonly Rect[] = []): { x: number; y: number; w: number; h: number; svg: string; label: Rect; points: { x: number; y: number }[] } {
  const px = NOTE_MARK.px, label = words.trim();
  const lw = handStrokes(label, { fontPx: px, seed: "w" }).width + HAND.padLeft * px * 2, lh = px * 1.5;
  const left = point.x < drawing.x + drawing.w * 0.4;
  const x = left ? drawing.x - NOTE_MARK.gap - lw : drawing.x + drawing.w + NOTE_MARK.gap;
  const y0 = Math.min(Math.max(point.y - lh / 2, drawing.y), drawing.y + drawing.h - lh);
  // The arrow leaves the label's inner edge, level with its words, and ends on the point.
  const start = (b: Rect) => ({ x: left ? b.x + b.w + 6 : b.x - 6, y: b.y + lh / 2 });
  const blocked = (b: Rect, also: readonly Rect[]) => taken.some((t) => hits(t, b) || crosses(start(b), point, t)) || also.some((t) => crosses(start(b), point, t));
  const row = (i: number): Rect => ({ x, y: y0 + Math.ceil(i / 2) * (i % 2 ? 1 : -1) * (lh + NOTE_MARK.stack), w: lw, h: lh });
  // 0, +1, -1, +2, -2 ... rows away: first a row whose arrow also misses the drawing's other parts (`avoid`), else
  // one clear of the labels only; the last try stays where it lands.
  const rows = Array.from({ length: NOTE_MARK.tries + 1 }, (_, i) => row(i));
  const box = rows.find((b) => !blocked(b, avoid)) ?? rows.find((b) => !blocked(b, [])) ?? rows.at(-1)!;
  const from = start(box);
  const pad = NOTE_MARK.head + 8;
  const ox = Math.min(box.x, point.x) - pad, oy = Math.min(box.y, point.y) - pad;
  const w = Math.ceil(Math.max(box.x + box.w, point.x) + pad - ox), h = Math.ceil(Math.max(box.y + box.h, point.y) + pad - oy);
  const s = { x: f1(from.x - ox), y: f1(from.y - oy) }, e = { x: f1(point.x - ox), y: f1(point.y - oy) };
  const at = { x: f1((left ? box.x + box.w - HAND.padLeft * px : box.x + HAND.padLeft * px) - ox), y: f1(box.y + lh / 2 + px * 0.35 - oy) };
  // The arrow first, then the words: the draw-in writes the label once the arrow has reached its point.
  const body = () => arrow(s.x, s.y, e.x, e.y, NOTE_MARK.pen, NOTE_MARK.head) + text(at.x, at.y, label, px, left ? "end" : "start");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="${esc(`label: ${label}`)}">${boiled(body)}</svg>`;
  return { x: ox, y: oy, w, h, svg, label: box, points: [s, e] };
}
