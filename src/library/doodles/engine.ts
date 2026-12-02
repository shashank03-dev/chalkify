// Doodle engine: turns part-labelled primitive data into ordered hand-drawn strokes.
// Every stroke and label goes through the design system (design.ts), so a change to the house stroke look or
// to label() applies here automatically. Geometry (size, part boxes, anchors, label layout) comes from the
// authored numbers only, never from rough output, so it is identical across boil variants.
import { variantSeed } from "../../canvas/animation/motion";
import { DIAGRAM, FORCE, label, seedFrom, sketchCircle, sketchEllipse, sketchLine, sketchPath, sketchRect } from "../design";

/** Crayon accents. They reuse the design-system FORCE hues so the doodles add no new colours. */
export const ACCENT = {
  red: FORCE.gravity,
  blue: FORCE.normal,
  amber: FORCE.friction,
  green: FORCE.tension,
  violet: FORCE.applied,
  cyan: FORCE.velocity,
} as const;
export type Accent = keyof typeof ACCENT;

/** w: stroke weight (default normal). f: fill drawn after the part's strokes (accent = crayon hachure, ink = solid). c: accent stroke colour. */
export interface Style { w?: "thin" | "bold"; f?: Accent | "ink"; c?: Accent }

/** Absolute coordinates. Paths use only M, L, Q, C and Z. */
export type Prim =
  | ["c", number, number, number, Style?]
  | ["e", number, number, number, number, Style?]
  | ["r", number, number, number, number, Style?]
  | ["l", number, number, number, number, Style?]
  | ["p", string, Style?]
  | ["t", number, number, string, number?];

/** at: anchor override, for parts drawn in several places (the label and pointer go there). */
export interface DoodlePart { id: string; label: string; draw: Prim[]; at?: [number, number] }
export interface Doodle { id: string; title: string; tags: string[]; w: number; h: number; parts: DoodlePart[] }

export interface Box { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }
export interface RenderedPart { id: string; label: string; bbox: Box; anchor: Pt }
/** `labels`: the box of each part's written label (with labels on), so a later annotation can keep clear of them. */
export interface RenderedDoodle { svg: string; w: number; h: number; parts: RenderedPart[]; labels: Box[] }
export interface RenderOpts { seed: string; variant?: number; labels?: boolean; highlight?: string[] }

export const LABEL_SIZE = DIAGRAM.labelSize;
const LABEL_GAP = 28; // drawing edge to label text
const LABEL_LINE = Math.round(LABEL_SIZE * 1.4); // min vertical distance between two labels on one side
const HIGHLIGHT = ACCENT.red;

const r1 = (v: number) => Math.round(v * 10) / 10;
const K = 0.5523; // cubic bezier circle constant

/** The outline of a non-text primitive as an absolute path (used for fills and for geometry). */
function outline(p: Exclude<Prim, ["t", ...unknown[]]>): string {
  switch (p[0]) {
    case "c":
    case "e": {
      const [cx, cy, rx] = [p[1], p[2], p[3]], ry = p[0] === "c" ? p[3] : p[4];
      const kx = rx * K, ky = ry * K;
      return `M${cx + rx} ${cy} C${cx + rx} ${cy + ky} ${cx + kx} ${cy + ry} ${cx} ${cy + ry} C${cx - kx} ${cy + ry} ${cx - rx} ${cy + ky} ${cx - rx} ${cy} ` +
        `C${cx - rx} ${cy - ky} ${cx - kx} ${cy - ry} ${cx} ${cy - ry} C${cx + kx} ${cy - ry} ${cx + rx} ${cy - ky} ${cx + rx} ${cy} Z`;
    }
    case "r": return `M${p[1]} ${p[2]} L${p[1] + p[3]} ${p[2]} L${p[1] + p[3]} ${p[2] + p[4]} L${p[1]} ${p[2] + p[4]} Z`;
    case "l": return `M${p[1]} ${p[2]} L${p[3]} ${p[4]}`;
    case "p": return p[1];
  }
}

