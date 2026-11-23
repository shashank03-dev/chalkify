// Static vs animated timeline (spec 4.6, 4.12, A7).
// Every diagram is static by default. Only the teacher opts in (A key, clicker, mode menu).
// Steps advance on the step's `say` terms or the clicker; nothing ever auto-plays all steps.
import type { ComponentDefinition, DiagramMode, PlacedDiagram } from "@contracts/types";
import { tokens } from "../../library/registry";

export const MODE_CYCLE: DiagramMode[] = ["static", "stop-motion", "smooth"];

export function nextMode(mode: DiagramMode): DiagramMode {
  return MODE_CYCLE[(MODE_CYCLE.indexOf(mode) + 1) % MODE_CYCLE.length];
}

export type ModeChangeSource = "hotkey" | "clicker" | "menu" | "ai";

/** New placements are always static, whoever creates them. */
export function createPlacedDiagram(args: { id: string; lecture_id: string; component_version_id: string; ai_controlled: boolean }): PlacedDiagram {
  return { ...args, mode: "static", current_step: 0, step_timestamps: [] };
}

/** A key / clicker / menu cycle. Returns the same object when the request comes from the AI: it never auto-animates. */
export function cycleMode(d: PlacedDiagram, source: ModeChangeSource): PlacedDiagram {
  if (source === "ai") return d;
  const mode = nextMode(d.mode);
  // Entering an animated mode starts from step 0 so the reveal is drawn live; back to static shows the full diagram.
  return { ...d, mode, current_step: mode === "static" ? d.current_step : 0 };
}

export function setMode(d: PlacedDiagram, mode: DiagramMode, source: ModeChangeSource): PlacedDiagram {
  if (source === "ai" && mode !== "static") return d;
  return { ...d, mode };
}

const norm = (s: string) => ` ${tokens(s).join(" ")} `;

/** Index of the furthest step (> current) whose say-terms appear in the text, or -1. */
export function matchStep(def: ComponentDefinition, current: number, text: string): number {
  const t = norm(text);
  let hit = -1;
  def.steps.forEach((s, i) => {
    if (i <= current) return;
    if (s.say.some((term) => t.includes(norm(term)))) hit = i;
  });
  return hit;
}

/**
 * Speech-driven advance. Static diagrams ignore speech (they already show everything).
 * Holds when nothing matches; jumps forward to the matching step when the teacher speeds up.
 */
export function advanceOnSpeech(d: PlacedDiagram, def: ComponentDefinition, text: string, ts: number): PlacedDiagram {
  if (d.mode === "static") return d;
  const i = matchStep(def, d.current_step, text);
  if (i < 0) return d;
  return { ...d, current_step: i, step_timestamps: stampUpTo(d.step_timestamps, d.current_step, i, ts) };
}

/** Clicker next/prev (PageDown/PageUp). Works in any animated mode, one step at a time. */
export function stepByClicker(d: PlacedDiagram, def: ComponentDefinition, dir: 1 | -1, ts: number): PlacedDiagram {
  if (d.mode === "static") return d;
  const i = Math.min(Math.max(d.current_step + dir, 0), def.steps.length - 1);
  if (i === d.current_step) return d;
  return { ...d, current_step: i, step_timestamps: dir > 0 ? stampUpTo(d.step_timestamps, d.current_step, i, ts) : d.step_timestamps };
}

function stampUpTo(stamps: number[], from: number, to: number, ts: number): number[] {
  const out = stamps.slice();
  for (let k = from + 1; k <= to; k++) if (out[k] === undefined) out[k] = ts;
  return out;
}

/** Steps visible now: static shows all; animated shows up to current_step. */
export function visibleStepCount(d: PlacedDiagram, def: ComponentDefinition): number {
  return d.mode === "static" ? def.steps.length : Math.min(d.current_step + 1, def.steps.length);
}

/** Step shown at replay time t, from stored timestamps. */
export function stepAtTime(d: PlacedDiagram, def: ComponentDefinition, t: number): number {
  if (d.mode === "static") return def.steps.length - 1;
  let step = 0;
  d.step_timestamps.forEach((ts, i) => { if (ts !== undefined && ts <= t) step = Math.max(step, i); });
  return step;
}

/** PDF and notes export the final static state; animated diagrams export their last step. */
export function finalStateForExport(d: PlacedDiagram, def: ComponentDefinition): PlacedDiagram {
  return { ...d, mode: "static", current_step: Math.max(def.steps.length - 1, 0) };
}

/** Optional, dismissible "animate?" hint: only for static diagrams with more than one step. */
export function shouldShowAnimateHint(d: PlacedDiagram, def: ComponentDefinition, dismissed: ReadonlySet<string>): boolean {
  return d.mode === "static" && def.steps.length > 1 && !dismissed.has(d.id);
}

/** Timer-driven stepping exists only for demo and rehearsal. Live mode never auto-plays. */
export function timerStepAllowed(context: "live" | "demo" | "rehearsal" | "sandbox"): boolean {
  return context === "demo" || context === "rehearsal";
}
