// Free-space search (spec 4.7): maximal empty rectangles inside the safe frame, nearest fit to a point.
import type { Rect } from "@contracts/types";

export interface Point { x: number; y: number }
export interface Size { w: number; h: number }

export const DEFAULT_GAP = 16;

function overlapsX(r: Rect, l: number, rt: number) {
  return r.x < rt && r.x + r.w > l;
}

/**
 * Enumerates the maximal empty rectangles of `frame` around `obstacles`.
 * Sweep: every MER has its left edge on the frame or an obstacle's right edge, and its right edge on the
 * frame or an obstacle's left edge. For each such x-interval the free y-gaps are empty rectangles; the
 * maximal ones are kept. O(n^3) worst case, fine for board sizes (hundreds of boxes).
 */
export function maximalEmptyRects(frame: Rect, obstacles: Rect[]): Rect[] {
  const fx2 = frame.x + frame.w;
  const fy2 = frame.y + frame.h;
  const obs = obstacles
    .map((o) => {
      const x = Math.max(o.x, frame.x), y = Math.max(o.y, frame.y);
      return { x, y, w: Math.min(o.x + o.w, fx2) - x, h: Math.min(o.y + o.h, fy2) - y };
    })
    .filter((o) => o.w > 0 && o.h > 0);
  const lefts = [...new Set([frame.x, ...obs.map((o) => o.x + o.w)])].sort((a, b) => a - b);
  const rights = [...new Set([fx2, ...obs.map((o) => o.x)])].sort((a, b) => a - b);
  const found: Rect[] = [];
  for (const l of lefts) {
    for (const rt of rights) {
      if (rt <= l) continue;
      const blocking = obs.filter((o) => overlapsX(o, l, rt)).sort((a, b) => a.y - b.y);
      let cursor = frame.y;
      const gaps: [number, number][] = [];
      for (const b of blocking) {
        if (b.y > cursor) gaps.push([cursor, b.y]);
        cursor = Math.max(cursor, b.y + b.h);
      }
      if (fy2 > cursor) gaps.push([cursor, fy2]);
      for (const [y1, y2] of gaps) found.push({ x: l, y: y1, w: rt - l, h: y2 - y1 });
    }
  }
  // Keep only rectangles not contained in another one.
  const contains = (a: Rect, b: Rect) => a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h;
  const unique = found.filter((r, i) => found.findIndex((q) => q.x === r.x && q.y === r.y && q.w === r.w && q.h === r.h) === i);
  return unique.filter((r) => !unique.some((q) => q !== r && contains(q, r)));
}

const inflate = (r: Rect, g: number): Rect => ({ x: r.x - g, y: r.y - g, w: r.w + 2 * g, h: r.h + 2 * g });

/**
 * Nearest free spot of `size` to `near` inside `safeFrame`, keeping `gap` from every box in `bounds`.
 * Returns null when nothing fits.
 */
export function findFreeSpace(bounds: Rect[], near: Point, size: Size, safeFrame: Rect, gap = DEFAULT_GAP): Rect | null {
  if (!(size.w > 0 && size.h > 0) || !(safeFrame.w > 0 && safeFrame.h > 0)) return null;
  const mers = maximalEmptyRects(safeFrame, bounds.map((b) => inflate(b, gap)));
  let best: Rect | null = null;
  let bestD = Infinity;
  for (const m of mers) {
    if (m.w + 1e-9 < size.w || m.h + 1e-9 < size.h) continue;
    // Centre the box on `near`, then clamp into the MER.
    const x = Math.min(Math.max(near.x - size.w / 2, m.x), m.x + m.w - size.w);
    const y = Math.min(Math.max(near.y - size.h / 2, m.y), m.y + m.h - size.h);
    const d = Math.hypot(x + size.w / 2 - near.x, y + size.h / 2 - near.y);
    if (d < bestD) {
      bestD = d;
      best = { x, y, w: size.w, h: size.h };
    }
  }
  return best;
}

/** Largest uniform scale (<= 1) at which `size` fits somewhere free in the frame, with its spot. */
export function largestFit(bounds: Rect[], near: Point, size: Size, safeFrame: Rect, gap = DEFAULT_GAP): { scale: number; rect: Rect } | null {
  const mers = maximalEmptyRects(safeFrame, bounds.map((b) => inflate(b, gap)));
  let scale = 0;
  for (const m of mers) scale = Math.max(scale, Math.min(1, m.w / size.w, m.h / size.h));
  if (scale <= 0) return null;
  const s = { w: size.w * scale, h: size.h * scale };
  const rect = findFreeSpace(bounds, near, s, safeFrame, gap);
  return rect ? { scale, rect } : null;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
