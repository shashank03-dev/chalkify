// Library miss (spec 4.6, A6): no component scores above threshold -> a picture diagram. Each node is a small
// icon with a short handwritten label under it (or just the handwritten words when no icon fits), never a box.
// Arrows join them; a pure cycle (water cycle, rock cycle) is laid out as a ring, anything else with dagre.
// Everything is drawn through the house svg primitives.
import { graphlib, layout } from "@dagrejs/dagre";
import type { FreeformDiagram, Rect } from "@contracts/types";
import { HAND, handStrokes } from "../canvas/handwriting/handwriting";
import { boiled, DIAGRAM } from "./design";
import { iconSvg } from "./icons";
import { arrow, esc, group, path, text } from "./svg";

export interface FreeformLayout {
  nodes: (Rect & { id: string; label: string; color?: string; icon?: string })[];
  edges: { from: string; to: string; label?: string; points: { x: number; y: number }[] }[];
  bbox: { w: number; h: number };
}

/** Icon size, label size, gap icon -> label, margin around the drawing. */
export const PICTURE = { icon: 96, label: 20, gap: 6, pad: 24 } as const;
const WORDS_H = 36; // a node that is only words
const WORDS_PX = 22; // its lettering

type Node = FreeformDiagram["nodes"][number];
type Sized = Node & { w: number; h: number };

/** Width of a label in the real lettering (+ the pen's padding and a little for its wobble). */
const inkW = (s: string, px: number) => handStrokes(s, { fontPx: px, seed: s }).width + 2 * HAND.padLeft * px + 8;

function size(n: Node): Sized {
  const icon = n.icon && iconSvg(n.icon) ? n.icon : undefined;
  const textW = inkW(n.label, icon ? PICTURE.label : WORDS_PX) + 16;
  const { icon: _drop, ...rest } = n;
  return icon
    ? { ...rest, icon, w: Math.max(PICTURE.icon + 16, textW), h: PICTURE.icon + PICTURE.gap + PICTURE.label + 6 }
    : { ...rest, w: Math.max(60, textW), h: WORDS_H };
}

/** Edges whose two ends exist and differ, first copy of each (from, to) only. */
function cleanEdges(fd: FreeformDiagram, ids: Set<string>) {
  const seen = new Set<string>();
  return fd.edges.filter((e) => {
    const k = `${e.from}\u0000${e.to}`;
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The node order around the loop when the diagram is one simple cycle of 3+ nodes (every node: one in, one out). */
export function cycleOrder(nodes: { id: string }[], edges: { from: string; to: string }[]): string[] | null {
  if (nodes.length < 3 || edges.length !== nodes.length) return null;
  const next = new Map<string, string>(), into = new Set<string>();
  for (const e of edges) {
    if (next.has(e.from) || into.has(e.to)) return null;
    next.set(e.from, e.to);
    into.add(e.to);
  }
  const order = [nodes[0]!.id];
  for (let at = next.get(order[0]!); at && at !== order[0]; at = next.get(at)) order.push(at);
  return order.length === nodes.length ? order : null;
}

/** Where the segment from the centre of box `a` towards `to` leaves the box, plus a small gap. */
export function exitPoint(a: { cx: number; cy: number; w: number; h: number }, to: { x: number; y: number }, gap = 8) {
  const dx = to.x - a.cx, dy = to.y - a.cy, len = Math.hypot(dx, dy);
  if (!len) return { x: a.cx, y: a.cy };
  const t = Math.min(dx ? (a.w / 2) / Math.abs(dx) : Infinity, dy ? (a.h / 2) / Math.abs(dy) : Infinity);
  return { x: a.cx + dx * t + (dx / len) * gap, y: a.cy + dy * t + (dy / len) * gap };
}

function ringLayout(sized: Sized[], order: string[], edges: FreeformDiagram["edges"]): FreeformLayout {
  const by = new Map(sized.map((n) => [n.id, n]));
  const big = Math.max(...sized.map((n) => Math.max(n.w, n.h)));
  // Neighbouring centres about 1.7 node sizes apart, and never a tiny ring.
  const r = Math.max(150, (big * 1.7 * order.length) / (2 * Math.PI));
  const centres = new Map(order.map((id, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / order.length; // first node at the top, then clockwise
    return [id, { x: r * Math.cos(a), y: r * Math.sin(a) }];
  }));
  const minX = Math.min(...order.map((id) => centres.get(id)!.x - by.get(id)!.w / 2)) - PICTURE.pad;
  const minY = Math.min(...order.map((id) => centres.get(id)!.y - by.get(id)!.h / 2)) - PICTURE.pad;
  const maxX = Math.max(...order.map((id) => centres.get(id)!.x + by.get(id)!.w / 2)) + PICTURE.pad;
  const maxY = Math.max(...order.map((id) => centres.get(id)!.y + by.get(id)!.h / 2)) + PICTURE.pad;
  const sh = (p: { x: number; y: number }) => ({ x: p.x - minX, y: p.y - minY });
  const nodes = sized.map((n) => {
    const c = sh(centres.get(n.id)!);
    return { ...n, x: c.x - n.w / 2, y: c.y - n.h / 2 };
  });
  const box = new Map(nodes.map((n) => [n.id, { cx: n.x + n.w / 2, cy: n.y + n.h / 2, w: n.w, h: n.h }]));
  const mid = sh({ x: 0, y: 0 });
  const out = edges.map((e) => {
    const a = box.get(e.from)!, b = box.get(e.to)!;
    // Bow each arrow outward, away from the ring's middle, so the loop reads as a loop.
    const mx = (a.cx + b.cx) / 2, my = (a.cy + b.cy) / 2, ox = mx - mid.x, oy = my - mid.y, ol = Math.hypot(ox, oy) || 1;
    const bend = Math.hypot(b.cx - a.cx, b.cy - a.cy) * 0.18;
    const ctrl = { x: mx + (ox / ol) * bend, y: my + (oy / ol) * bend };
    const p0 = exitPoint(a, ctrl), p2 = exitPoint(b, ctrl);
    const points = Array.from({ length: 9 }, (_, i) => {
      const t = i / 8, u = 1 - t;
      return { x: u * u * p0.x + 2 * u * t * ctrl.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * ctrl.y + t * t * p2.y };
    });
    return { from: e.from, to: e.to, ...(e.label ? { label: e.label } : {}), points };
  });
  return { nodes, edges: out, bbox: { w: Math.ceil(maxX - minX), h: Math.ceil(maxY - minY) } };
}

export function layoutFreeform(fd: FreeformDiagram, rankdir: "TB" | "LR" = "TB"): FreeformLayout {
  // Duplicate ids from the planner are ignored, first wins.
  const sized = fd.nodes.filter((n, i) => fd.nodes.findIndex((m) => m.id === n.id) === i).map(size);
  const ids = new Set(sized.map((n) => n.id));
  const edges = cleanEdges(fd, ids);
  const order = cycleOrder(sized, edges);
  if (order) return ringLayout(sized, order, edges);

  const g = new graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir, nodesep: 48, ranksep: 64, marginx: PICTURE.pad, marginy: PICTURE.pad });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of sized) g.setNode(n.id, { width: n.w, height: n.h });
  edges.forEach((e, i) => g.setEdge(e.from, e.to, { label: e.label }, `e${i}`));
  layout(g);
  const nodes = sized.map((n) => {
    const v = g.node(n.id) as { x: number; y: number };
    return { ...n, x: v.x - n.w / 2, y: v.y - n.h / 2 };
  });
  const out = g.edges().map((e) => {
    const lab = g.edge(e) as { label?: string; points?: { x: number; y: number }[] };
    return { from: e.v, to: e.w, label: lab.label, points: lab.points ?? [] };
  });
  const gl = g.graph() as { width?: number; height?: number };
  return { nodes, edges: out, bbox: { w: Math.ceil(gl.width ?? 0), h: Math.ceil(gl.height ?? 0) } };
}

