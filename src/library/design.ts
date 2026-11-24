// Diagram design system — the single source of truth for how every diagram is drawn.
// All component renderers and the AI freeform path go through here, so nothing can draw "off-style":
// stroke weights, the hand-drawn wobble, the force-vector palette and labels are fixed here, not per shape.
// rough.js (Excalidraw's engine) gives the subtle hand-drawn look; its generator needs no DOM, so the
// exact same sketchy paths render on screen, in replay, and in the jsPDF export. Seeds are derived from
// geometry so output is deterministic (identical across renders, PDF and tests; stop-motion never re-wobbles).
import rough from "roughjs";
import type { Drawable, OpSet } from "roughjs/bin/core";
import { HAND, handStrokes, penGroup, strokeD, strokePaths, strokeWidthFor } from "../canvas/handwriting/handwriting";

/** Design tokens. Change the house style here, once. */
export const DIAGRAM = {
  roughness: 0.9, // subtle: legible on a projector, not scratchy
  bowing: 0.8,
  stroke: { thin: 2, normal: 4, bold: 5, vector: 6 },
  fillStyle: "solid" as const, // washes stay clean; "hachure" available per call
  hachureGap: 8,
  fontFamily: "var(--font-hand, Kalam), cursive",
  labelSize: 24,
  paper: "var(--color-paper, #FCFBF7)",
};

/** Fixed semantic colours for force / quantity vectors (physics convention), independent of ink or AI tint. */
export const FORCE = {
  gravity: "#E5484D",
  normal: "#3B3FD8",
  friction: "#F5A623",
  tension: "#1FA971",
  applied: "#8B5CF6",
  velocity: "#0EA5E9",
} as const;

const gen = rough.generator({ options: { roughness: DIAGRAM.roughness, bowing: DIAGRAM.bowing } });

const n = (v: number) => (Math.round(v * 10) / 10).toString();

/** Deterministic 31-bit seed from the shape's own numbers, so the same geometry always wobbles the same way. */
export function seedFrom(...xs: (number | string)[]): number {
  let h = 2166136261;
  for (const x of xs) {
    const s = typeof x === "string" ? x : Math.round(x * 7).toString();
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  }
  return (h >>> 0) % 2147483647 || 1;
}

