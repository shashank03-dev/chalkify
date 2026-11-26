// Library miss (spec 4.6, A6): no component scores above threshold -> a picture diagram. Each node is a small
// icon with a short handwritten label under it (or just the handwritten words when no icon fits), never a box.
// Arrows join them as smooth hand-drawn curves with their label beside the line; a pure cycle (water cycle, rock
// cycle) is laid out as a ring, anything else with dagre. Nodes with a `group` (a Demo Pack's "Our server") sit in a
// hand-drawn dashed zone with its name, and such a diagram reads left to right like an architecture drawing.
// It draws on the way a person would: each zone, then each node in the order given, then the arrows into it.
// Everything is drawn through the house svg primitives.
import { graphlib, layout } from "@dagrejs/dagre";
import type { FreeformDiagram, Rect } from "@contracts/types";
import { HAND, handStrokes } from "../canvas/handwriting/handwriting";
import { arrowHead, boiled, DIAGRAM, oneStroke } from "./design";
import { iconSvg } from "./icons";
import { esc, group, path, text } from "./svg";

type Pt = { x: number; y: number };
export interface FreeformLayout {
  nodes: (Rect & { id: string; label: string; color?: string; icon?: string; group?: string })[];
  /** `at`: where the label sits (beside the line, room kept for it by the layout). */
  edges: { from: string; to: string; label?: string; at?: Pt; points: Pt[] }[];
  /** One per group, in the order the groups first appear in `nodes`. */
  zones: (Rect & { label: string })[];
  bbox: { w: number; h: number };
}

/**
 * Icon size, node label size, gap icon -> label, margin around the drawing, arrow label size, zone padding (sides,
 * and the top, which holds the zone's name) and zone name size, the dash and gap of a zone's loop.
 */
export const PICTURE = { icon: 96, label: 20, gap: 6, pad: 24, edgeLabel: 18, zonePad: 22, zoneTop: 40, zoneLabel: 18, dash: 18, dashGap: 12 } as const;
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
    // The label sits just outside the bow, so it never covers the loop's arrows.
    const at = { x: ctrl.x + (ox / ol) * 14, y: ctrl.y + (oy / ol) * 14 };
    return { from: e.from, to: e.to, ...(e.label ? { label: e.label, at } : {}), points };
  });
  return { nodes, edges: out, zones: [], bbox: { w: Math.ceil(maxX - minX), h: Math.ceil(maxY - minY) } };
}

/** Room a label takes in the real lettering (dagre keeps it free of nodes and other labels). */
const labelBox = (s: string, px: number) => ({ width: Math.ceil(inkW(s, px)), height: Math.ceil(px * 1.4) });

/** `rankdir`: the reading direction; a diagram with groups defaults to left to right, any other to top to bottom. */
export function layoutFreeform(fd: FreeformDiagram, rankdir?: "TB" | "LR"): FreeformLayout {
  // Duplicate ids from the planner are ignored, first wins.
  const sized = fd.nodes.filter((n, i) => fd.nodes.findIndex((m) => m.id === n.id) === i).map(size);
  const ids = new Set(sized.map((n) => n.id));
  const edges = cleanEdges(fd, ids);
  const groups = [...new Set(sized.flatMap((n) => (n.group ? [n.group] : [])))];
  const order = groups.length ? null : cycleOrder(sized, edges);
  if (order) return ringLayout(sized, order, edges);

  const g = new graphlib.Graph({ multigraph: true, compound: groups.length > 0 });
  g.setGraph({ rankdir: rankdir ?? (groups.length ? "LR" : "TB"), nodesep: 48, ranksep: 72, edgesep: 24, marginx: PICTURE.pad, marginy: PICTURE.pad });
  g.setDefaultEdgeLabel(() => ({}));
  groups.forEach((z, i) => g.setNode(`zone${i}`, {}));
  for (const n of sized) {
    g.setNode(n.id, { width: n.w, height: n.h });
    if (n.group) g.setParent(n.id, `zone${groups.indexOf(n.group)}`);
  }
  edges.forEach((e, i) => g.setEdge(e.from, e.to, e.label ? { label: e.label, ...labelBox(e.label, PICTURE.edgeLabel), labelpos: "l", labeloffset: 6 } : {}, `e${i}`));
  layout(g);
  const nodes = sized.map((n) => {
    const v = g.node(n.id) as { x: number; y: number };
    return { ...n, x: v.x - n.w / 2, y: v.y - n.h / 2 };
  });
  const out = edges.map((e, i) => {
    const lab = g.edge(e.from, e.to, `e${i}`) as { x: number; y: number; points: Pt[] }; // dagre sets all three
    return { from: e.from, to: e.to, ...(e.label ? { label: e.label, at: { x: lab.x, y: lab.y } } : {}), points: lab.points.map(({ x, y }) => ({ x, y })) };
  });
  // Each zone hugs its nodes (the name above them), and the drawing grows to hold the zones.
  const zones = groups.map((label) => {
    const inside = nodes.filter((n) => n.group === label);
    const x = Math.min(...inside.map((n) => n.x)) - PICTURE.zonePad, y = Math.min(...inside.map((n) => n.y)) - PICTURE.zoneTop;
    return { label, x, y, w: Math.max(...inside.map((n) => n.x + n.w)) + PICTURE.zonePad - x, h: Math.max(...inside.map((n) => n.y + n.h)) + PICTURE.zonePad - y };
  });
  // The frame fits what is drawn (nodes, zones, arrows, arrow labels) with the margin all round.
  const all: Rect[] = [...nodes, ...zones, ...out.flatMap((e) => [
    ...e.points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })),
    ...(e.label && e.at ? [(({ width, height }) => ({ x: e.at.x - width / 2, y: e.at.y - height / 2, w: width, h: height }))(labelBox(e.label, PICTURE.edgeLabel))] : []),
  ])];
  const x0 = Math.min(...all.map((r) => r.x)), y0 = Math.min(...all.map((r) => r.y));
  const dx = PICTURE.pad - x0, dy = PICTURE.pad - y0;
  const shift = <T extends Pt>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy });
  const w = Math.max(...all.map((r) => r.x + r.w)) - x0 + 2 * PICTURE.pad, h = Math.max(...all.map((r) => r.y + r.h)) - y0 + 2 * PICTURE.pad;
  return {
    nodes: nodes.map(shift),
    edges: out.map((e) => ({ ...e, ...(e.at ? { at: shift(e.at) } : {}), points: e.points.map(shift) })),
    zones: zones.map(shift),
    bbox: { w: Math.ceil(w), h: Math.ceil(h) },
  };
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

