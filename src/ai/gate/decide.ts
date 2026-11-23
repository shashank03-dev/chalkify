// Threshold + hysteresis decision (spec 4.2, edge cases 4, 12; thresholds in src/config/gate.ts).
import type { GateDecision } from "@contracts/types";
import { GATE } from "@/config/gate";

export interface DecideInput {
  confidence: number;
  isFinal: boolean;
  /** Verifier down, overlap or low voice score: previews only (degradation matrix, edge case 12). */
  ghostOnly: boolean;
  /** Confidence when the current ghost for this target was shown, or null if none. */
  ghostConfidence: number | null;
}

export interface DecideOutput {
  decision: GateDecision;
  /** True when an existing ghost must be withdrawn (confidence fell by >= hysteresisDrop). */
  cancelGhost: boolean;
}

export interface Thresholds { commitThreshold: number; ghostThreshold: number; hysteresisDrop: number }

export function decide(i: DecideInput, g: Thresholds = GATE): DecideOutput {
  const c = i.confidence;
  const hasGhost = i.ghostConfidence !== null;
  // Compare the drop with an epsilon so 0.70 -> 0.55 counts as a full 0.15 drop despite float error.
  const keepsGhost = hasGhost && i.ghostConfidence! - c < g.hysteresisDrop - 1e-9;

  if (i.isFinal && c >= g.commitThreshold && !i.ghostOnly) return { decision: "commit", cancelGhost: false };
  if (c >= g.ghostThreshold || keepsGhost) return { decision: "ghost", cancelGhost: false };
  return { decision: "ignore", cancelGhost: hasGhost };
}
