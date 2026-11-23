// Edge cases 7 and 12: what happens to speech that is not clearly the teacher.
import type { TranscriptSegment } from "@contracts/types";
import { GATE } from "@/config/gate";

export type SegmentRoute =
  | { kind: "teacher" } // normal pipeline: may commit
  | { kind: "preview_only"; reason: "overlap" | "low_voice" } // edge 12: ghosts only, never commit
  | { kind: "student_question"; hint: "press_d" } // edge 7: voice check rejects; teacher presses D to draw the answer
  | { kind: "drop"; reason: "short" | "not_final" | "language" | "low_asr" };

const QUESTION = /\?\s*$|^(what|why|how|when|where|which|who|is|are|can|could|does|do|did|will|would|should)\b/i;

export function routeSegment(s: TranscriptSegment): SegmentRoute {
  if (!s.is_final) return { kind: "drop", reason: "not_final" };
  if (s.t_end - s.t_start < GATE.minSegmentMs) return { kind: "drop", reason: "short" };
  if (s.language !== "en") return { kind: "drop", reason: "language" };
  if (s.asr_confidence < GATE.minAsrConfidence) return { kind: "drop", reason: "low_asr" };
  const voiceOk = s.voice_score !== null && s.voice_score >= GATE.voiceThreshold;
  if (!voiceOk && s.voice_score !== null && !s.overlap && QUESTION.test(s.text.trim())) return { kind: "student_question", hint: "press_d" };
  if (s.overlap) return { kind: "preview_only", reason: "overlap" };
  if (!voiceOk) return { kind: "preview_only", reason: "low_voice" };
  return { kind: "teacher" };
}