/** The diagram as a standalone svg whose body holds the line-boil variants (export keeps variant 0). */
export function renderFreeformSvg(l: FreeformLayout): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${l.bbox.w}" height="${l.bbox.h}" viewBox="0 0 ${l.bbox.w} ${l.bbox.h}" aria-label="${esc(l.nodes.map((n) => n.label).join(", "))}">${boiled(() => freeformBody(l))}</svg>`;
}

const f1 = (v: number) => v.toFixed(1);

/** Part id of an arrow, so a diagram that grows can draw in just its new arrows. */
export const edgePart = (e: { from: string; to: string }) => `edge:${e.from}:${e.to}`;

/** Each node is its own `data-part` group (pointing, and drawing in only what was added). */
function nodeSvg(n: FreeformLayout["nodes"][number]): string {
  const cx = n.x + n.w / 2;
  const art = n.icon ? iconSvg(n.icon) : null;
  if (!art) return group(n.id, text(cx, n.y + n.h / 2 + 7, n.label, WORDS_PX, "middle", n.color));
  const s = PICTURE.icon / 100;
  return group(n.id, `<g transform="translate(${f1(cx - PICTURE.icon / 2)} ${f1(n.y)}) scale(${s})">${art}</g>` +
    text(cx, n.y + PICTURE.icon + PICTURE.gap + PICTURE.label - 2, n.label, PICTURE.label, "middle", n.color));
}

function freeformBody(l: FreeformLayout): string {
  const nodes = l.nodes.map(nodeSvg).join("");
  const edges = l.edges.map((e) => {
    const p = e.points;
    if (p.length < 2) return "";
    const a = p[p.length - 2], b = p[p.length - 1];
    const poly = p.slice(0, -1).map((q, i) => `${i ? "L" : "M"}${f1(q.x)} ${f1(q.y)}`).join(" ");
    const mid = p[Math.floor(p.length / 2)];
    return group(edgePart(e), path(`${poly} L${f1(a.x)} ${f1(a.y)}`, "none", DIAGRAM.stroke.thin) + arrow(a.x, a.y, b.x, b.y, 2) + (e.label ? text(mid.x + 8, mid.y, e.label, 16, "start") : ""));
  }).join("");
  return edges + nodes;
}
