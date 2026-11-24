// Where the next drawing goes: reading order, like a teacher writing down the board in columns.
// Below the previous AI drawing; a new column to the right once a column passes PLACE.columnMaxH;
// never on top of anything already on the board (including what the teacher drew by hand).
import type { Rect } from "@contracts/types";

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
