// The first-board tour: the site's five helpers come in one at a time, each pointing at the real control it is about,
// and the tour moves on by itself when the person does the thing (turns the mic on, gets a drawing, a ring, an undo).
// Next always works too, so a blocked mic or a slow model never traps anyone. Done or skipped, it never shows again in
// this browser.
import type { Activity } from "./session";
import type { CharacterId } from "@/site/cast";

/** What finishes a step without pressing Next. */
export type CoachEvent = "mic" | "drew" | "pointed" | "undid";

export interface CoachStep {
  id: CharacterId;
  /** The control it points at: a data-testid on the board page, or "board" for the middle of the canvas. */
  target: string;
  /** Done by itself when this happens; null: only Next ends it. */
  waitFor: CoachEvent | null;
}

export const COACH_STEPS: readonly CoachStep[] = [
  { id: "mic", target: "mic-toggle", waitFor: "mic" },
  { id: "marker", target: "board", waitFor: "drew" },
  { id: "arrow", target: "board", waitFor: "pointed" },
  { id: "eraser", target: "strip-undo", waitFor: "undid" },
  { id: "clapper", target: "board-switcher", waitFor: null },
];

export const COACH_KEY = "chalkify:coach";

interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }

/** True when this browser has finished or skipped the tour (storage that can't be read counts as done: never nag). */
export function coachDone(s: Store): boolean {
  try { return s.getItem(COACH_KEY) === "done"; } catch { return true; }
}

export function markCoachDone(s: Store): void {
  try { s.setItem(COACH_KEY, "done"); } catch { /* private mode: it may show again next visit */ }
}

/** The events in what the board just did for a line. */
export function eventsOf(a: Activity | null): CoachEvent[] {
  if (!a) return [];
  const out = new Set<CoachEvent>();
  for (const d of a.did) {
    if (d.k === "drew" || d.k === "added") out.add("drew");
    else if (d.k === "animated" && d.motion === "point") out.add("pointed");
    else if (d.k === "undid") out.add("undid");
  }
  return [...out];
}

/** The step after `step` once `event` happened: the next one when it was what this step waited for, else the same. */
export function afterEvent(step: number, event: CoachEvent): number {
  return COACH_STEPS[step]?.waitFor === event ? step + 1 : step;
}

/** Where the card goes for a target box on a screen: above it when the target is low, else below; centred on it, kept on screen. */
export function cardSpot(target: { x: number; y: number; w: number; h: number }, card: { w: number; h: number }, screen: { w: number; h: number }, gap = 16, margin = 12): { x: number; y: number; above: boolean; pointX: number } {
  const above = target.y + target.h / 2 > screen.h / 2;
  const cx = target.x + target.w / 2;
  const x = Math.min(Math.max(margin, cx - card.w / 2), Math.max(margin, screen.w - card.w - margin));
  const y = above ? Math.max(margin, target.y - gap - card.h) : Math.min(target.y + target.h + gap, Math.max(margin, screen.h - card.h - margin));
  // The little pointer on the card's edge, toward the target, never past the card's rounded corners.
  const pointX = Math.min(Math.max(24, cx - x), card.w - 24);
  return { x, y, above, pointX };
}
