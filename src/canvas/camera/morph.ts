// One focused viewport that morphs, never jumps (spec 4.8).
// Centre and log-zoom are driven by one shared eased parameter, so position and zoom move together
// along a single path: no hard cut, no constant-speed pan, and zoom is monotonic (no zoom-out-then-in).
import type { Rect, Viewport } from "@contracts/types";

export interface Screen { width: number; height: number }

export const MORPH_MIN_MS = 400;
export const MORPH_MAX_MS = 700;
export const CROSSFADE_MS = 150;
export const DIM_OPACITY = 0.6;

export type MorphPlan =
  | { kind: "morph"; durationMs: number; from: Viewport; to: Viewport; sample: (ms: number) => Viewport }
  | { kind: "crossfade"; durationMs: number; from: Viewport; to: Viewport; opacityAt: (ms: number) => number };

/** Ease-in-out cubic: zero speed at both ends. */
export function easeInOutCubic(t: number): number {
  const c = Math.min(Math.max(t, 0), 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

const centre = (v: Viewport, s: Screen) => ({ cx: v.x + s.width / (2 * v.zoom), cy: v.y + s.height / (2 * v.zoom) });

/** Viewport that frames `rect` with padding (screen px), zoom clamped to [minZoom, maxZoom]. */
export function frameRect(rect: Rect, screen: Screen, opts: { padding?: number; minZoom?: number; maxZoom?: number; target_shape_id?: string | null } = {}): Viewport {
  const pad = opts.padding ?? 48;
  const zx = (screen.width - 2 * pad) / Math.max(rect.w, 1);
  const zy = (screen.height - 2 * pad) / Math.max(rect.h, 1);
  const zoom = Math.min(Math.max(Math.min(zx, zy), opts.minZoom ?? 0.1), opts.maxZoom ?? 2);
  return {
    x: rect.x + rect.w / 2 - screen.width / (2 * zoom),
    y: rect.y + rect.h / 2 - screen.height / (2 * zoom),
    zoom,
    target_shape_id: opts.target_shape_id ?? null,
  };
}

/** Duration scales with travel (in screen widths) inside 400–700 ms. */
export function morphDuration(from: Viewport, to: Viewport, screen: Screen): number {
  const a = centre(from, screen), b = centre(to, screen);
  const travel = Math.hypot(b.cx - a.cx, b.cy - a.cy) * Math.min(from.zoom, to.zoom) / Math.max(screen.width, 1);
  const zoomChange = Math.abs(Math.log2(to.zoom / from.zoom));
  const t = Math.min(1, travel / 2 + zoomChange / 3);
  return Math.round(MORPH_MIN_MS + (MORPH_MAX_MS - MORPH_MIN_MS) * t);
}

export function planMorph(from: Viewport, to: Viewport, screen: Screen, opts: { reducedMotion?: boolean } = {}): MorphPlan {
  if (opts.reducedMotion) {
    return {
      kind: "crossfade",
      durationMs: CROSSFADE_MS,
      from,
      to,
      // Fade out the old view, swap at the midpoint, fade the new one in.
      opacityAt: (ms) => {
        const t = Math.min(Math.max(ms / CROSSFADE_MS, 0), 1);
        return t < 0.5 ? 1 - t * 2 : (t - 0.5) * 2;
      },
    };
  }
  const durationMs = morphDuration(from, to, screen);
  const a = centre(from, screen), b = centre(to, screen);
  const lz0 = Math.log(from.zoom), lz1 = Math.log(to.zoom);
  const sample = (ms: number): Viewport => {
    if (ms <= 0) return { ...from };
    if (ms >= durationMs) return { ...to };
    const e = easeInOutCubic(ms / durationMs);
    const zoom = Math.exp(lz0 + (lz1 - lz0) * e);
    const cx = a.cx + (b.cx - a.cx) * e;
    const cy = a.cy + (b.cy - a.cy) * e;
    return { x: cx - screen.width / (2 * zoom), y: cy - screen.height / (2 * zoom), zoom, target_shape_id: to.target_shape_id };
  };
  return { kind: "morph", durationMs, from, to, sample };
}

export interface FrameScheduler {
  now: () => number;
  request: (cb: () => void) => number;
  cancel: (id: number) => void;
}

const browserScheduler = (): FrameScheduler => ({
  now: () => performance.now(),
  request: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
});

/** Drives a plan. `apply` sets the camera; `setOpacity` handles the reduced-motion fade. Returns a cancel fn. */
export function runMorph(plan: MorphPlan, apply: (v: Viewport) => void, opts: { setOpacity?: (o: number) => void; scheduler?: FrameScheduler; onDone?: () => void } = {}): () => void {
  const s = opts.scheduler ?? browserScheduler();
  const start = s.now();
  let id = 0;
  let swapped = false;
  let cancelled = false;
  const tick = () => {
    if (cancelled) return;
    const ms = s.now() - start;
    if (plan.kind === "morph") apply(plan.sample(ms));
    else {
      if (!swapped && ms >= plan.durationMs / 2) {
        apply(plan.to);
        swapped = true;
      }
      opts.setOpacity?.(plan.opacityAt(ms));
    }
    if (ms < plan.durationMs) id = s.request(tick);
    else {
      if (plan.kind === "crossfade" && !swapped) apply(plan.to);
      opts.setOpacity?.(1);
      opts.onDone?.();
    }
  };
  tick();
  return () => {
    cancelled = true;
    s.cancel(id);
  };
}

/** Earlier elements dim slightly while out of focus. */
export function dimOpacities(shapeIds: string[], focusId: string | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of shapeIds) out[id] = focusId === null || id === focusId ? 1 : DIM_OPACITY;
  return out;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
