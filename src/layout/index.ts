// Seam barrel used by the pipeline (contracts/README.md "Ownership seams").
import type { Rect, SafeFrame } from "@contracts/types";
import { DEFAULT_PROJECTOR, safeFrameFor } from "@/canvas/safeFrame";
import { findFreeSpace as findInFrame, largestFit } from "./freeSpace";

export { placeFormula, toFormulaShape } from "./formula";
export { BoardIndex } from "./rtree";
export { maximalEmptyRects, largestFit, rectsOverlap } from "./freeSpace";

const DEFAULT_FRAME: SafeFrame = safeFrameFor(DEFAULT_PROJECTOR, { x: 0, y: 0, zoom: 1 });

/**
 * Free space near `near` inside the safe frame. If nothing fits at full size, the largest scaled fit
 * is used; if the frame is full, the rect goes in fresh space to the right of the frame
 * (the caller morphs the viewport there, spec 4.7).
 */
export function findFreeSpace(bounds: Rect[], near: { x: number; y: number } | null, size: { w: number; h: number }, safeFrame: SafeFrame | null): Rect {
  const frame = safeFrame ?? DEFAULT_FRAME;
  const p = near ?? { x: frame.x + 40, y: frame.y + 40 };
  const hit = findInFrame(bounds, p, size, frame);
  if (hit) return hit;
  const fit = largestFit(bounds, p, size, frame);
  if (fit && fit.scale >= 0.6) return fit.rect;
  const right = bounds.reduce((m, b) => Math.max(m, b.x + b.w), frame.x + frame.w);
  return { x: right + 80, y: frame.y + 40, w: size.w, h: size.h };
}
