// A damped spring, stepped by hand, for motion that should overshoot a little and settle (the answers in Questions
// open with it, the way andreas.vision's do: stiffness 190, damping 18, mass 1). Pure and deterministic.

export interface Spring { stiffness: number; damping: number; mass: number }
export interface SpringState { x: number; v: number }

/** The answers' spring: underdamped (ratio about 0.65), so a short bounce past the open height. */
export const BOUNCE: Spring = { stiffness: 190, damping: 18, mass: 1 };
/** The nav lamp: quick and nearly critical, a trailing glide with no wobble. */
export const GLIDE: Spring = { stiffness: 420, damping: 38, mass: 1 };

const MAX_STEP = 1 / 240;

/**
 * Advance `s` toward `target` by `dt` seconds (semi-implicit Euler in small sub-steps, so a long frame stays stable).
 * A negative or non-finite dt changes nothing.
 */
export function stepSpring(s: SpringState, target: number, dt: number, k: Spring): SpringState {
  if (!(dt > 0) || !Number.isFinite(dt)) return s;
  let { x, v } = s;
  let left = Math.min(dt, 0.25);
  while (left > 0) {
    const h = Math.min(MAX_STEP, left);
    const a = (-k.stiffness * (x - target) - k.damping * v) / k.mass;
    v += a * h;
    x += v * h;
    left -= h;
  }
  return { x, v };
}

/** At rest: within `eps` of the target and barely moving. */
export const settled = (s: SpringState, target: number, eps = 0.5) => Math.abs(s.x - target) < eps && Math.abs(s.v) < eps * 4;
