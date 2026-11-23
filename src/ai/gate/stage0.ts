// Stage 0: cheap rules (spec A1, edge cases 5, 12, 14). Runs before any model call.
import type { TranscriptSegment } from "@contracts/types";
import { GATE } from "@/config/gate";

export type Stage0Reason =
  | "ok" | "muted" | "paused" | "not_presenter" | "voice_rejected" | "too_short" | "cooldown" | "code_mixed" | "empty";

export interface Stage0Input {
  segment: TranscriptSegment;
  now: number;
  muted: boolean;
  aiPaused: boolean;
  presenterId: string | null;
  lastCommitAt: number | null;
  voiceDown: boolean;
}

export interface Stage0Result {
  pass: boolean;
  reason: Stage0Reason;
  /** No auto-commit: verifier down (degradation) or overlapping/low-score speech (edge case 12). */
  ghostOnly: boolean;
}

export function stage0(i: Stage0Input): Stage0Result {
  const s = i.segment;
  const fail = (reason: Stage0Reason): Stage0Result => ({ pass: false, reason, ghostOnly: true });
  if (!s.text.trim()) return fail("empty");
  if (i.muted) return fail("muted");
  if (i.aiPaused) return fail("paused");
  // Code-mixed or non-English speech is transcribed but never triggers a drawing.
  if (!s.language.toLowerCase().startsWith("en") || s.asr_confidence < GATE.minAsrConfidence) return fail("code_mixed");
  if (i.presenterId && s.speaker_id && s.speaker_id !== i.presenterId) return fail("not_presenter");
  if (!i.voiceDown && s.voice_score !== null && s.voice_score < GATE.voiceThreshold) return fail("voice_rejected");
  if (s.is_final && s.t_end - s.t_start < GATE.minSegmentMs) return fail("too_short");
  if (i.lastCommitAt !== null && i.now - i.lastCommitAt < GATE.cooldownMs) return fail("cooldown");
  const ghostOnly = i.voiceDown || s.voice_score === null || s.overlap;
  return { pass: true, reason: "ok", ghostOnly };
}
