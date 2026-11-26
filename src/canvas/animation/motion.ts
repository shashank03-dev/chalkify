// Shared stop-motion contract for every drawing on the board (renderer, handwriting, doodles, highlights).
//
// - Everything that appears is drawn as ordered strokes: SVG elements with a stroke and no fill, in DOM order
//   = drawing order. Fills, textures and text fade in after the stroke that bounds them.
// - The reveal is stepped: it advances in whole frames of MOTION.frameMs (10 fps), never a smooth tween.
// - Line boil: each drawing is rendered MOTION.boilVariants times with seeds (variantSeed) and the variants are
//   swapped every frame. Render functions stay deterministic for a given (seed, variant). Producers (shapes,
//   handwriting, doodles) only emit the markup from boilMarkup(); the renderer owns the CSS/JS that plays it:
//   variant 0 is the one drawn on, and the swapping starts after the draw-on has finished.
// - The draw-on plays once, only for drawings that appeared just now (see drawIn.ts drawInMode); a reload or a
//   culled shape coming back never replays it. Only the boil loops.
// - Reduced motion: no draw-on and no boil; a short fade instead.

export const MOTION = {
  fps: 10,
  frameMs: 100,
  /** Seeded renders swapped for the line boil. */
  boilVariants: 3,
  /** Per-written-character pen time, and the cap for one drawing's whole draw-on. */
  charMs: 110,
  maxRevealMs: 1500,
} as const;

/** Rounds a duration up to whole stop-motion frames (minimum one frame). */
export function toFrames(ms: number): number {
  return Math.max(1, Math.ceil((Number.isFinite(ms) ? ms : 0) / MOTION.frameMs));
}

/** Seed for boil variant `i` of a drawing: deterministic, distinct per variant. */
export const variantSeed = (seed: string, i: number) => (i === 0 ? seed : `${seed}~${i}`);

/** Markup contract for the line boil: one group holding every variant; the renderer animates it. */
export const BOIL = { group: "data-boil", variant: "data-boil-variant" } as const;

/** Wraps per-variant SVG markup (variant 0 first) into the boil group. One variant = no boil. */
export function boilMarkup(variants: string[]): string {
  return `<g ${BOIL.group}="${variants.length}">${variants.map((v, i) => `<g ${BOIL.variant}="${i}">${v}</g>`).join("")}</g>`;
}

/**
 * Draw-on markers, for drawings whose strokes are not plain `stroke, fill="none"` paths:
 * - `[data-stroke]`: one stroke drawn as filled outline pieces (variable width ink); its children are the pieces in
 *   pen order and appear one per step.
 * - `[data-fill]`: a fill or texture painted under the stroke that follows it; fades in when that stroke completes.
 * - `[data-fade]`: anything else (text, cards, arrow heads); fades in when the stroke before it completes.
 */
export const DRAW = { stroke: "data-stroke", fill: "data-fill", fade: "data-fade" } as const;
