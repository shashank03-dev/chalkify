// Component drawing primitives. These keep their old signatures so every component renderer is unchanged,
// but they now delegate to the diagram design system (design.ts), which draws the hand-drawn (rough.js)
// strokes. One place owns the house style; nothing here invents its own.
import { DIAGRAM, esc, label, seedFrom, sketchCircle, sketchEllipse, sketchLine, sketchPath, sketchRect, vector } from "./design";

export interface Part { id: string; svg: string }

const n = (v: number) => (Math.round(v * 10) / 10).toString();
export { esc };

export const line = (x1: number, y1: number, x2: number, y2: number, w = DIAGRAM.stroke.normal, stroke = "currentColor") =>
  sketchLine(x1, y1, x2, y2, w, { stroke });

export const rect = (x: number, y: number, w: number, h: number, fill = "none", sw = DIAGRAM.stroke.normal, stroke = "currentColor") =>
  sketchRect(x, y, w, h, sw, { stroke, fill });

export const circle = (cx: number, cy: number, r: number, fill = "none", sw = DIAGRAM.stroke.normal, stroke = "currentColor") =>
  sketchCircle(cx, cy, r, sw, { stroke, fill });

export const ellipse = (cx: number, cy: number, rx: number, ry: number, fill = "none", sw = DIAGRAM.stroke.normal, stroke = "currentColor") =>
  sketchEllipse(cx, cy, rx, ry, sw, { stroke, fill });

export const path = (d: string, fill = "none", sw = DIAGRAM.stroke.normal, stroke = "currentColor") =>
  sketchPath(d, sw, { stroke, fill });

export const text = (x: number, y: number, s: string, size = DIAGRAM.labelSize, anchor: "start" | "middle" | "end" = "middle", fill = "currentColor", weight = 700) =>
  label(x, y, s, size, anchor, fill, weight);

/** Diagonal hatching inside a rect — ground fill, shaded regions. */
export function hatch(x: number, y: number, w: number, h: number, gap = 12, sw = 2, stroke = "currentColor"): string {
  const out: string[] = [];
  for (let d = gap; d < w + h; d += gap) {
    const x1 = x + Math.max(0, d - h), y1 = y + Math.min(d, h);
    const x2 = x + Math.min(d, w), y2 = y + Math.max(0, d - w);
    out.push(sketchLine(x1, y1, x2, y2, sw, { stroke }));
  }
  return `<g data-fade="" opacity="0.55">${out.join("")}</g>`;
}

/** Short arc marking an angle — kept crisp (roughening a tiny arc reads as noise). */
export function angleArc(cx: number, cy: number, r: number, a0: number, a1: number, lbl?: string, stroke = "currentColor"): string {
  const p0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)], p1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
  const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0, sweep = a1 > a0 ? 1 : 0;
  const arc = `<path d="M${n(p0[0])} ${n(p0[1])} A${r} ${r} 0 ${large} ${sweep} ${n(p1[0])} ${n(p1[1])}" fill="none" stroke="${stroke}" stroke-width="3" stroke-linecap="round"/>`;
  const lm = (a0 + a1) / 2, lr = r + 20;
  return arc + (lbl ? text(cx + lr * Math.cos(lm), cy + lr * Math.sin(lm) + 6, lbl, 20, "middle", stroke) : "");
}

/** Straight arrow with a solid head — delegates to the design-system vector. */
export const arrow = (x1: number, y1: number, x2: number, y2: number, w = DIAGRAM.stroke.vector, head = 18, stroke = "currentColor"): string =>
  vector(x1, y1, x2, y2, w, { stroke, head, seed: seedFrom(x1, y1, x2, y2) });

/** Sticker art is 100x100; it is redrawn at 3x so the wobble, crayon bands and grain sit at doodle scale. */
const UP = 3;
const up = (s: string) => s.replace(/-?\d*\.?\d+/g, (v) => n(Number(v) * UP));

/**
 * Redraws a plain doodle (the sticker files: `<path d fill stroke stroke-width>` and `<circle>` dots, absolute
 * coordinates) in the house style: each path becomes ink strokes with a crayon fill, its ink colour and weight kept;
 * dots stay as they are.
 */
export function restyle(svg: string): string {
  const attr = (el: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(el)?.[1];
  const body = (svg.match(/<(path|circle)\b[^>]*>/g) ?? []).map((el) => {
    const d = attr(el, "d");
    if (!el.startsWith("<path") || !d) return el.replace(/\s(cx|cy|r)="([^"]*)"/g, (_, k: string, v: string) => ` ${k}="${up(v)}"`);
    return sketchPath(up(d), Number(attr(el, "stroke-width") ?? DIAGRAM.stroke.normal) * UP, { stroke: attr(el, "stroke") ?? "currentColor", fill: attr(el, "fill") });
  }).join("");
  return `<g transform="scale(${1 / UP})">${body}</g>`;
}

export const group = (id: string, inner: string) => `<g data-part="${esc(id)}">${inner}</g>`;

/** Wraps parts into one SVG, showing only `visible` part ids (all when undefined). */
export function composeSvg(parts: Part[], bbox: { w: number; h: number }, visible?: Set<string>): string {
  const body = parts.filter((p) => !visible || visible.has(p.id)).map((p) => group(p.id, p.svg)).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${bbox.w}" height="${bbox.h}" viewBox="0 0 ${bbox.w} ${bbox.h}">${body}</svg>`;
}
