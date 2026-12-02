// Diagram design system — the single source of truth for how every diagram is drawn.
// All component renderers and the AI freeform path go through here, so nothing can draw "off-style":
// stroke weights, the hand-drawn look, fills, the force-vector palette and labels are fixed here, not per shape.
// The look is a confident ink/marker doodle: rough.js (no DOM) supplies the hand-wobbled centerline, and each
// stroke is drawn as a filled outline with varied width and tapered ends (split into a few pieces, which are the
// stop-motion draw-on steps). Coloured fills are crayon (rough zigzag + a static grain filter), translucent fills
// are hatched shading, paper fills stay solid knock-outs. Seeds come from geometry, so output is deterministic
// (screen, PDF and tests agree); withVariant()/boiled() re-seed it for the line-boil variants (motion.ts).
import rough from "roughjs";
import type { Drawable, OpSet, Options } from "roughjs/bin/core";
import { boilMarkup, MOTION, variantSeed } from "../canvas/animation/motion";
import { glyphLook, glyphOf, HAND, handStrokes, penGroup, prng as handPrng, strokeD, strokePaths, strokeWidthFor, writeGlyph, type HandStroke } from "../canvas/handwriting/handwriting";

/** Design tokens. Change the house style here, once. */
export const DIAGRAM = {
  roughness: 1.1, // hand wobble of the centerline
  bowing: 1.5,
  stroke: { thin: 2, normal: 4, bold: 5, vector: 6 },
  /** Ink outline: peak width relative to the stroke weight, taper lengths (in stroke weights), px per draw-on piece. */
  ink: { width: 1.15, taperStart: 5, taperEnd: 9, piecePx: 140, maxPieces: 4, samplePx: 10 },
  crayon: { fillStyle: "zigzag", hachureGap: 5, fillWeight: 3, hachureAngle: -41 },
  shade: { fillStyle: "hachure", hachureGap: 8, fillWeight: 1.5, hachureAngle: 41 },
  labelSize: 24,
  paper: "var(--color-paper, #FCFBF7)",
};

/**
 * Meaning colours the AI may give a whole drawing or one diagram box (blood/heat red, water/cold blue, plants
 * green, energy orange, ...). Tuned for the light board paper. "ink" = the normal ink.
 */
export const TONES = { ink: "", red: "#D93D42", blue: "#2563EB", green: "#15924F", orange: "#E07010", purple: "#7C3AED", brown: "#8B5A2B", teal: "#0E8A82" } as const;
export type Tone = keyof typeof TONES;
export const TONE_NAMES = Object.keys(TONES) as [Tone, ...Tone[]];
/** The hex for a tone name, or null for ink, unknown or non-string values (meta can be anything). */
export const toneHex = (t: unknown): string | null => (typeof t === "string" && Object.hasOwn(TONES, t) && TONES[t as Tone]) || null;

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

// ---------- boil variants ----------

let variant = 0;

/** Runs `fn` with every seed shifted to boil variant `i` (0 = the plain drawing). Render functions are synchronous. */
export function withVariant<T>(i: number, fn: () => T): T {
  const prev = variant;
  variant = i;
  try { return fn(); } finally { variant = prev; }
}

const vary = (seed: number) => (variant ? seedFrom(variantSeed(String(seed), variant)) : seed);

/** The drawing rendered MOTION.boilVariants times (variant 0 first) inside the boil group. */
export const boiled = (fn: () => string) => boilMarkup(Array.from({ length: MOTION.boilVariants }, (_, i) => withVariant(i, fn)));

// ---------- crayon grain ----------

export const GRAIN_ID = "chalk-grain";

/** Static paper-grain mask for crayon fills. Register once per page; never animate it. */
export const grainFilter = () =>
  `<filter id="${GRAIN_ID}" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -2.2 1.6" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter>`;

/** Drops the grain reference (exports and PDF have no page defs). */
export const withoutGrain = (svg: string) => svg.replaceAll(` filter="url(#${GRAIN_ID})"`, "");

// ---------- ink strokes ----------

type Pt = [number, number];

