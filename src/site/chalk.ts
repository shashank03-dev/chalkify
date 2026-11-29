// The pure parts of the site's chalk: splitting a heading into words (punctuation is a word of its own, so it comes in
// on its own beat) and the dust that falls off chalk letters. The WebGL drawing lives in src/components/site/chalkGl.ts;
// everything here is plain maths, tested apart from it.

export interface Token { text: string; space: boolean }

/** "Just talk," -> Just, talk, ",". `space` says a space came before the token (so it can be put back). */
export function wordTokens(text: string): Token[] {
  const out: Token[] = [];
  let space = false;
  for (const m of String(text ?? "").matchAll(/\s+|[\p{L}\p{N}][\p{L}\p{N}'’-]*|\S/gu)) {
    if (/^\s+$/u.test(m[0])) { space = out.length > 0; continue; }
    out.push({ text: m[0], space });
    space = false;
  }
  return out;
}

export const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

export interface Grain {
  x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; alpha: number; seed: number; rgb: [number, number, number];
  /** Tumble angle (radians) and spin (radians per second); a grain at rest on the floor stops turning. */
  rot?: number; spin?: number;
}
export type GrainKind = "write" | "idle" | "rub";

/** A new mote of dust at (x, y) css px. Writing throws it a little forward; rubbing scatters it; idle just lets go. */
export function spawnGrain(rnd: () => number, x: number, y: number, kind: GrainKind, rgb: [number, number, number]): Grain {
  // Sizes follow dust's long tail: mostly crumbs under a pixel or two, now and then a clump.
  const r = rnd(), size = 0.55 + 4.6 * r ** 6;
  const spread = kind === "rub" ? 46 : kind === "write" ? 26 : 6;
  return {
    x: x + (rnd() - 0.5) * 3,
    y: y + (rnd() - 0.5) * 3,
    vx: (rnd() - 0.5) * spread + (kind === "write" ? 10 : 0),
    vy: kind === "idle" ? rnd() * 6 : -rnd() * spread * 0.55,
    age: 0,
    life: (kind === "idle" ? 2.4 : 1.6) + rnd() * 1.6,
    size,
    alpha: size > 2.5 ? 0.4 + rnd() * 0.25 : 0.55 + rnd() * 0.4,
    seed: rnd() * 100,
    rgb,
    rot: rnd() * Math.PI * 2,
    spin: (rnd() - 0.5) * 14,
  };
}

const GRAVITY = 38;

/**
 * One step of `dt` seconds: falls slowly with air drag, sways, and fades out over its life. A floor (css px), when
 * given, stops it there (dust settling on the tray). Returns null once it's gone. Pure: the grain passed in is kept.
 */
export function stepGrain(g: Grain, dt: number, floor = Infinity): Grain | null {
  if (!(dt > 0) || !Number.isFinite(dt)) return g;
  const h = Math.min(dt, 0.05);
  const age = g.age + h;
  if (age >= g.life) return null;
  const drag = Math.exp(-2.6 * h);
  let vx = g.vx * drag + Math.sin(age * 3.1 + g.seed) * 9 * h;
  let vy = (g.vy + GRAVITY * h * (0.4 + g.size / 4)) * drag;
  let x = g.x + vx * h, y = g.y + vy * h, spin = (g.spin ?? 0) * Math.exp(-0.6 * h);
  if (y >= floor) { y = floor; vx = 0; vy = 0; x = g.x; spin = 0; }
  return { ...g, x, y, vx, vy, age, rot: (g.rot ?? 0) + spin * h, spin };
}

/** How see-through a grain is now: in quickly, out slowly. */
export function grainAlpha(g: Grain): number {
  const k = clamp01(g.age / g.life);
  return g.alpha * Math.min(1, k * 12) * (1 - k) ** 1.3;
}
