// A correction on the board (board-corrections skill, rule 7): one handwritten line in red pen, "wrong -> right",
// with the wrong words struck through. Drawn through the house primitives (svg.ts), so it draws on stroke by stroke
// like everything else: the wrong words, the strike, the arrow, then the right words. One variant: it never boils.
import { HAND, handStrokes } from "@/canvas/handwriting/handwriting";
import { DIAGRAM, seedFrom, TONES } from "./design";
import { arrow, line, text } from "./svg";

/** Pen size, gap around the arrow, arrow length, margin, and the red pen. */
export const CORRECTION = { px: 36, gap: 18, arrow: 56, pad: 14, color: TONES.red } as const;

export function correctionSvg(wrong: string, right: string): { svg: string; w: number; h: number } {
  const { px, gap, pad, color } = CORRECTION;
  const width = (s: string) => handStrokes(s, { fontPx: px, seed: String(seedFrom(s)) }).width + HAND.padLeft * px * 2;
  const ww = width(wrong), rw = width(right);
  const base = pad + px * 1.05, mid = base - px * 0.32;
  const a0 = pad + ww + gap, a1 = a0 + CORRECTION.arrow, r0 = a1 + gap;
  const w = Math.ceil(r0 + rw + pad), h = Math.ceil(base + px * 0.45 + pad);
  const body = text(pad, base, wrong, px, "start", color) +
    line(pad - 2, mid, pad + ww + 2, mid + 2, DIAGRAM.stroke.normal, color) +
    arrow(a0, mid, a1, mid, DIAGRAM.stroke.normal, 14, color) +
    text(r0, base, right, px, "start", color);
  const label = `${wrong} corrected to ${right}`.replace(/[<>&"]/g, "");
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="${label}">${body}</svg>`, w, h };
}