/** Part id of a zone. */
export const zonePart = (label: string) => `zone:${label}`;

/** A zone: a dashed hand-drawn loop with round corners, its name written inside the top left corner. */
function zoneSvg(z: FreeformLayout["zones"][number]): string {
  const r = 22, { x, y, w, h } = z;
  // The loop as points, then cut into dashes: each dash is its own short pen stroke.
  const pts: Pt[] = [];
  const corner = (cx: number, cy: number, a0: number) => { for (let i = 0; i <= 4; i++) { const a = a0 + (i * Math.PI) / 8; pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }); } };
  corner(x + w - r, y + r, -Math.PI / 2); corner(x + w - r, y + h - r, 0); corner(x + r, y + h - r, Math.PI / 2); corner(x + r, y + r, Math.PI);
  pts.push(pts[0]!);
  const dashes: string[] = [];
  let pen = true, left: number = PICTURE.dash, cur: Pt[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1]!;
    const b = pts[i]!;
    let seg = Math.hypot(b.x - a.x, b.y - a.y);
    while (seg > left) {
      const t = left / seg, m = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (pen) dashes.push([...cur, m].map((p, j) => `${j ? "L" : "M"}${f1(p.x)} ${f1(p.y)}`).join(" "));
      pen = !pen; left = pen ? PICTURE.dash : PICTURE.dashGap; cur = [m]; seg -= Math.hypot(m.x - a.x, m.y - a.y); a = m;
    }
    left -= seg;
    cur.push(b);
  }
  if (pen && cur.length > 1) dashes.push(cur.map((p, j) => `${j ? "L" : "M"}${f1(p.x)} ${f1(p.y)}`).join(" "));
  // One stroke for the whole loop: it draws around in one go, not one draw-on slot per dash.
  return group(zonePart(z.label), `<g opacity="0.55">${oneStroke(dashes.map((d) => path(d, "none", DIAGRAM.stroke.thin)).join(""))}</g>` +
    text(x + 16, y + 26, z.label, PICTURE.zoneLabel, "start"));
}

/** A smooth curve through the points (Catmull-Rom as cubic Béziers). */
function curve(p: Pt[]): string {
  let d = `M${f1(p[0]!.x)} ${f1(p[0]!.y)}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)]!, b = p[i]!, c = p[i + 1]!, e = p[Math.min(p.length - 1, i + 2)]!;
    d += ` C${f1(b.x + (c.x - a.x) / 6)} ${f1(b.y + (c.y - a.y) / 6)} ${f1(c.x - (e.x - b.x) / 6)} ${f1(c.y - (e.y - b.y) / 6)} ${f1(c.x)} ${f1(c.y)}`;
  }
  return d;
}

const HEAD = 14;

function edgeSvg(e: FreeformLayout["edges"][number]): string {
  const p = e.points; // 3 or more: dagre's route, or the ring's 9
  const end = p[p.length - 1]!, prev = p[p.length - 2]!;
  const ang = Math.atan2(end.y - prev.y, end.x - prev.x);
  // The line stops under the head, so the head's tip is the arrow's tip.
  const stop = { x: end.x - HEAD * 0.7 * Math.cos(ang), y: end.y - HEAD * 0.7 * Math.sin(ang) };
  const body = [...p.slice(0, -1), stop];
  const lab = e.label && e.at ? text(e.at.x, e.at.y + PICTURE.edgeLabel * 0.35, e.label, PICTURE.edgeLabel, "middle") : "";
  return group(edgePart(e), path(curve(body), "none", DIAGRAM.stroke.thin) + arrowHead(end.x, end.y, ang, HEAD) + lab);
}

/** Pen order: each zone just before its first node, each node, then every arrow whose two ends are now drawn. */
function freeformBody(l: FreeformLayout): string {
  const zones = new Map(l.zones.map((z) => [z.label, z]));
  const drawn = new Set<string>(), done = new Set<number>(), out: string[] = [];
  for (const n of l.nodes) {
    const z = n.group ? zones.get(n.group) : undefined;
    if (z) { out.push(zoneSvg(z)); zones.delete(z.label); }
    out.push(nodeSvg(n));
    drawn.add(n.id);
    l.edges.forEach((e, i) => {
      if (done.has(i) || !drawn.has(e.from) || !drawn.has(e.to)) return;
      done.add(i);
      out.push(edgeSvg(e));
    });
  }
  return out.join("");
}
