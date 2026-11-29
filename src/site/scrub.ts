// A board drawing's stop-motion draw-on, driven by scroll instead of time. The reveal plan is the board's own
// (planReveal in drawIn.ts: the same slots, frames and steps), so a drawing scrolled in looks exactly like one drawn
// live; scrolling back undraws it. This file is the pure part: what each unit shows at frame f (0 = nothing yet,
// the plan's last frame = all of it).
import type { Slot } from "@/canvas/animation/drawIn";

/** How far a stroke or fill is revealed at frame f (0..1), in whole stop-motion frames like the board. */
export function slotReveal(slot: Slot, f: number): number {
  if (!(f > slot.start)) return 0;
  return Math.min(1, Math.ceil(f - slot.start) / Math.max(1, slot.frames));
}

/** Whether piece j of a stroke cut into `steps` pieces is on screen at frame f (the board shows them in turn). */
export function pieceShown(slot: Slot, j: number, steps: number, f: number): boolean {
  return f > slot.start + Math.floor((j * slot.frames) / Math.max(1, steps));
}