/** Hand-wobbled centerlines (one per pen-down) sampled from rough's path ops. */
function centerlines(set: OpSet): Pt[][] {
  const lines: Pt[][] = [];
  let cur: Pt[] = [], last: Pt = [0, 0];
  const step = DIAGRAM.ink.samplePx;
  for (const { op, data } of set.ops) {
    if (op === "move") { last = [data[0], data[1]]; cur = [last]; lines.push(cur); continue; }
    if (op !== "bcurveTo") continue; // the primitives here only produce move + bcurveTo pen paths
    const [x0, y0] = last, [x1, y1, x2, y2, x, y] = data;
    const k = Math.max(1, Math.ceil((Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x - x2, y - y2)) / step));
    for (let i = 1; i <= k; i++) {
      const t = i / k, u = 1 - t;
      cur.push([u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y]);
    }
    last = cur[cur.length - 1];
  }
  return lines;
}

const dir = (a: Pt, b: Pt) => Math.atan2(b[1] - a[1], b[0] - a[0]);

/** Joins pen-downs that carry on smoothly from the one before (curve segments of a path); corners stay separate. */
function joinSmooth(lines: Pt[][], sw: number): Pt[][] {
  const out: Pt[][] = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    const end = prev?.[prev.length - 1];
    const turn = prev && Math.abs(((dir(prev[Math.max(0, prev.length - 3)], end) - dir(l[0], l[Math.min(2, l.length - 1)]) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
    if (prev && Math.hypot(l[0][0] - end[0], l[0][1] - end[1]) < sw * 1.5 && turn < 0.6) prev.push(...l.slice(1));
    else out.push(l);
  }
  return out;
}

/** Small seeded PRNG (mulberry32) for the pressure wobble. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Closed outline through the polygon's edge midpoints (quadratic smoothing). */
function outlinePath(o: Pt[]): string {
  let d = `M${n((o[0][0] + o[1][0]) / 2)} ${n((o[0][1] + o[1][1]) / 2)}`;
  for (let i = 1; i <= o.length; i++) {
    const a = o[i % o.length], b = o[(i + 1) % o.length];
    d += `Q${n(a[0])} ${n(a[1])} ${n((a[0] + b[0]) / 2)} ${n((a[1] + b[1]) / 2)}`;
  }
  return d + "Z";
}

/**
 * One ink stroke: a filled outline whose width follows a seeded pressure wobble and tapers at both ends, cut into
 * up to DIAGRAM.ink.maxPieces pieces (overlapping by one sample so no seam shows) that the draw-on reveals in turn.
 */
function inkStroke(pts: Pt[], sw: number, color: string, seed: number): string {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const len = s[s.length - 1];
  if (!(len > 0.5)) return "";
  const { width, taperStart, taperEnd, piecePx, maxPieces } = DIAGRAM.ink;
  const r = prng(seed), ph1 = r() * 6.283, ph2 = r() * 6.283, fr = 1 + r() * 1.5;
  const ta = Math.min(len * 0.3, sw * taperStart), tb = Math.min(len * 0.4, sw * taperEnd);
  const left: Pt[] = [], right: Pt[] = [];
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const nl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / nl, ny = (b[0] - a[0]) / nl;
    const t = s[i] / len;
    const press = 0.8 + 0.2 * Math.sin(t * 6.283 * fr + ph1) + 0.1 * Math.sin(t * 17 + ph2);
    const taper = Math.max(0.12, Math.min(1, s[i] / ta, (len - s[i]) / tb)) ** 0.7;
    const w = (sw * width * press * taper) / 2;
    left.push([p[0] + nx * w, p[1] + ny * w]);
    right.push([p[0] - nx * w, p[1] - ny * w]);
  });
  const k = Math.min(pts.length - 1, maxPieces, Math.ceil(len / piecePx));
  const cut = (j: number) => Math.round((j * (pts.length - 1)) / k);
  let out = "";
  for (let j = 0; j < k; j++) {
    const a = cut(j), b = Math.min(pts.length - 1, cut(j + 1) + 1);
    out += `<path d="${outlinePath([...left.slice(a, b + 1), ...right.slice(a, b + 1).reverse()])}" fill="${color}"/>`;
  }
  return `<g data-stroke="">${out}</g>`;
}

// ---------- fills ----------

type FillLook = { rough: Options; attrs: string };

