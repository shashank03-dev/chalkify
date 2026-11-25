// Real handwriting: single-stroke centerline glyphs (EMS Tech + hand-drawn maths) laid out as ordered pen
// strokes, so the stop-motion reveal writes each letter instead of tracing a font outline.
// - Layout (wrap, slant, per-glyph scale/tilt, baseline drift) is seeded by `seed` only: every boil variant
//   has the same size and letter positions. The pen's point jitter is seeded per variant (variantSeed).
// - Strokes come out in writing order: letter by letter, each letter in its pen order, and i/j dots and
//   full stops at the end of their word.
import { boilMarkup, MOTION, variantSeed } from "../animation/motion";
import { EMS_TECH } from "./emsTech";
import { HAND_GLYPHS } from "./handGlyphs";

export const AI_TINT_TARGET = "#3B3FD8";
export const AI_TINT_TEACHER_SHARE = 0.85;

const hex = (s: string) => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};

/** AI ink tint: teacher ink at 85% blended toward Chalk Indigo. Falls back to the light-mode ink. */
export function aiInkTint(teacherInk: string): string {
  const a = hex(teacherInk) ?? hex("#1C1D22")!, b = hex(AI_TINT_TARGET)!;
  return "#" + a.map((v, i) => Math.round(v * AI_TINT_TEACHER_SHARE + b[i] * (1 - AI_TINT_TEACHER_SHARE)).toString(16).padStart(2, "0")).join("");
}

/**
 * Page metrics in em. The ink of n lines fits in (width + 1 em) x (n·lineHeight + 0.3 em), the note box,
 * from ² above to y/g/j below (accented capitals such as À poke ~0.06 em above the first line).
 */
export const HAND = { lineHeight: 1.3, baseline: 1.08, padLeft: 0.25, space: 0.4, stroke: 0.07, minStrokePx: 1.8, jitter: 0.012, dot: 0.06 } as const;

/** Typographic look-alikes the model writes that the font spells differently. */
const ALIAS: Record<string, string> = { "∆": "Δ", "‘": "'", "’": "'", "‐": "-", "‑": "-", "∗": "*", "⋅": "·", "∙": "·" };

/** Nothing to write: a lone accent mark or an invisible format character (zero-width space, joiner, BOM). */
const INVISIBLE = /^[\p{M}\p{Cf}]+$/u;

/**
 * Glyph for a character: hand-drawn table, then the font, then its accent-free form, else "?". A mark or an
 * invisible character takes no room and draws nothing. Never throws.
 */
export function glyphOf(ch: string): [number, number[][]] {
  if (INVISIBLE.test(ch)) return [0, []];
  const k = ALIAS[ch] ?? ch;
  const base = k.normalize("NFKD").replace(/\p{M}/gu, "");
  return HAND_GLYPHS[k] ?? EMS_TECH[k] ?? HAND_GLYPHS[base] ?? EMS_TECH[base] ?? EMS_TECH["?"];
}

/** Seeded uniform [0, 1). */
export function prng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
}

/** One pen stroke: flat [x0, y0, x1, y1, ...] in px, and its length (pen time is proportional to it). */
export interface HandStroke { pts: number[]; len: number }

/** Per-glyph look, drawn from the layout seed so all boil variants agree. */
export interface GlyphLook { scale: number; wide: number; lean: number; tilt: number; dx: number; dy: number }
export const glyphLook = (r: () => number): GlyphLook => ({
  scale: 1 + (r() - 0.5) * 0.06, // size: kept small so ² and descenders stay in the note box
  wide: 1 + (r() - 0.5) * 0.1, // narrower or wider letter
  lean: (r() - 0.5) * 0.08, // slant on top of the note's lean
  tilt: (r() - 0.5) * 0.07,
  dx: (r() - 0.5) * 0.03,
  dy: (r() - 0.5) * 0.03,
});

/**
 * Strokes of one glyph with its left edge at penX and its baseline at baseY (px), sized fontPx.
 * `shear` leans it right; `jitter` moves each point by up to ±jitterPx (the boil).
 */
export function writeGlyph(ch: string, penX: number, baseY: number, fontPx: number, shear: number, look: GlyphLook, jitter: () => number, jitterPx: number): HandStroke[] {
  const [adv, strokes] = glyphOf(ch);
  const s = (fontPx / 1000) * look.scale, cos = Math.cos(look.tilt), sin = Math.sin(look.tilt);
  const cx = adv / 2, cy = -300; // tilt about the middle of the x-height
  return strokes.map((st) => {
    const pts: number[] = [];
    let len = 0;
    for (let i = 0; i < st.length; i += 2) {
      const gx = st[i] - cx, gy = st[i + 1] - cy;
      const ly = (gx * sin + gy * cos + cy) * s;
      const x = penX + ((gx * cos - gy * sin) * look.wide + cx) * s - ly * (shear + look.lean) + look.dx * fontPx + (jitter() - 0.5) * 2 * jitterPx;
      const y = baseY + ly + look.dy * fontPx + (jitter() - 0.5) * 2 * jitterPx;
      if (i) len += Math.hypot(x - pts[pts.length - 2], y - pts[pts.length - 1]);
      pts.push(x, y);
    }
    return { pts, len };
  });
}

