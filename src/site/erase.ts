// The closing chalkboard's doodle, as numbers: the jitter that makes a doodled line look like chalk, and how a mark
// fades. Pure, so the doodle is tested apart from the DOM.

/** A small seeded hash, 0 <= n < 1, from integers. */
export function hash01(a: number, b = 0): number {
  let x = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x632be5ab, 0xc2b2ae35);
  x ^= x >>> 15; x = Math.imul(x, 0x27d4eb2f); x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
}

/** Chalk jitter for a doodled segment: a few thin strands offset off the line, the same every frame for one segment. */
export function strands(x1: number, y1: number, x2: number, y2: number, n = 3): { dx: number; dy: number; a: number }[] {
  const seed = Math.round(x1 * 7 + y1 * 13 + x2 * 17 + y2 * 19);
  return Array.from({ length: n }, (_, i) => ({ dx: (hash01(seed, i) - 0.5) * 2.4, dy: (hash01(seed, i + 9) - 0.5) * 2.4, a: 0.35 + hash01(seed, i + 19) * 0.4 }));
}

/** How visible a doodle mark `age` ms old still is: whole for a while, then it fades out by `life`. */
export const markAlpha = (age: number, life = 2600) => (age < 0 ? 1 : age >= life ? 0 : age < life * 0.45 ? 1 : 1 - (age - life * 0.45) / (life * 0.55));