/** Paper = solid knock-out, ink = solid (dots, pupils); translucent = hatched shading (opacity from its alpha); any other colour = crayon. */
function fillLook(fill: string): FillLook {
  if (/paper|#fcfbf7|#fff\b|#ffffff|white|currentcolor/i.test(fill)) return { rough: { fill, fillStyle: "solid" }, attrs: "" };
  const rgba = /rgba\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/.exec(fill);
  if (rgba && Number(rgba[4]) < 0.5) {
    return { rough: { ...DIAGRAM.shade, fill: `rgb(${rgba[1]},${rgba[2]},${rgba[3]})` }, attrs: ` opacity="${n(Math.min(0.8, Number(rgba[4]) * 4))}"` };
  }
  return { rough: { ...DIAGRAM.crayon, fill }, attrs: ` filter="url(#${GRAIN_ID})"` };
}

/** Rough options for one primitive: seed shifted to the current boil variant, single pen pass, fill look. */
function opts(seed: number, o: SketchOpts): { rough: Options; attrs: string } {
  const look = o.fill && o.fill !== "none" ? fillLook(o.fill) : { rough: {}, attrs: "" };
  return { rough: { seed: vary(seed), disableMultiStroke: true, disableMultiStrokeFill: true, ...look.rough }, attrs: look.attrs };
}

/** Drawable to SVG: its fill (a [data-fill] group, under the outline) then one ink stroke per pen-down. */
function serialize(d: Drawable, stroke: string, sw: number, attrs: string): string {
  let fill = "", ink = "";
  for (const set of d.sets as OpSet[]) {
    if (set.type === "path") {
      joinSmooth(centerlines(set), sw).forEach((pts, i) => (ink += inkStroke(pts, sw, stroke, d.options.seed + i)));
      continue;
    }
    // One decimal, like the ink strokes (svg.ts): rough's full floats were most of a drawing's bytes (a hero character
    // 106 KB), for differences far under a pixel.
    const path = gen.opsToPath(set, 1);
    if (!path || /NaN/.test(path)) continue;
    fill += set.type === "fillPath"
      ? `<path d="${path}" fill="${d.options.fill}" stroke="none"/>`
      : `<path d="${path}" fill="none" stroke="${d.options.fill}" stroke-width="${d.options.fillWeight}" stroke-linecap="round"/>`;
  }
  return (fill ? `<g data-fill=""${attrs}>${fill}</g>` : "") + ink;
}

export interface SketchOpts { stroke?: string; fill?: string; seed?: number }

function sketch(make: (o: Options) => Drawable, seed: number, sw: number, o: SketchOpts): string {
  const stroke = o.stroke ?? "currentColor";
  const { rough: r, attrs } = opts(o.seed ?? seed, o);
  return serialize(make({ stroke, strokeWidth: sw, ...r }), stroke, sw, attrs);
}

export const sketchLine = (x1: number, y1: number, x2: number, y2: number, sw = DIAGRAM.stroke.normal, o: SketchOpts = {}) =>
  sketch((r) => gen.line(x1, y1, x2, y2, r), seedFrom(x1, y1, x2, y2), sw, { ...o, fill: undefined });

export const sketchPath = (d: string, sw = DIAGRAM.stroke.normal, o: SketchOpts = {}) =>
  sketch((r) => gen.path(d, r), seedFrom(d), sw, o);

export const sketchRect = (x: number, y: number, w: number, h: number, sw = DIAGRAM.stroke.normal, o: SketchOpts = {}) =>
  sketch((r) => gen.rectangle(x, y, w, h, r), seedFrom(x, y, w, h), sw, o);

export const sketchCircle = (cx: number, cy: number, r: number, sw = DIAGRAM.stroke.normal, o: SketchOpts = {}) =>
  sketch((ro) => gen.circle(cx, cy, r * 2, ro), seedFrom(cx, cy, r), sw, o);

export const sketchEllipse = (cx: number, cy: number, rx: number, ry: number, sw = DIAGRAM.stroke.normal, o: SketchOpts = {}) =>
  sketch((r) => gen.ellipse(cx, cy, rx * 2, ry * 2, r), seedFrom(cx, cy, rx, ry), sw, o);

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

/**
 * Handwritten text on a grid, for code: every character in its own `col`-wide column, centred in it and squeezed to fit,
 * so indentation lines up and short marks ("." "," "-") never hide under the next letter. (x, y) is the left of the
 * first column on the baseline. Same pen as label(): single strokes over a paper halo, seeded by the text and position.
 */
export function gridLabel(x: number, y: number, s: string, size: number, col: number, fill = "currentColor") {
  const seed = String(seedFrom(s, x, y));
  const lay = handPrng(seed), pen = handPrng(`${variantSeed(seed, 0)}:pen`);
  const shear = Math.tan(((1 + lay() * 3) * Math.PI) / 180);
  const strokes: HandStroke[] = [];
  [...s].forEach((ch, i) => {
    if (ch === " ") return;
    const adv = (glyphOf(ch)[0] * size) / 1000, look = glyphLook(lay);
    const wide = Math.min(look.wide, (col * 1.12) / Math.max(1, adv));
    strokes.push(...writeGlyph(ch, x + i * col + (col - adv * wide) / 2, y, size, shear, { ...look, wide, dx: 0 }, pen, HAND.jitter * size));
  });
  if (!strokes.length) return "";
  const sw = strokeWidthFor(size, true);
  const halo = `<path d="${strokes.map(strokeD).join(" ")}" fill="none" stroke="${DIAGRAM.paper}" stroke-width="${n(sw + size / 7)}"/>`;
  return `<g data-label="${esc(s)}" stroke-linecap="round" stroke-linejoin="round">${halo}${penGroup(sw, strokePaths(strokes, fill))}</g>`;
}

/**
 * Several ink strokes (each `<g data-stroke>` of outline pieces) as one stroke, so the draw-on gives them one slot
 * and reveals their pieces in order over at most DRAW_IN.maxSteps frames: a dashed loop draws around in one go
 * instead of taking a slot per dash.
 */
export const oneStroke = (strokes: string) => strokes.replace(/<\/g><g data-stroke="">/g, "");

/**
 * A polyline cut into dashes, as path data (one short pen stroke each): `dash` long, `gap` apart, measured along it.
 * Draw them with `path()` and join them with `oneStroke` so the line draws on in one go.
 */
export function dashPaths(pts: { x: number; y: number }[], dash: number, gap: number): string[] {
  const r1 = (v: number) => v.toFixed(1);
  const d = (ps: { x: number; y: number }[]) => ps.map((p, j) => `${j ? "L" : "M"}${r1(p.x)} ${r1(p.y)}`).join(" ");
  const out: string[] = [];
  if (!pts.length) return out;
  let pen = true, left = dash, cur = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1]!;
    const b = pts[i]!;
    let seg = Math.hypot(b.x - a.x, b.y - a.y);
    while (seg > left) {
      const t = left / seg, m = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (pen) out.push(d([...cur, m]));
      pen = !pen; left = pen ? dash : gap; cur = [m]; seg -= Math.hypot(m.x - a.x, m.y - a.y); a = m;
    }
    left -= seg;
    cur.push(b);
  }
  if (pen && cur.length > 1) out.push(d(cur));
  return out;
}

