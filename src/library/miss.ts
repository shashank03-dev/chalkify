// Library miss (spec 4.6, A6): no component scores above threshold -> boxes, arrows and labels
// laid out with dagre, drawn through the house svg primitives.
import { graphlib, layout } from "@dagrejs/dagre";
import type { FreeformDiagram, Rect } from "@contracts/types";
import { boiled, DIAGRAM } from "./design";
import { arrow, esc, path, rect, text } from "./svg";

export interface FreeformLayout {
  nodes: (Rect & { id: string; label: string; color?: string })[];
  edges: { from: string; to: string; label?: string; points: { x: number; y: number }[] }[];
  bbox: { w: number; h: number };
}

const CHAR_W = 11, BOX_H = 52, PAD = 24;

export function layoutFreeform(fd: FreeformDiagram, rankdir: "TB" | "LR" = "TB"): FreeformLayout {
  const g = new graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir, nodesep: 40, ranksep: 60, marginx: PAD, marginy: PAD });
  g.setDefaultEdgeLabel(() => ({}));
  const ids = new Set<string>();
  for (const n of fd.nodes) {
    if (ids.has(n.id)) continue; // duplicate ids from the planner are ignored, first wins
    ids.add(n.id);
    g.setNode(n.id, { label: n.label, width: Math.max(80, n.label.length * CHAR_W + 2 * PAD), height: BOX_H });
  }
  fd.edges.forEach((e, i) => {
    if (ids.has(e.from) && ids.has(e.to)) g.setEdge(e.from, e.to, { label: e.label }, `e${i}`);
  });
  layout(g);
  const nodes = fd.nodes.filter((n, i) => fd.nodes.findIndex((m) => m.id === n.id) === i).map((n) => {
    const v = g.node(n.id) as { x: number; y: number; width: number; height: number };
    return { id: n.id, label: n.label, ...(n.color ? { color: n.color } : {}), x: v.x - v.width / 2, y: v.y - v.height / 2, w: v.width, h: v.height };
  });
  const edges = g.edges().map((e) => {
    const lab = g.edge(e) as { label?: string; points?: { x: number; y: number }[] };
    return { from: e.v, to: e.w, label: lab.label, points: lab.points ?? [] };
  });
  const gl = g.graph() as { width?: number; height?: number };
  return { nodes, edges, bbox: { w: Math.ceil(gl.width ?? 0), h: Math.ceil(gl.height ?? 0) } };
}

/** The diagram as a standalone svg whose body holds the line-boil variants (export keeps variant 0). */
export function renderFreeformSvg(l: FreeformLayout): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${l.bbox.w}" height="${l.bbox.h}" viewBox="0 0 ${l.bbox.w} ${l.bbox.h}" aria-label="${esc(l.nodes.map((n) => n.label).join(", "))}">${boiled(() => freeformBody(l))}</svg>`;
}

function freeformBody(l: FreeformLayout): string {
  const boxes = l.nodes.map((n) => rect(n.x, n.y, n.w, n.h, "none", DIAGRAM.stroke.normal, n.color) + text(n.x + n.w / 2, n.y + n.h / 2 + 7, n.label, 20, "middle", n.color)).join("");
  const edges = l.edges.map((e) => {
    const p = e.points;
    if (p.length < 2) return "";
    const a = p[p.length - 2], b = p[p.length - 1];
    const poly = p.slice(0, -1).map((q, i) => `${i ? "L" : "M"}${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(" ");
    const mid = p[Math.floor(p.length / 2)];
    return path(`${poly} L${a.x.toFixed(1)} ${a.y.toFixed(1)}`, "none", DIAGRAM.stroke.thin) + arrow(a.x, a.y, b.x, b.y, 2) + (e.label ? text(mid.x + 8, mid.y, e.label, 16, "start") : "");
  }).join("");
  return edges + boxes;
}