/** Turn a rough Drawable into SVG markup. stroke sets use the ink colour; fill sets use the fill colour. */
function serialize(d: Drawable, stroke: string, sw: number): string {
  let out = "";
  for (const set of d.sets as OpSet[]) {
    const path = gen.opsToPath(set);
    if (!path || /NaN/.test(path)) continue;
    if (set.type === "fillPath") out += `<path d="${path}" fill="${d.options.fill ?? stroke}" stroke="none"/>`;
    else if (set.type === "fillSketch") out += `<path d="${path}" fill="none" stroke="${d.options.fill ?? stroke}" stroke-width="${d.options.fillWeight || sw / 2}"/>`;
    else out += `<path d="${path}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  return out;
}

export interface SketchOpts { stroke?: string; fill?: string; fillStyle?: string; seed?: number }

export const sketchLine = (x1: number, y1: number, x2: number, y2: number, sw = DIAGRAM.stroke.normal, o: SketchOpts = {}) => {
  const stroke = o.stroke ?? "currentColor";
  return serialize(gen.line(x1, y1, x2, y2, { stroke, strokeWidth: sw, seed: o.seed ?? seedFrom(x1, y1, x2, y2) }), stroke, sw);
};

export const sketchPath = (d: string, sw = DIAGRAM.stroke.normal, o: SketchOpts = {}) => {
  const stroke = o.stroke ?? "currentColor";
  const opts: Record<string, unknown> = { stroke, strokeWidth: sw, seed: o.seed ?? seedFrom(d) };
  if (o.fill && o.fill !== "none") { opts.fill = o.fill; opts.fillStyle = o.fillStyle ?? DIAGRAM.fillStyle; opts.hachureGap = DIAGRAM.hachureGap; }
  return serialize(gen.path(d, opts), stroke, sw);
};

export const sketchRect = (x: number, y: number, w: number, h: number, sw = DIAGRAM.stroke.normal, o: SketchOpts = {}) => {
  const stroke = o.stroke ?? "currentColor";
  const opts: Record<string, unknown> = { stroke, strokeWidth: sw, seed: o.seed ?? seedFrom(x, y, w, h) };
  if (o.fill && o.fill !== "none") { opts.fill = o.fill; opts.fillStyle = o.fillStyle ?? DIAGRAM.fillStyle; opts.hachureGap = DIAGRAM.hachureGap; }
  return serialize(gen.rectangle(x, y, w, h, opts), stroke, sw);
};

export const sketchCircle = (cx: number, cy: number, r: number, sw = DIAGRAM.stroke.normal, o: SketchOpts = {}) => {
  const stroke = o.stroke ?? "currentColor";
  const opts: Record<string, unknown> = { stroke, strokeWidth: sw, seed: o.seed ?? seedFrom(cx, cy, r) };
  if (o.fill && o.fill !== "none") { opts.fill = o.fill; opts.fillStyle = o.fillStyle ?? DIAGRAM.fillStyle; }
  return serialize(gen.circle(cx, cy, r * 2, opts), stroke, sw);
};

export const sketchEllipse = (cx: number, cy: number, rx: number, ry: number, sw = DIAGRAM.stroke.normal, o: SketchOpts = {}) => {
  const stroke = o.stroke ?? "currentColor";
  const opts: Record<string, unknown> = { stroke, strokeWidth: sw, seed: o.seed ?? seedFrom(cx, cy, rx, ry) };
  if (o.fill && o.fill !== "none") { opts.fill = o.fill; opts.fillStyle = o.fillStyle ?? DIAGRAM.fillStyle; }
  return serialize(gen.ellipse(cx, cy, rx * 2, ry * 2, opts), stroke, sw);
};

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Handwritten label (single-stroke pen strokes in writing order) over a paper-coloured halo, so it stays
 * readable over any strokes it crosses. (x, y) is the anchor point on the baseline; `fill` is the ink.
 * Seeded from the text and position, so it is identical across renders, export and tests.
 */
export function label(x: number, y: number, s: string, size = DIAGRAM.labelSize, anchor: "start" | "middle" | "end" = "middle", fill = "currentColor", weight = 700) {
  const l = handStrokes(s, { fontPx: size, seed: String(seedFrom(s, x, y)) });
  const left = x - (anchor === "start" ? 0 : anchor === "middle" ? l.width / 2 : l.width) - HAND.padLeft * size;
  const sw = strokeWidthFor(size, weight >= 600);
  const halo = l.strokes.length ? `<path d="${l.strokes.map(strokeD).join(" ")}" fill="none" stroke="${DIAGRAM.paper}" stroke-width="${n(sw + size / 7)}"/>` : "";
  return `<g data-label="${esc(s)}" font-size="${size}" transform="translate(${n(left)} ${n(y - HAND.baseline * size)})" stroke-linecap="round" stroke-linejoin="round">${halo}${penGroup(sw, strokePaths(l.strokes, fill))}</g>`;
}

/** Force / quantity vector: a sketchy shaft with a crisp solid head (heads stay crisp for legibility). */
export function vector(x1: number, y1: number, x2: number, y2: number, sw = DIAGRAM.stroke.vector, o: SketchOpts & { head?: number } = {}) {
  const stroke = o.stroke ?? "currentColor", head = o.head ?? 18;
  const a = Math.atan2(y2 - y1, x2 - x1);
  const bx = x2 - head * 0.8 * Math.cos(a), by = y2 - head * 0.8 * Math.sin(a);
  const h1 = [x2 - head * Math.cos(a - 0.4), y2 - head * Math.sin(a - 0.4)];
  const h2 = [x2 - head * Math.cos(a + 0.4), y2 - head * Math.sin(a + 0.4)];
  return sketchLine(x1, y1, bx, by, sw, { stroke, seed: o.seed }) +
    `<path d="M${n(h1[0])} ${n(h1[1])} L${n(x2)} ${n(y2)} L${n(h2[0])} ${n(h2[1])} Z" fill="${stroke}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
}