/** A crisp solid arrow head with its tip at (x, y), pointing along `angle` (radians), for curved arrows. */
export function arrowHead(x: number, y: number, angle: number, head = 14, stroke = "currentColor", sw: number = DIAGRAM.stroke.thin) {
  const h1 = [x - head * Math.cos(angle - 0.4), y - head * Math.sin(angle - 0.4)];
  const h2 = [x - head * Math.cos(angle + 0.4), y - head * Math.sin(angle + 0.4)];
  return `<path data-fade="" d="M${n(h1[0])} ${n(h1[1])} L${n(x)} ${n(y)} L${n(h2[0])} ${n(h2[1])} Z" fill="${stroke}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
}

/** Force / quantity vector: an ink shaft with a crisp solid head (heads stay crisp for legibility; it pops in after the shaft). */
export function vector(x1: number, y1: number, x2: number, y2: number, sw = DIAGRAM.stroke.vector, o: SketchOpts & { head?: number } = {}) {
  const stroke = o.stroke ?? "currentColor", head = o.head ?? 18;
  const a = Math.atan2(y2 - y1, x2 - x1);
  const bx = x2 - head * 0.8 * Math.cos(a), by = y2 - head * 0.8 * Math.sin(a);
  const h1 = [x2 - head * Math.cos(a - 0.4), y2 - head * Math.sin(a - 0.4)];
  const h2 = [x2 - head * Math.cos(a + 0.4), y2 - head * Math.sin(a + 0.4)];
  return sketchLine(x1, y1, bx, by, sw, { stroke, seed: o.seed }) +
    `<path data-fade="" d="M${n(h1[0])} ${n(h1[1])} L${n(x2)} ${n(y2)} L${n(h2[0])} ${n(h2[1])} Z" fill="${stroke}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
}
