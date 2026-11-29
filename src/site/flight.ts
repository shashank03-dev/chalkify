// Scroll choreography maths for the landing page, pure so it is tested apart from the DOM: the characters' flight
// from the hero into the board's dock and out to their jobs, and the chalkboard eraser's trip. Everything is a
// function of scroll progress, so scrolling back plays it backwards exactly.

export interface Box { x: number; y: number; w: number; h: number }
export interface Pose { x: number; y: number; scale: number; rotate: number; squash: number }

export const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** Progress of p through the window [a, b], 0..1 (a window of no length is a step at a). */
export const span = (p: number, a: number, b: number) => (b > a ? clamp01((p - a) / (b - a)) : p >= a ? 1 : 0);

/** Ease in and out (cubic). */
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Where an element laid out at `home` must move so it sits over `to`, `t` of the way from `from` (0..1): a translate
 * from its own layout box, a uniform scale to the target's width, an arc that lifts `lift` px at mid-flight, a small
 * turn while in the air, and a squash as it lands. At t = 0 it is exactly at `from`, at t = 1 exactly at `to`.
 */
export function pose(home: Box, from: Box, to: Box, t: number, lift = 80, turn = 8): Pose {
  const e = easeInOut(clamp01(t));
  const cx = lerp(from.x + from.w / 2, to.x + to.w / 2, e);
  const cy = lerp(from.y + from.h / 2, to.y + to.h / 2, e) - lift * Math.sin(Math.PI * e);
  const w = lerp(from.w, to.w, e);
  const scale = home.w > 0 ? w / home.w : 1;
  const land = span(e, 0.86, 1);
  return {
    x: cx - (home.x + home.w / 2),
    y: cy - (home.y + home.h / 2),
    scale,
    rotate: turn * Math.sin(Math.PI * e),
    squash: 1 - 0.1 * Math.sin(Math.PI * land),
  };
}

/** CSS transform for a pose. */
export const poseTransform = (p: Pose) =>
  `translate3d(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px, 0) rotate(${p.rotate.toFixed(2)}deg) scale(${p.scale.toFixed(4)}, ${(p.scale * p.squash).toFixed(4)})`;
