// F1 confidence cue logic (spec 4.15 F1). Pure so the visibility rules are testable.
// Teacher-only, never a number, gone with the ghost (4 s), nothing at all if the gate timed out.
import type { GateCandidate, Ghost } from "@contracts/types";
import { GATE } from "@/config/gate";

export type Viewer = "teacher" | "student";

export interface GhostCue {
  showGhost: boolean;
  showRing: boolean;
  /** 0..1 visual fill only. Never rendered as text. */
  ringFill: number;
  showTray: boolean;
  tray: GateCandidate[]; // up to 3, keys 1–3
}

const NONE: GhostCue = { showGhost: false, showRing: false, ringFill: 0, showTray: false, tray: [] };

export function computeGhostCue(args: { ghost: Ghost | null; viewer: Viewer; gateLatencyMs: number | null; now: number }): GhostCue {
  const { ghost, viewer, gateLatencyMs, now } = args;
  if (!ghost || viewer !== "teacher") return NONE;
  // Silence beats a wrong cue: a gate-driven ghost whose gate timed out (or has no latency) shows nothing.
  // Rehearsal and simplified (F2) ghosts do not come from a live gate call.
  const gateDriven = ghost.kind === "normal" || ghost.kind === "library_miss";
  if (gateDriven && (gateLatencyMs === null || gateLatencyMs > GATE.gateTimeoutMs)) return NONE;
  if (now - ghost.created_at >= GATE.ghostFadeMs) return NONE;
  const c = ghost.confidence;
  const showRing = c >= GATE.ghostThreshold && c < GATE.commitThreshold;
  const ringFill = showRing ? (c - GATE.ghostThreshold) / (GATE.commitThreshold - GATE.ghostThreshold) : 0;
  const tray = [...ghost.candidates].sort((a, b) => b.score - a.score).slice(0, 3);
  const showTray = tray.length >= 2 && tray[0].score - tray[1].score <= GATE.trayTieDelta + 1e-9;
  return { showGhost: true, showRing, ringFill, showTray, tray: showTray ? tray : [] };
}

/** Remaining opacity for the 4 s fade (1 -> 0 over the last second). */
export function ghostOpacity(ghost: Ghost, now: number): number {
  const left = GATE.ghostFadeMs - (now - ghost.created_at);
  return Math.max(0, Math.min(1, left / 1000));
}

/** Words for screen readers, never the number. */
export function ringLabel(fill: number): string {
  return fill < 0.34 ? "unsure" : fill < 0.67 ? "fairly sure" : "almost sure";
}
