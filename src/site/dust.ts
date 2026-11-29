// Chalk dust for the hero (drifting) and the chalkboard footer (falling), in three depths: far motes are small, dim
// and slow and barely move with the page; near ones are bigger, softer, faster and move most (parallax). Positions are
// in 0..1 of the field and wrap at the edges. Seeded, so the same seed always makes the same dust (tests, no flicker).

export type DustMode = "drift" | "fall";
export interface Mote { x: number; y: number; z: number; r: number; phase: number; speed: number; tint: number }

/** A small fast seeded random (mulberry32): 0 <= n < 1. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Three depth bands, far to near: how many of the motes, their size in px and how fast they go (field per second). */
export const DEPTHS = [
  { share: 0.55, z: 0.15, r: [0.6, 1.2], speed: [0.004, 0.008] },
  { share: 0.32, z: 0.5, r: [1.1, 2], speed: [0.008, 0.016] },
  { share: 0.13, z: 0.9, r: [2.4, 4.2], speed: [0.016, 0.03] },
] as const;

/** `count` motes spread over the field, far ones first (so near ones draw on top). */
export function makeDust(count: number, seed = 7): Mote[] {
  const rnd = seeded(seed), out: Mote[] = [];
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  DEPTHS.forEach((d, j) => {
    // Each band takes its rounded share; the nearest takes what's left, so there are exactly `count`.
    const k = j === DEPTHS.length - 1 ? n - out.length : Math.round(n * d.share);
    for (let i = 0; i < k && out.length < n; i++) {
      out.push({
        x: rnd(), y: rnd(), z: d.z + (rnd() - 0.5) * 0.1,
        r: d.r[0] + (d.r[1] - d.r[0]) * rnd(),
        phase: rnd() * Math.PI * 2,
        speed: d.speed[0] + (d.speed[1] - d.speed[0]) * rnd(),
        tint: rnd(),
      });
    }
  });
  return out;
}

const wrap = (v: number) => v - Math.floor(v);

/**
 * Where a mote is at time `t` seconds (pure: no state carried between frames). Drift wanders on slow sine paths and
 * rises a little, like dust in a sunbeam; fall comes down with a sway. `scroll` (px of page scrolled) shifts each mote
 * by its depth against a field `h` px tall: the parallax. Returns 0..1 coordinates.
 */
export function moteAt(m: Mote, t: number, mode: DustMode, scroll = 0, h = 1): { x: number; y: number } {
  const time = Number.isFinite(t) ? t : 0;
  const par = h > 0 && Number.isFinite(scroll) ? (scroll * (0.08 + 0.5 * m.z)) / h : 0;
  if (mode === "fall") {
    const y = m.y + time * m.speed * 2.2;
    const x = m.x + Math.sin(time * 0.6 + m.phase) * 0.012 * (0.4 + m.z) + time * m.speed * 0.15;
    return { x: wrap(x), y: wrap(y - par) };
  }
  const x = m.x + Math.sin(time * m.speed * 9 + m.phase) * 0.03 + time * m.speed * 0.35;
  const y = m.y + Math.cos(time * m.speed * 7 + m.phase * 1.3) * 0.025 - time * m.speed * 0.25;
  return { x: wrap(x), y: wrap(y - par) };
}

/** How far a mote at (x, y) px is pushed by a pointer at (px, py) px: away from it, up to `reach` px, within `radius`. */
export function pushFrom(x: number, y: number, px: number, py: number, radius = 120, reach = 18): { dx: number; dy: number } {
  const dx = x - px, dy = y - py, d = Math.hypot(dx, dy);
  if (!(d > 0) || d >= radius) return { dx: 0, dy: 0 };
  const k = (1 - d / radius) ** 2 * reach;
  return { dx: (dx / d) * k, dy: (dy / d) * k };
}
