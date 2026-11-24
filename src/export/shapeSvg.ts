// Plain-SVG markup for the formula and handwriting shapes, shared by the board (boil variants) and the
// export (finished variant 0; tldraw would otherwise export a foreignObject, which PDF conversion drops).
// Also makes SVG strings safe for svg2pdf.
import { DIAGRAM, esc, seedFrom, sketchRect, toneHex } from "../library/design";
import { getSticker } from "../library/stickers";
import { aiInkTint, HAND, handMarkup, handStrokes, layoutHandwriting, penGroup, strokePaths, strokeWidthFor, variantsMarkup } from "../canvas/handwriting/handwriting";
import { handTex, texToText } from "../canvas/handwriting/tex";

export const LIGHT_INK = "#1C1D22";
export const exportInk = (ai: boolean) => (ai ? aiInkTint(LIGHT_INK) : LIGHT_INK);

/** Characters outside jsPDF's WinAnsi core fonts, replaced for the PDF only. */
const PDF_CHAR_MAP: Record<string, string> = { "Ω": "ohm", "∅": "null", "→": "->", "≤": "<=", "≥": ">=", "≠": "!=", "√": "sqrt" };

// TODO(Chalkify): embed a Unicode TTF (Inter/Kalam subset) in jsPDF so Greek and maths symbols in labels print as-is [src/export/shapeSvg.ts]
/** Resolves `var(--x, fallback)` to its fallback, `currentColor` stays, and maps non-WinAnsi characters. */
export function pdfSafeSvg(svg: string): string {
  let out = svg;
  // Innermost var() first, repeat for nested fallbacks.
  for (let i = 0; i < 5 && /var\(--/.test(out); i++) out = out.replace(/var\(--[\w-]+\s*,\s*([^()]*?)\)/g, "$1").replace(/var\(--[\w-]+\)/g, LIGHT_INK);
  return out.replace(/[Ω∅→≤≥≠√]/g, (c) => PDF_CHAR_MAP[c]);
}

export interface FormulaPayloadLike {
  /** Handwritten formulas also carry their TeX and size, so every boil variant can be re-drawn. */
  formula: { x: number; y: number; w: number; h: number; svg: string; tex?: string; fontPx?: number };
  cards: { symbol: string; meaning: string; sticker: string | null; x: number; y: number; w: number; h: number; fontPx?: number }[];
  arrows: { x1: number; y1: number; x2: number; y2: number }[];
}

/** Nests a standalone <svg> at a position and size (its own x/y/width/height are replaced). */
const nestSvg = (svg: string, x: number, y: number, w: number, h: number) =>
  svg.replace(/^<svg\b[^>]*>/, (tag) => tag.replace(/\s(?:x|y|width|height)="[^"]*"/g, "").replace(/^<svg/, `<svg x="${x}" y="${y}" width="${w}" height="${h}"`));

function formulaInk(f: FormulaPayloadLike["formula"], variants?: number): string {
  const hand = f.tex && f.fontPx ? handTex(f.tex, [], f.fontPx) : null;
  return hand
    ? `<svg x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" viewBox="0 0 ${hand.width} ${hand.height}" overflow="visible">${hand.markup(variants)}</svg>`
    : nestSvg(f.svg, f.x, f.y, f.w, f.h);
}

/** Meaning card: hand-drawn border, sticker, and "symbol: meaning" in handwriting, shrunk to fit the card. */
function cardMarkup(c: FormulaPayloadLike["cards"][number], variants?: number): string {
  const sticker = c.sticker ? getSticker(c.sticker) : null;
  const imgW = sticker ? Math.min(72, c.h - 16) : 0;
  const text = `${texToText(c.symbol)}: ${c.meaning}`;
  const left = c.x + 10 + (imgW ? imgW + 8 : 0), maxWidth = c.x + c.w - 10 - left;
  const full = c.fontPx ?? 28;
  let fontPx = full, l = layoutHandwriting(text, { fontPx, maxWidth, seed: text });
  while (l.height > c.h - 16 && fontPx > full * 0.6) l = layoutHandwriting(text, { fontPx: (fontPx *= 0.9), maxWidth, seed: text });
  // Centre the ink (cap tops to descenders), not the line boxes.
  const lines = Math.round(l.height / (HAND.lineHeight * fontPx));
  const oy = c.y + c.h / 2 - ((0.35 + (lines - 1) * HAND.lineHeight + 1.2) * fontPx) / 2;
  const border = (v: number) => sketchRect(c.x, c.y, c.w, c.h, DIAGRAM.stroke.thin, { fill: DIAGRAM.paper, seed: seedFrom(c.x, c.y, c.w, c.h, v) });
  const ink = (v: number) => strokePaths(handStrokes(text, { fontPx, maxWidth, seed: text, variant: v }).strokes);
  const img = sticker ? `<image href="${esc(sticker.file)}" x="${c.x + 8}" y="${c.y + (c.h - imgW) / 2}" width="${imgW}" height="${imgW}" data-fade=""/>` : "";
  return variantsMarkup(border, variants) + img + `<g transform="translate(${(left - HAND.padLeft * fontPx).toFixed(1)} ${oy.toFixed(1)})">${penGroup(strokeWidthFor(fontPx), variantsMarkup(ink, variants))}</g>`;
}

/**
 * Formula group in pen order: the formula, the arrows, then each card. Boil variants on the board;
 * `variants: 1` gives the finished static drawing for export.
 */
export function formulaMarkup(p: FormulaPayloadLike, variants?: number): string {
  const arrows = p.arrows.map((a) => `<line x1="${a.x1}" y1="${a.y1}" x2="${a.x2}" y2="${a.y2}" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="${a.x2}" cy="${a.y2}" r="3" fill="currentColor"/>`).join("");
  return formulaInk(p.formula, variants) + arrows + p.cards.map((c) => cardMarkup(c, variants)).join("");
}

/** Formula group as plain SVG in its finished state (variant 0), AI tint applied. */
export const formulaExportSvg = (p: FormulaPayloadLike, ai: boolean, tone?: unknown) => `<g color="${toneHex(tone) ?? exportInk(ai)}">${formulaMarkup(p, 1)}</g>`;

/** Handwriting in its finished state (variant 0, no reveal), AI tint applied. */
export const handExportSvg = (text: string, fontPx: number, maxWidth: number, ai: boolean, seed: string, tone?: unknown) =>
  `<g color="${toneHex(tone) ?? exportInk(ai)}">${handMarkup(text, { fontPx, maxWidth, seed }, 1)}</g>`;

/** Library-miss diagram: its stored standalone svg, nested at the shape size. */
export function freeformExportSvg(svg: string, w: number, h: number, ai: boolean, tone?: unknown): string {
  return `<g color="${toneHex(tone) ?? exportInk(ai)}">${svg.replace(/^<svg\b/, `<svg x="0" y="0" width="${w}" height="${h}"`)}</g>`;
}
