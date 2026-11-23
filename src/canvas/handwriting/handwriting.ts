// Handwriting font approach (spec 4.9, A9): teacher's Calligraphr font or Kalam, per-glyph jitter,
// baseline wobble, 2–3 alternates per character, stroke-dash reveal, and always the AI ink tint.
export const KALAM_STACK = "Kalam, 'Comic Neue', cursive";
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

export const TEACHER_FONT_FAMILY = "chalk-teacher-hand";

/** @font-face for an uploaded Calligraphr TTF/OTF, or null when the teacher has none (use Kalam). */
export function teacherFontFace(fontUrl: string | null): string | null {
  if (!fontUrl || !/^(https:\/\/|\/)[^\s"'()]+\.(ttf|otf|woff2?)(\?[^\s"'()]*)?$/i.test(fontUrl)) return null;
  return `@font-face{font-family:"${TEACHER_FONT_FAMILY}";src:url("${fontUrl}");font-display:swap;}`;
}

export function handFontStack(fontUrl: string | null): string {
  return teacherFontFace(fontUrl) ? `"${TEACHER_FONT_FAMILY}", ${KALAM_STACK}` : KALAM_STACK;
}

export interface Glyph { ch: string; x: number; y: number; rot: number; scale: number; skew: number; alt: 0 | 1 | 2; line: number }

function prng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507)) >>> 0) / 4294967296;
}

// TODO(Chalkify): use real Calligraphr alternate glyphs via OpenType salt/calt when the uploaded font has them; today alternates are emulated with scale/skew [src/canvas/handwriting/handwriting.ts]
/** Alternates are emulated as small fixed shape variants (scale/skew) on top of the font's own glyphs. */
const ALTS = [{ scale: 1, skew: 0 }, { scale: 0.96, skew: -3 }, { scale: 1.04, skew: 2.5 }] as const;

/**
 * Glyph layout with jitter (±1.2° rotation, ±0.04 em offset), a sine baseline wobble (±0.06 em),
 * and an alternate per character that never repeats for the same letter twice in a row.
 * Wraps on spaces at maxWidth. Deterministic for a given seed.
 */
export function layoutHandwriting(text: string, opts: { fontPx: number; maxWidth?: number; seed?: string; lineHeight?: number }): { glyphs: Glyph[]; width: number; height: number } {
  const fs = opts.fontPx, adv = fs * 0.52, lh = (opts.lineHeight ?? 1.35) * fs, maxW = opts.maxWidth ?? Infinity;
  const r = prng(opts.seed ?? text);
  const lastAlt = new Map<string, number>();
  const glyphs: Glyph[] = [];
  let x = 0, line = 0, width = 0;
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  words.forEach((w, wi) => {
    const ww = w.length * adv;
    if (x > 0 && x + ww > maxW) { line++; x = 0; }
    for (const ch of w) {
      let alt = Math.floor(r() * 3) as 0 | 1 | 2;
      if (lastAlt.get(ch) === alt) alt = ((alt + 1) % 3) as 0 | 1 | 2;
      lastAlt.set(ch, alt);
      const wobble = Math.sin((x / fs) * 1.7 + line) * 0.06 * fs;
      glyphs.push({ ch, x: x + (r() - 0.5) * 0.08 * fs, y: line * lh + fs + wobble + (r() - 0.5) * 0.08 * fs, rot: (r() - 0.5) * 2.4, scale: ALTS[alt].scale, skew: ALTS[alt].skew, alt, line });
      x += adv;
    }
    width = Math.max(width, x);
    if (wi < words.length - 1) x += adv * 0.6;
  });
  return { glyphs, width, height: glyphs.length ? (line + 1) * lh : 0 };
}

/** Stroke-dash reveal timing: each glyph starts after the previous, a little faster for long answers. */
export function revealDelays(count: number, totalMaxMs = 2500, perGlyphMs = 60): number[] {
  const step = count > 0 ? Math.min(perGlyphMs, totalMaxMs / count) : 0;
  return Array.from({ length: count }, (_, i) => Math.round(i * step));
}
