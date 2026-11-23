// Plain-SVG export markup for shapes whose on-canvas body is HTML (tldraw would otherwise export a
// foreignObject, which PDF conversion drops). Also makes SVG strings safe for svg2pdf.
import { esc } from "../library/svg";
import { aiInkTint, layoutHandwriting } from "../canvas/handwriting/handwriting";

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
  formula: { x: number; y: number; w: number; h: number; svg: string };
  cards: { symbol: string; meaning: string; sticker: string | null; x: number; y: number; w: number; h: number; fontPx?: number }[];
  arrows: { x1: number; y1: number; x2: number; y2: number }[];
}

/** Formula group as plain SVG: nested MathJax svg, arrows, and card boxes with handwritten-font text. */
export function formulaExportSvg(p: FormulaPayloadLike, ai: boolean): string {
  const ink = exportInk(ai);
  const f = p.formula.svg.replace(/^<svg\b/, `<svg x="${p.formula.x}" y="${p.formula.y}" width="${p.formula.w}" height="${p.formula.h}"`);
  const arrows = p.arrows.map((a) => `<line x1="${a.x1}" y1="${a.y1}" x2="${a.x2}" y2="${a.y2}" stroke="${ink}" stroke-width="2"/><circle cx="${a.x2}" cy="${a.y2}" r="3" fill="${ink}"/>`).join("");
  const cards = p.cards.map((c) => {
    const fs = c.fontPx ?? 28;
    const imgW = c.sticker ? Math.min(72, c.h - 16) : 0;
    const tx = c.x + 10 + (imgW ? imgW + 8 : 0);
    const img = c.sticker ? `<image href="/stickers/${esc(c.sticker)}.svg" x="${c.x + 8}" y="${c.y + (c.h - imgW) / 2}" width="${imgW}" height="${imgW}"/>` : "";
    return `<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="12" fill="#FCFBF7" stroke="${ink}" stroke-width="2"/>${img}<text x="${tx}" y="${c.y + c.h / 2 + fs / 3}" font-size="${fs}" fill="${ink}" font-family="Kalam, cursive"><tspan font-weight="bold">${esc(c.symbol.replace(/^\\/, ""))}</tspan>: ${esc(c.meaning)}</text>`;
  }).join("");
  return `<g color="${ink}">${f}${arrows}${cards}</g>`;
}

/** Handwriting in its final state (no reveal animation), AI tint applied. */
export function handExportSvg(text: string, fontPx: number, maxWidth: number, ai: boolean, seed: string): string {
  const ink = exportInk(ai);
  const { glyphs } = layoutHandwriting(text, { fontPx, maxWidth, seed });
  return `<g fill="${ink}" font-family="Kalam, cursive" font-size="${fontPx}">${glyphs.map((g) => `<text x="${g.x.toFixed(1)}" y="${g.y.toFixed(1)}" transform="rotate(${g.rot.toFixed(2)} ${g.x.toFixed(1)} ${g.y.toFixed(1)})">${esc(g.ch)}</text>`).join("")}</g>`;
}

/** Library-miss diagram: its stored standalone svg, nested at the shape size. */
export function freeformExportSvg(svg: string, w: number, h: number, ai: boolean): string {
  return `<g color="${exportInk(ai)}">${svg.replace(/^<svg\b/, `<svg x="0" y="0" width="${w}" height="${h}"`)}</g>`;
}
