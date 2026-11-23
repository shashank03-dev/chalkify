import type { Subject, TopicMap, TranscriptSegment } from "@contracts/types";

/** One recorded transcript event. `exercises` names the behaviour or edge case it is there to show. */
export interface DemoEvent { at_ms: number; segment: TranscriptSegment; exercises: string[] }
export interface DemoScript { id: string; title: string; subject: Subject; grade: number; topicMap: TopicMap; events: DemoEvent[] }

let n = 0;
/** Helper: builds a final English teacher segment unless overridden. */
export function ev(lecture: string, at: number, durMs: number, text: string, exercises: string[], over: Partial<TranscriptSegment> = {}): DemoEvent {
  n++;
  return {
    at_ms: at,
    exercises,
    segment: { id: `${lecture}_seg_${n}`, lecture_id: lecture, speaker_id: "demo_teacher", text, t_start: at, t_end: at + durMs, is_final: true, voice_score: 0.93, asr_confidence: 0.94, language: "en", overlap: false, ...over },
  };
}