export const advancePx = (text: string, fontPx: number) => [...text].reduce((w, ch) => w + glyphOf(ch)[0], 0) * (fontPx / 1000);

export interface HandOptions { fontPx: number; maxWidth?: number; seed?: string; variant?: number }
export interface HandLayout { strokes: HandStroke[]; width: number; height: number }

/** Greedy word wrap on advance widths; a word wider than the line is broken between letters. */
function wrap(text: string, fontPx: number, maxW: number): { lines: string[][]; width: number } {
  const space = HAND.space * fontPx;
  const lines: string[][] = [[]];
  let x = 0, width = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const pieces: string[] = [];
    for (const ch of word) {
      const last = pieces.length - 1;
      if (last >= 0 && advancePx(pieces[last] + ch, fontPx) <= maxW) pieces[last] += ch;
      else pieces.push(ch);
    }
    for (const piece of pieces) {
      const w = advancePx(piece, fontPx);
      if (x > 0 && x + w > maxW) { lines.push([]); x = 0; }
      lines[lines.length - 1].push(piece);
      width = Math.max(width, x + w);
      x += w + space;
    }
  }
  return { lines, width };
}

/**
 * Lays text out as ordered pen strokes. Deterministic per (seed, variant); width and height depend only on
 * text, fontPx and maxWidth. Whitespace collapses; unknown characters are written as "?".
 */
export function handStrokes(raw: string, o: HandOptions): HandLayout {
  // Composed form ("e" + a separate accent mark is "é", one letter), without invisible format characters (a byte-
  // order mark would otherwise count as a space).
  const text = raw.normalize("NFC").replace(/\p{Cf}/gu, ""), px = o.fontPx, seed = o.seed ?? raw;
  const { lines, width } = wrap(text, px, o.maxWidth ?? Infinity);
  const lay = prng(seed), pen = prng(`${variantSeed(seed, o.variant ?? 0)}:pen`);
  const shear = Math.tan(((2 + lay() * 5) * Math.PI) / 180); // one steady right lean per note, 2–7°
  const phase = lay() * Math.PI * 2;
  const jitterPx = HAND.jitter * px;
  const strokes: HandStroke[] = [];
  lines.forEach((words, li) => {
    let x = HAND.padLeft * px;
    for (const word of words) {
      const dots: HandStroke[] = [];
      for (const ch of word) {
        const drift = Math.sin(phase + x / px / 1.7 + li) * 0.02 * px; // the baseline wanders a little
        for (const st of writeGlyph(ch, x, li * HAND.lineHeight * px + HAND.baseline * px + drift, px, shear, glyphLook(lay), pen, jitterPx)) {
          (st.len < HAND.dot * px ? dots : strokes).push(st);
        }
        x += advancePx(ch, px);
      }
      strokes.push(...dots);
      x += HAND.space * px;
    }
  });
  return { strokes, width, height: width > 0 ? lines.length * HAND.lineHeight * px : 0 };
}

/** The note layout the board sizes chalk-hand shapes with (box = width + fontPx by height + 0.3·fontPx). */
export const layoutHandwriting = (text: string, o: Omit<HandOptions, "variant">) => handStrokes(text, o);

/** Marker width for a size: heavier for headings, never thinner than a readable hairline. */
export const strokeWidthFor = (fontPx: number, bold = false) => Math.max(HAND.minStrokePx, fontPx * HAND.stroke * (bold ? 1.3 : 1));

const f = (v: number) => (Math.round(v * 10) / 10).toString();

/** Path data of one stroke: a polyline. */
export const strokeD = ({ pts }: HandStroke) => `M${pts.map((v, i) => (i && i % 2 === 0 ? `L${f(v)}` : f(v))).join(" ")}`;

/** Stroke paths in pen order: one <path> per stroke, each with its own stroke so the draw-on finds it. */
export const strokePaths = (strokes: HandStroke[], stroke = "currentColor") => strokes.map((st) => `<path d="${strokeD(st)}" fill="none" stroke="${stroke}"/>`).join("");

/** Round-capped marker group around stroke paths. */
export const penGroup = (sw: number, inner: string) => `<g stroke-width="${f(sw)}" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`;

/** Boil markup: `variants` renders (variant 0 first) of the same drawing; one variant = plain static strokes. */
export function variantsMarkup(render: (variant: number) => string, variants: number = MOTION.boilVariants): string {
  const all = Array.from({ length: variants }, (_, v) => render(v));
  return variants > 1 ? boilMarkup(all) : all[0];
}

/** Handwritten text as markup: boil variants on the board, `variants: 1` for the static export. */
export function handMarkup(text: string, o: Omit<HandOptions, "variant">, variants?: number): string {
  return penGroup(strokeWidthFor(o.fontPx), variantsMarkup((v) => strokePaths(handStrokes(text, { ...o, variant: v }).strokes), variants));
}

/** Write-on time: MOTION.charMs per written character, capped at MOTION.maxRevealMs. */
export const writeMs = (text: string) => Math.min(text.replace(/\s/g, "").length * MOTION.charMs, MOTION.maxRevealMs);
