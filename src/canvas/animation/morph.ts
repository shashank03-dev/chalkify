// Text morph (demo opening, spec "Text morph"): handwriting is single-stroke polylines, so one text becomes another by
// moving its strokes. Each stroke is resampled to MORPH.points points; strokes pair up in writing order; a stroke
// with no partner shrinks into (or grows out of) the nearest point of the other text. The pen moves in whole frames,
// fast at first and settling slowly (the snap-and-hold pacing of launch videos). Pure and deterministic: the same
// two texts always give the same frames, so the morph can be tested and replayed exactly.
import type { HandStroke } from "../handwriting/handwriting";

/**
 * Points per resampled stroke, frames of a morph, frames of the scribble-out used instead when the texts are too
 * different (stroke counts more than maxCountRatio apart), and the cross-fade under reduced motion.
 */
export const MORPH = { points: 24, frames: 8, scribbleFrames: 3, maxCountRatio: 2.5, fadeMs: 150 } as const;

type P = [number, number];

const lengthOf = (pts: number[]) => {
  let len = 0;
  for (let i = 2; i < pts.length; i += 2) len += Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!);
  return len;
};
const stroke = (ps: P[]): HandStroke => {
  const pts = ps.flat();
  return { pts, len: lengthOf(pts) };
};

/** The stroke as `n` points evenly spaced along it (a dot, or a stroke of one point, is `n` copies of it). */
export function resample(s: HandStroke, n: number = MORPH.points): P[] {
  const src: P[] = [];
  for (let i = 0; i + 1 < s.pts.length; i += 2) src.push([s.pts[i]!, s.pts[i + 1]!]);
  const total = lengthOf(s.pts);
  if (src.length < 2 || total === 0) return Array.from({ length: n }, () => [...(src[0] ?? [0, 0])] as P);
  const out: P[] = [];
  let seg = 0, before = 0;
  for (let k = 0; k < n; k++) {
    const at = (k / (n - 1)) * total;
    while (seg < src.length - 2 && before + Math.hypot(src[seg + 1]![0] - src[seg]![0], src[seg + 1]![1] - src[seg]![1]) < at) {
      before += Math.hypot(src[seg + 1]![0] - src[seg]![0], src[seg + 1]![1] - src[seg]![1]);
      seg++;
    }
    const a = src[seg]!, b = src[seg + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t = l ? Math.min(1, Math.max(0, (at - before) / l)) : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

const centre = (ps: P[]): P => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
const nearest = (to: P, cloud: P[]): P => cloud.reduce((best, p) => (Math.hypot(p[0] - to[0], p[1] - to[1]) < Math.hypot(best[0] - to[0], best[1] - to[1]) ? p : best));

/**
 * Strokes paired in writing order, each side resampled. A stroke left over on either side is paired with a dot at
 * the nearest point of the other text, so it shrinks away into it or grows out of it.
 */
export function pairStrokes(from: HandStroke[], to: HandStroke[]): [P[], P[]][] {
  const a = from.map((s) => resample(s)), b = to.map((s) => resample(s));
  const cloudA = a.flat(), cloudB = b.flat();
  const dot = (p: P): P[] => Array.from({ length: MORPH.points }, () => [...p] as P);
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i): [P[], P[]] => [
    a[i] ?? dot(nearest(centre(b[i]!), cloudA)),
    b[i] ?? dot(nearest(centre(a[i]!), cloudB)),
  ]);
}

/** Too different to move one into the other (one side empty, or stroke counts far apart): scribble out and rewrite. */
export const tooDifferent = (from: HandStroke[], to: HandStroke[]) =>
  !from.length || !to.length || Math.max(from.length, to.length) / Math.min(from.length, to.length) > MORPH.maxCountRatio;

/** Fast start, long settle: how far along the move each whole frame is. */
export const morphEase = (t: number) => 1 - (1 - t) ** 3;

/** The in-between frames of a morph (1 to `frames`; the last is where the strokes end up). */
export function morphFrames(from: HandStroke[], to: HandStroke[], frames: number = MORPH.frames): HandStroke[][] {
  const pairs = pairStrokes(from, to);
  return Array.from({ length: frames }, (_, f) => {
    const t = morphEase((f + 1) / frames);
    // The last frame is exactly the new text (no rounding left over to jump when the real text replaces it).
    return pairs.map(([a, b]) => stroke(t === 1 ? b : a.map((p, i) => [p[0] + (b[i]![0] - p[0]) * t, p[1] + (b[i]![1] - p[1]) * t])));
  });
}

/**
 * The scribble-out over a text: a zigzag across its box, growing over MORPH.scribbleFrames frames (a pen crossing it
 * out quickly). Its zig count depends only on the box, so it is deterministic. Null for an empty text.
 */
export function scribbleFrames(strokes: HandStroke[]): HandStroke[][] | null {
  const xs = strokes.flatMap((s) => s.pts.filter((_, i) => i % 2 === 0)), ys = strokes.flatMap((s) => s.pts.filter((_, i) => i % 2 === 1));
  if (!xs.length) return null;
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const zigs = Math.max(3, Math.round((x1 - x0) / Math.max(12, (y1 - y0) * 0.6)));
  const zig: P[] = Array.from({ length: zigs + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / zigs, i % 2 ? y0 + (y1 - y0) * 0.2 : y1 - (y1 - y0) * 0.2]);
  return Array.from({ length: MORPH.scribbleFrames }, (_, f) => [stroke(zig.slice(0, Math.max(2, Math.ceil(((f + 1) / MORPH.scribbleFrames) * zig.length))))]);
}

/** A colour part way from `a` to `b` (#RRGGBB both), for ink that changes colour during a morph. */
export function mixHex(a: string, b: string, t: number): string {
  const ch = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}
