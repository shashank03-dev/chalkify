// Formula placement (spec 4.7): free space near the last stroke, inside the safe frame, the formula
// handwritten (MathJax SVG for TeX outside the handwritten subset), one meaning card per variable ordered
// by the variable's x so arrows never cross.
// Doesn't fit -> shrink to the minimum readable size -> else fresh space + morph focus + link arrow back.
import type { Rect, SafeFrame, Subject, StickerEntry } from "@contracts/types";
import { minScaleFor } from "../canvas/safeFrame";
import { getSticker, searchStickers } from "../library/stickers";
import { DEFAULT_GAP, findFreeSpace, largestFit, type Point } from "./freeSpace";
import { handTex } from "../canvas/handwriting/tex";
import { renderTex, type RenderedTex } from "./mathjax";

export interface FormulaVariable { symbol: string; meaning: string; sticker?: string | null }
export interface FormulaRequest { tex: string; variables: FormulaVariable[]; fontPx?: number; subject?: Subject | null }
export interface MeaningCard { symbol: string; meaning: string; sticker: StickerEntry | null; rect: Rect; fontPx: number }
export interface FormulaPlacement {
  mode: "placed" | "shrunk" | "fresh";
  scale: number;
  group: Rect;
  formula: Rect & { svg: string; tex?: string; fontPx?: number };
  cards: MeaningCard[]; // left to right, same order as the variables appear in the formula
  arrows: { symbol: string; from: Point; to: Point }[];
  linkArrow: { from: Point; to: Point } | null; // fresh space only: back to where the teacher was
  focus: Rect | null; // fresh space only: frame this with the morphing viewport
}

/** Card text is the smallest text in the group, so it sets how far the group may shrink. */
export const CARD = { w: 300, h: 130, gap: 20, arrowSpace: 70, fontPx: 32 } as const;
export const DEFAULT_FORMULA_FONT_PX = 48;

/** A rendered formula; `hand` when it is handwritten (the shape re-draws it from tex + fontPx). */
export type RenderedFormula = RenderedTex & { hand?: boolean };

/** Handwritten when the TeX is in the simple subset the board writes, else MathJax. */
export function renderFormula(tex: string, symbols: string[] = [], fontPx = DEFAULT_FORMULA_FONT_PX): RenderedFormula {
  const h = handTex(tex, symbols, fontPx);
  if (!h) return renderTex(tex, symbols, fontPx);
  const w = h.width.toFixed(1), ht = h.height.toFixed(1);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${ht}" viewBox="0 0 ${w} ${ht}">${h.markup(1)}</svg>`, width: h.width, height: h.height, varX: h.varX, hand: true };
}

export interface PlaceFormulaArgs {
  bounds: Rect[];
  lastStroke: Point | null;
  safeFrame: SafeFrame;
  render?: (tex: string, symbols: string[], fontPx: number) => RenderedFormula;
  gap?: number;
}

interface Layout { w: number; h: number; formula: Rect; cards: { v: FormulaVariable; rect: Rect; x: number }[] }

