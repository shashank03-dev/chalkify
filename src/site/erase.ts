// The closing chalkboard, as numbers: the eraser's sweeps over the slide, the chalk dust it knocks off (a pure
// function of how far the rub has got, so scrolling back un-knocks it), and the jitter that makes a doodled line look
// like chalk. Pure, so the scroll story and the doodle are tested apart from the DOM.

/**
 * The rub, in the slide's 640 x 360 box: sweeps left and right, top to bottom, each sagging a little like a hand,
 * stepping down off the slide's edge between sweeps (a zig-zag would leave unrubbed corners at the turns).
 */
export function rubPath(w = 640, h = 360, rows = 5): string {
  const pad = 40, step = (h + pad) / rows;
  let y = -pad / 2 + step / 2;
  let d = `M${-pad} ${y.toFixed(1)}`;
  for (let i = 0; i < rows; i++) {
    const x = i % 2 === 0 ? w + pad : -pad;
    d += ` Q${w / 2} ${(y + step * 0.2).toFixed(1)} ${x} ${y.toFixed(1)}`;
    if (i < rows - 1) { y += step; d += ` L${x} ${y.toFixed(1)}`; }
  }
  return d;
}

/** A small seeded hash, 0 <= n < 1, from integers. */
export function hash01(a: number, b = 0): number {
  let x = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x632be5ab, 0xc2b2ae35);
  x ^= x >>> 15; x = Math.imul(x, 0x27d4eb2f); x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
}

export interface Puff { k: number; at: number; dx: number; dy: number; r: number; alpha: number }

/**
 * The dust at rub progress `e` (0..1): `n` puffs, each knocked off when the rub passes its own moment `at`, then
 * drifting down and out as the rub goes on; gone again 0.18 later. Before its moment a puff isn't there at all.
 */
export function puffs(e: number, n = 26): Puff[] {
  const v = Number.isFinite(e) ? Math.min(1, Math.max(0, e)) : 0;
  const out: Puff[] = [];
  for (let k = 0; k < n; k++) {
    const at = (k + 0.5) / n, age = (v - at) / 0.18;
    if (age < 0 || age > 1) continue;
    const a = hash01(k, 1), b = hash01(k, 2);
    out.push({ k, at, dx: (a - 0.5) * 90 * age, dy: 24 + 70 * age * age + b * 20, r: 2 + hash01(k, 3) * 5, alpha: 0.7 * (1 - age) });
  }
  return out;
}

/** Chalk jitter for a doodled segment: a few thin strands offset off the line, the same every frame for one segment. */
export function strands(x1: number, y1: number, x2: number, y2: number, n = 3): { dx: number; dy: number; a: number }[] {
  const seed = Math.round(x1 * 7 + y1 * 13 + x2 * 17 + y2 * 19);
  return Array.from({ length: n }, (_, i) => ({ dx: (hash01(seed, i) - 0.5) * 2.4, dy: (hash01(seed, i + 9) - 0.5) * 2.4, a: 0.35 + hash01(seed, i + 19) * 0.4 }));
}

/** How visible a doodle mark `age` ms old still is: whole for a while, then it fades out by `life`. */
export const markAlpha = (age: number, life = 2600) => (age < 0 ? 1 : age >= life ? 0 : age < life * 0.45 ? 1 : 1 - (age - life * 0.45) / (life * 0.55));