const ARITY: Record<string, number> = { M: 2, L: 2, Q: 4, C: 6, Z: 0 };

/** Points along a path: every end point plus three samples on each drawn segment (moves are not drawn). */
export function pathPoints(d: string): Pt[] {
  const pts: Pt[] = [];
  let cur: Pt = { x: 0, y: 0 };
  for (const [, cmd, args] of d.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const k = ARITY[cmd];
    if (!k) continue;
    const a = args.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    for (let i = 0; i + k <= a.length; i += k) {
      const ctrl: Pt[] = [cur];
      for (let j = i; j < i + k; j += 2) ctrl.push({ x: a[j], y: a[j + 1] });
      if (cmd !== "M") for (const t of [0.25, 0.5, 0.75]) pts.push(bezier(ctrl, t));
      cur = ctrl[ctrl.length - 1];
      pts.push(cur);
    }
  }
  return pts;
}

function bezier(ctrl: Pt[], t: number): Pt {
  let q = ctrl;
  while (q.length > 1) q = q.slice(1).map((p, i) => ({ x: q[i].x + (p.x - q[i].x) * t, y: q[i].y + (p.y - q[i].y) * t }));
  return q[0];
}

/** Estimated text box: generous, because label() may become wider handwriting. */
export function textBox(x: number, y: number, s: string, size: number, anchor: "start" | "middle" | "end" = "middle"): Box {
  const w = s.length * size * 0.62;
  const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
  return { x: x0, y: y - size * 0.85, w, h: size * 1.1 };
}

function boxOf(pts: Pt[]): Box {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x: r1(x), y: r1(y), w: r1(Math.max(...xs) - x), h: r1(Math.max(...ys) - y) };
}

const corners = (b: Box): Pt[] => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }];

/** Part geometry from the authored numbers: bbox, and an anchor (`at`, else the part's own ink nearest its centre; every part has ink). */
export function partGeometry(part: DoodlePart): { bbox: Box; anchor: Pt } {
  const ink: Pt[] = [], all: Pt[] = [];
  for (const p of part.draw) {
    if (p[0] === "t") all.push(...corners(textBox(p[1], p[2], p[3], p[4] ?? LABEL_SIZE)));
    else ink.push(...pathPoints(outline(p)));
  }
  all.push(...ink);
  const bbox = boxOf(all);
  const c = { x: bbox.x + bbox.w / 2, y: bbox.y + bbox.h / 2 };
  const near = part.at ? { x: part.at[0], y: part.at[1] } : ink.reduce((a, b) => (Math.hypot(b.x - c.x, b.y - c.y) < Math.hypot(a.x - c.x, a.y - c.y) ? b : a));
  return { bbox, anchor: { x: r1(near.x), y: r1(near.y) } };
}

export interface LabelSpot { id: string; text: string; x: number; y: number; align: "start" | "end"; box: Box; leader: [number, number, number, number] }

/**
 * Labels sit in gutters left and right of the drawing, so they never cover it. Each side is sorted by anchor
 * height and pushed down until no two labels are closer than one label line.
 */
export function layoutLabels(parts: { id: string; label: string; anchor: Pt }[], w: number): LabelSpot[] {
  const out: LabelSpot[] = [];
  for (const left of [true, false]) {
    const side = parts.filter((p) => (p.anchor.x < w / 2) === left).sort((a, b) => a.anchor.y - b.anchor.y);
    let last = -Infinity;
    for (const p of side) {
      const y = Math.max(p.anchor.y + LABEL_SIZE * 0.35, last + LABEL_LINE);
      last = y;
      const x = left ? -LABEL_GAP : w + LABEL_GAP, align = left ? "end" : "start";
      const end = left ? x + 8 : x - 8;
      out.push({ id: p.id, text: p.label, x, y, align, box: textBox(x, y, p.label, LABEL_SIZE, align), leader: [p.anchor.x, p.anchor.y, end, y - LABEL_SIZE * 0.35] });
    }
  }
  return out;
}

