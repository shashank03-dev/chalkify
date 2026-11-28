// Where the next drawing goes: reading order, like a teacher writing down the board in columns.
// Below the previous AI drawing; a new column to the right once a column passes PLACE.columnMaxH;
// never on top of anything already on the board (including what the teacher drew by hand).
import type { Rect } from "@contracts/types";
import type { BoardItem } from "./types";

export const PLACE = { gap: 48, columnMaxH: 1400, maxSteps: 200 } as const;

const overlaps = (a: Rect, b: Rect, pad: number) => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

/**
 * @param ai AI drawings, oldest first (they define the columns).
 * @param obstacles every shape on the board.
 */
export function nextSlot(ai: Rect[], obstacles: Rect[], size: { w: number; h: number }): Rect {
  const g = PLACE.gap;
  const last = ai.at(-1);
  let colX = last ? last.x : 0;
  const colTop = last ? Math.min(...ai.filter((r) => r.x === colX).map((r) => r.y)) : 0;
  let slot: Rect = { x: colX, y: last ? last.y + last.h + g : 0, w: size.w, h: size.h };

  const newColumn = () => {
    const right = Math.max(colX, ...ai.filter((r) => r.x === colX).map((r) => r.x + r.w), ...obstacles.filter((o) => o.y < colTop + PLACE.columnMaxH && o.x >= colX).map((o) => o.x + o.w));
    colX = right + 2 * g;
    slot = { x: colX, y: colTop, w: size.w, h: size.h };
  };

  for (let i = 0; i < PLACE.maxSteps; i++) {
    if (slot.y > colTop && slot.y + slot.h - colTop > PLACE.columnMaxH) {
      newColumn();
      continue;
    }
    const hit = obstacles.find((o) => overlaps(slot, o, g / 2));
    if (!hit) return slot;
    slot = { ...slot, y: hit.y + hit.h + g };
  }
  // A board this full: put it to the right of everything.
  const right = Math.max(0, ...obstacles.map((o) => o.x + o.w));
  return { x: right + 2 * g, y: colTop, w: size.w, h: size.h };
}

/**
 * The clean-board limits (board-composition rules 4 to 6), checked here rather than trusted to the model: drawings
 * in one cluster (joined by links), other drawings a link may cross, the share of the visible board a callback may
 * take, and the size of a callback's copy.
 */
export const CLEAN = { clusterDrawings: 3, crossMax: 1, callbackShare: 0.25, copyScale: 0.4, takeMin: 0.5 } as const;

/** How many of `others` the straight line between the centres of `a` and `b` passes through. */
export function crossings(a: Rect, b: Rect, others: Rect[]): number {
  const p = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, d = { x: b.x + b.w / 2 - p.x, y: b.y + b.h / 2 - p.y };
  if (!d.x && !d.y) return 0;
  // Liang-Barsky: the part of the segment inside each box, if any.
  const hits = (r: Rect) => {
    let t0 = 0, t1 = 1;
    for (const [q, v] of [[-d.x, p.x - r.x], [d.x, r.x + r.w - p.x], [-d.y, p.y - r.y], [d.y, r.y + r.h - p.y]] as [number, number][]) {
      if (q === 0) { if (v < 0) return false; continue; }
      const t = v / q;
      if (q < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
    return true;
  };
  return others.filter(hits).length;
}

/**
 * Why a link from `from` to `to` (whole drawings) would break a limit, or null when it may be drawn: "pair" when the
 * two are already linked, "cluster" when it would join more than CLEAN.clusterDrawings drawings, "crossing" when it
 * would cross more than CLEAN.crossMax other drawings.
 */
export function linkCheck(items: BoardItem[], from: string, to: string): "pair" | "cluster" | "crossing" | null {
  const arrows = items.filter((i) => i.ends), drawings = items.filter((i) => !i.ends);
  if (arrows.some((a) => (a.ends![0] === from && a.ends![1] === to) || (a.ends![0] === to && a.ends![1] === from))) return "pair";
  const root = new Map(drawings.map((d) => [d.id, d.id]));
  const find = (x: string): string => (root.get(x) === x || !root.has(x) ? x : find(root.get(x)!));
  for (const a of arrows) root.set(find(a.ends![0]), find(a.ends![1]));
  const size = (r: string) => drawings.filter((d) => find(d.id) === r).length || 1;
  if (find(from) !== find(to) && size(find(from)) + size(find(to)) > CLEAN.clusterDrawings) return "cluster";
  const a = items.find((i) => i.id === from)?.box, b = items.find((i) => i.id === to)?.box;
  const others = drawings.filter((d) => d.id !== from && d.id !== to && d.box).map((d) => d.box!);
  return a && b && crossings(a, b, others) > CLEAN.crossMax ? "crossing" : null;
}

/** A drawing made for a callback fits the board: at most CLEAN.callbackShare of the visible area. */
export const fitsCallback = (size: { w: number; h: number }, view: Rect) => size.w * size.h <= CLEAN.callbackShare * view.w * view.h;

/**
 * How much a second take is shrunk so it takes at most CLEAN.callbackShare of the visible board (board-composition
 * rule 6), but never below CLEAN.takeMin, so its words stay readable. 1 when it already fits.
 */
export const takeScale = (size: { w: number; h: number }, view: Rect) =>
  Math.max(CLEAN.takeMin, Math.min(1, Math.sqrt((CLEAN.callbackShare * view.w * view.h) / Math.max(1, size.w * size.h))));