/** Unscaled layout at origin. Cards sorted by each variable's x in the rendered formula. */
function layoutAtOrigin(r: RenderedTex, vars: FormulaVariable[]): Layout {
  const n = vars.length;
  const rowW = n ? n * CARD.w + (n - 1) * CARD.gap : 0;
  const w = Math.max(r.width, rowW);
  const h = r.height + (n ? CARD.arrowSpace + CARD.h : 0);
  const fx = (w - r.width) / 2;
  const sorted = vars
    .map((v, i) => ({ v, i, x: r.varX[v.symbol] ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.x - b.x || a.i - b.i);
  const cx0 = (w - rowW) / 2;
  const cards = sorted.map((s, k) => ({
    v: s.v,
    x: fx + (Number.isFinite(s.x) ? s.x : r.width),
    rect: { x: cx0 + k * (CARD.w + CARD.gap), y: r.height + CARD.arrowSpace, w: CARD.w, h: CARD.h },
  }));
  return { w, h, formula: { x: fx, y: 0, w: r.width, h: r.height }, cards };
}

const place = (r: Rect, ox: number, oy: number, s: number): Rect => ({ x: ox + r.x * s, y: oy + r.y * s, w: r.w * s, h: r.h * s });

function resolveSticker(v: FormulaVariable, subject?: Subject | null): StickerEntry | null {
  if (v.sticker) return getSticker(v.sticker);
  return searchStickers(v.meaning, subject, 1)[0] ?? null;
}

export function placeFormula(req: FormulaRequest, args: PlaceFormulaArgs): FormulaPlacement {
  const fontPx = req.fontPx ?? DEFAULT_FORMULA_FONT_PX;
  const gap = args.gap ?? DEFAULT_GAP;
  const frame = args.safeFrame;
  const rendered = (args.render ?? renderFormula)(req.tex, req.variables.map((v) => v.symbol), fontPx);
  const L = layoutAtOrigin(rendered, req.variables);
  const size = { w: L.w, h: L.h };
  const near = args.lastStroke ?? { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 };
  // Smallest text in the group (formula or card text) must stay at or above the back-row minimum.
  const minScale = minScaleFor(req.variables.length ? Math.min(fontPx, CARD.fontPx) : fontPx, frame);

  let mode: FormulaPlacement["mode"];
  let scale = 1;
  let spot = findFreeSpace(args.bounds, near, size, frame, gap);
  if (spot) mode = "placed";
  else {
    const fit = largestFit(args.bounds, near, size, frame, gap);
    if (fit && fit.scale >= minScale) {
      mode = "shrunk";
      scale = fit.scale;
      spot = fit.rect;
    } else {
      mode = "fresh";
      const right = Math.max(frame.x + frame.w, ...args.bounds.map((b) => b.x + b.w));
      const fresh: Rect = { x: right + 4 * gap, y: frame.y, w: frame.w, h: frame.h };
      // A formula too big for a whole empty frame is scaled to fit it: overflowing the projector is worse.
      scale = Math.min(1, (fresh.w - 2 * gap) / L.w, (fresh.h - 2 * gap) / L.h);
      const s = { w: L.w * scale, h: L.h * scale };
      spot = { x: fresh.x + (fresh.w - s.w) / 2, y: fresh.y + (fresh.h - s.h) / 2, ...s };
    }
  }

  const ox = spot.x, oy = spot.y;
  const formula = { ...place(L.formula, ox, oy, scale), svg: rendered.svg, ...(rendered.hand ? { tex: req.tex, fontPx } : {}) };
  const cards: MeaningCard[] = L.cards.map((c) => ({ symbol: c.v.symbol, meaning: c.v.meaning, sticker: resolveSticker(c.v, req.subject), rect: place(c.rect, ox, oy, scale), fontPx: Math.max(CARD.fontPx * scale, Math.min(frame.minFontPx, CARD.fontPx)) }));
  const arrows = L.cards.map((c, k) => ({
    symbol: c.v.symbol,
    from: { x: ox + c.x * scale, y: oy + (L.formula.h + 6) * scale },
    to: { x: cards[k].rect.x + cards[k].rect.w / 2, y: cards[k].rect.y - 4 * scale },
  }));
  const group = { x: ox, y: oy, w: L.w * scale, h: L.h * scale };
  return {
    mode,
    scale,
    group,
    formula,
    cards,
    arrows,
    linkArrow: mode === "fresh" ? { from: near, to: { x: group.x, y: group.y + group.h / 2 } } : null,
    focus: mode === "fresh" ? group : null,
  };
}

/** Two segments cross (shared endpoints excluded). Used by tests and by the layout self-check. */
export function segmentsCross(a: { from: Point; to: Point }, b: { from: Point; to: Point }): boolean {
  const o = (p: Point, q: Point, r: Point) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return o(a.from, a.to, b.from) * o(a.from, a.to, b.to) < 0 && o(b.from, b.to, a.from) * o(b.from, b.to, a.to) < 0;
}

/** Converts a placement to the chalk-formula shape: position + JSON payload relative to the group. */
export function toFormulaShape(p: FormulaPlacement): { x: number; y: number; w: number; h: number; payload: string } {
  const ox = p.group.x, oy = p.group.y;
  const rel = <R extends { x: number; y: number; w: number; h: number }>(r: R) => ({ ...r, x: r.x - ox, y: r.y - oy });
  const payload = {
    formula: rel(p.formula),
    cards: p.cards.map((c) => ({ symbol: c.symbol, meaning: c.meaning, sticker: c.sticker?.id ?? null, fontPx: c.fontPx, ...rel(c.rect) })),
    arrows: p.arrows.map((a) => ({ x1: a.from.x - ox, y1: a.from.y - oy, x2: a.to.x - ox, y2: a.to.y - oy })),
  };
  return { x: ox, y: oy, w: p.group.w, h: p.group.h, payload: JSON.stringify(payload) };
}
