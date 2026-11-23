// Stop-motion playback (spec 4.12): discrete hand-drawn frames at 6–12 fps, 8–24 frames per step,
// each frame a partial redraw with slight line jitter. Frames are cached per diagram step.
export const FPS_MIN = 6, FPS_MAX = 12, FRAMES_MIN = 8, FRAMES_MAX = 24, DEFAULT_FPS = 8;

export const clampFps = (fps: number) => Math.min(FPS_MAX, Math.max(FPS_MIN, Number.isFinite(fps) ? Math.round(fps) : DEFAULT_FPS));
export const clampFrames = (n: number | undefined) => Math.min(FRAMES_MAX, Math.max(FRAMES_MIN, Math.round(n ?? 12)));

export interface Frame { index: number; reveal: number; jitter: { dx: number; dy: number; rot: number } }

function prng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 13), 1597334677)) >>> 0) / 4294967296;
}

const cache = new Map<string, Frame[]>();

/**
 * Frames for one step: `reveal` goes 0..1 in discrete jumps (the step's new parts are drawn in),
 * each frame with a small deterministic jitter (max 1.5 px, 0.6°). The last frame has no jitter.
 */
export function framesForStep(key: string, frames?: number): Frame[] {
  const n = clampFrames(frames);
  const k = `${key}:${n}`;
  const hit = cache.get(k);
  if (hit) return hit;
  const r = prng(k);
  const out: Frame[] = Array.from({ length: n }, (_, i) => {
    const last = i === n - 1;
    return { index: i, reveal: (i + 1) / n, jitter: last ? { dx: 0, dy: 0, rot: 0 } : { dx: (r() - 0.5) * 3, dy: (r() - 0.5) * 3, rot: (r() - 0.5) * 1.2 } };
  });
  cache.set(k, out);
  return out;
}

/** Frame index at elapsed ms. Holds the last frame: playback of a step never loops or runs ahead. */
export function frameAt(elapsedMs: number, fps: number, frameCount: number): number {
  if (elapsedMs <= 0 || frameCount <= 0) return 0;
  return Math.min(frameCount - 1, Math.floor((elapsedMs / 1000) * clampFps(fps)));
}

export function stopMotionCacheSize(): number {
  return cache.size;
}