const STROKE = { thin: DIAGRAM.stroke.thin, bold: DIAGRAM.stroke.bold };

/** Loose ellipse around a part, kept inside the drawing so highlighting never changes the doodle's size. */
export function highlightRing(b: Box, w: number, h: number) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, m = DIAGRAM.stroke.bold;
  return { cx, cy, rx: Math.min(b.w / 2 + 16, cx - m, w - cx - m), ry: Math.min(b.h / 2 + 16, cy - m, h - cy - m) };
}

export function renderDoodleData(d: Doodle, opts: RenderOpts): RenderedDoodle {
  const vs = variantSeed(opts.seed, opts.variant ?? 0);
  let n = 0;
  const seed = () => seedFrom(vs, d.id, n++);
  const geo = d.parts.map((p) => ({ id: p.id, label: p.label, ...partGeometry(p) }));

  const groups = d.parts.map((part) => {
    let strokes = "", fills = "", texts = "";
    for (const p of part.draw) {
      if (p[0] === "t") { texts += label(p[1], p[2], p[3], p[4] ?? LABEL_SIZE); continue; }
      const last = p[p.length - 1];
      const s: Style = typeof last === "object" ? last : {};
      const sw = s.w ? STROKE[s.w] : DIAGRAM.stroke.normal;
      const o = { stroke: s.c ? ACCENT[s.c] : "currentColor", seed: seed() };
      strokes += p[0] === "c" ? sketchCircle(p[1], p[2], p[3], sw, o)
        : p[0] === "e" ? sketchEllipse(p[1], p[2], p[3], p[4], sw, o)
        : p[0] === "r" ? sketchRect(p[1], p[2], p[3], p[4], sw, o)
        : p[0] === "l" ? sketchLine(p[1], p[2], p[3], p[4], sw, o)
        : sketchPath(p[1], sw, o);
      if (s.f) {
        const ink = s.f === "ink";
        fills += sketchPath(outline(p), DIAGRAM.stroke.normal, { stroke: "none", fill: ink ? "currentColor" : ACCENT[s.f as Accent], seed: seed() }); // ink is solid, colour is crayon (design.ts)
      }
    }
    return `<g data-part="${part.id}">${strokes}${fills}${texts}</g>`;
  });

  const lit = new Set(opts.highlight ?? []);
  const rings = geo.filter((g) => lit.has(g.id)).map((g) => {
    const r = highlightRing(g.bbox, d.w, d.h);
    return `<g data-highlight="${g.id}">${sketchEllipse(r.cx, r.cy, r.rx, r.ry, DIAGRAM.stroke.bold, { stroke: HIGHLIGHT, seed: seed() })}</g>`;
  });

  let body = groups.join("") + rings.join("");
  let w = d.w, h = d.h, dx = 0, dy = 0;
  let spots: LabelSpot[] = [];
  if (opts.labels) {
    spots = layoutLabels(geo, d.w);
    body += spots.map((s) => `<g data-label="${s.id}">${sketchLine(...s.leader, DIAGRAM.stroke.thin, { seed: seed() })}${label(s.x, s.y, s.text, LABEL_SIZE, s.align, lit.has(s.id) ? HIGHLIGHT : "currentColor")}</g>`).join("");
    const b = boxOf([{ x: 0, y: 0 }, { x: d.w, y: d.h }, ...spots.flatMap((s) => corners(s.box))]);
    dx = r1(-b.x); dy = r1(-b.y); w = Math.ceil(b.w); h = Math.ceil(b.h);
    body = `<g transform="translate(${dx} ${dy})">${body}</g>`;
  }
  const parts = geo.map((g) => ({ id: g.id, label: g.label, bbox: { ...g.bbox, x: r1(g.bbox.x + dx), y: r1(g.bbox.y + dy) }, anchor: { x: r1(g.anchor.x + dx), y: r1(g.anchor.y + dy) } }));
  return { svg: body, w, h, parts, labels: spots.map((s) => ({ ...s.box, x: r1(s.box.x + dx), y: r1(s.box.y + dy) })) };
}
