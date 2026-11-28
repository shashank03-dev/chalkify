// Every animation on the board as a pure function of time (playback skill rule 1), so Playback and the MP4 export
// show exactly what the room saw. Same inputs, same frame: no Date.now, no Math.random. Each one is built from the
// plan or constants the live board plays (draw-in: planReveal; moves: MOVES; flow: flowOrder; morphs: their frame
// count; boil: MOTION), so the live board's Web Animations, SMIL and CSS follow the same frames.
import { MOTION } from "./motion";
import { FLOW, flowOrder, MOVES, WIGGLE, type FlowEdge, type Move } from "./meaning";
import type { Slot } from "./drawIn";

const frameOf = (ms: number) => Math.floor(ms / MOTION.frameMs);

/**
 * Draw-in: how much of each unit of a drawing's plan shows `ms` after it appeared, 0..1 (a stroke in whole steps; a
 * fill or fade all at once when its frame comes). Before it appeared nothing shows; after the plan, everything.
 */
export function revealAt(slots: Slot[], ms: number): number[] {
  if (ms < 0) return slots.map(() => 0);
  const f = frameOf(ms) + 1; // steps(n, jump-start): the first step shows on the first frame
  return slots.map((s) => Math.max(0, Math.min(1, (f - s.start) / s.frames)));
}

/** The draw-in has finished: the boil may start (drawIn.ts sets [data-drawing] until then). */
export const revealDone = (frames: number, ms: number) => ms >= frames * MOTION.frameMs;

/**
 * Line boil: which variant shows at board time `t` (one per 100 ms frame, in turn). Playback and the export run every
 * drawing on this one clock; while a drawing draws on, variant 0 holds.
 */
export function boilAt(t: number, variants: number = MOTION.boilVariants, drawing = false): number {
  return drawing || variants < 2 ? 0 : ((frameOf(t) % variants) + variants) % variants;
}

/** Linear between keyframes given as numbers (a transform's amount at each keyframe). */
function between(keys: number[], p: number): number {
  const x = p * (keys.length - 1), i = Math.min(keys.length - 2, Math.floor(x));
  return keys[i]! + (keys[i + 1]! - keys[i]!) * (x - i);
}

/** Each move's keyframes as numbers (MOVES, in the same order), with the transform they make. */
const AMOUNTS: Record<Move, { keys: number[]; css: (v: number) => string }> = {
  pulse: { keys: [1, 1.12, 1], css: (v) => `scale(${+v.toFixed(5)})` },
  shake: { keys: [0, -7, 7, -7, 7, 0], css: (v) => `translateX(${+v.toFixed(5)}px)` },
  spin: { keys: [0, 360], css: (v) => `rotate(${+v.toFixed(5)}deg)` },
  grow: { keys: [0.7, 1], css: (v) => `scale(${+v.toFixed(5)})` },
};

/**
 * A move on the drawing `ms` after it began, as a CSS transform: held in whole frames (steps(frames, jump-end)), for
 * its iterations; null before and after (the drawing as it rests).
 */
export function moveAt(m: Move, ms: number): string | null {
  const { frames, iterations } = MOVES[m];
  if (ms < 0 || ms >= frames * iterations * MOTION.frameMs) return null;
  const f = frameOf(ms) % frames;
  return AMOUNTS[m].css(between(AMOUNTS[m].keys, f / frames));
}

/** A part named again wiggles (WIGGLE): its rotation `ms` after it began, null before and after. */
export function wiggleAt(ms: number): string | null {
  if (ms < 0 || ms >= WIGGLE.frames * MOTION.frameMs) return null;
  const keys = WIGGLE.keyframes.map((k) => Number(/-?[\d.]+/.exec(k.transform)![0]));
  return `rotate(${+between(keys, frameOf(ms) / WIGGLE.frames).toFixed(5)}deg)`;
}

/**
 * The flow dot `ms` after a flow began (flowSvg's frames): on which arrow, and where along it, hopping in whole frames;
 * null before it starts and once every pass has run.
 */
export function flowDotAt(edges: FlowEdge[], ms: number, passes: number = FLOW.passes): { x: number; y: number } | null {
  const order = flowOrder(edges).filter((e) => e.points.length >= 2);
  const f = frameOf(ms), per = FLOW.framesPerEdge;
  if (ms < 0 || !order.length || f >= order.length * per * passes) return null;
  const e = order[Math.floor(f / per) % order.length]!, k = (f % per) / per;
  // Along the arrow's polyline by length, like animateMotion's keyPoints.
  const seg = e.points.slice(1).map((p, i) => Math.hypot(p.x - e.points[i]!.x, p.y - e.points[i]!.y));
  let at = k * seg.reduce((a, b) => a + b, 0), i = 0;
  while (i < seg.length - 1 && at > seg[i]!) at -= seg[i++]!;
  const a = e.points[i]!, b = e.points[i + 1]!, u = seg[i] ? at / seg[i]! : 0;
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

/** A morph (opening, closing) `ms` after it began: the frame showing, or "end" once its `frames` have played. */
export function morphAt(frames: number, ms: number): number | "end" {
  if (ms < 0) return 0;
  const f = frameOf(ms);
  return f >= frames ? "end" : f;
}

export interface CameraSample { t: number; x: number; y: number; z: number }

/**
 * The camera at board time `t`, from the samples recorded while it moved (30 Hz): between two samples it is where it
 * was going, in a straight line; before the first and after the last it holds. Null with no sample.
 */
export function cameraAt(samples: CameraSample[], t: number): { x: number; y: number; z: number } | null {
  if (!samples.length) return null;
  let lo = 0, hi = samples.length - 1;
  if (t <= samples[0]!.t) return pick(samples[0]!);
  if (t >= samples[hi]!.t) return pick(samples[hi]!);
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]!.t <= t) lo = mid;
    else hi = mid;
  }
  const a = samples[lo]!, b = samples[hi]!, u = (t - a.t) / (b.t - a.t);
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u };
}
const pick = (s: CameraSample) => ({ x: s.x, y: s.y, z: s.z });
