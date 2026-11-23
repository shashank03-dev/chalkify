import type { GateResult, Ghost, TopicNode, TranscriptSegment } from "@contracts/types";

export const seg = (over: Partial<TranscriptSegment> = {}): TranscriptSegment => ({
  id: "s", lecture_id: "L", speaker_id: "t1", text: "", t_start: 0, t_end: 3000, is_final: true, voice_score: 0.95, asr_confidence: 0.95, language: "en", overlap: false, ...over,
});

export const ghost = (over: Partial<Ghost> = {}): Ghost => ({
  id: "g", action: { type: "create", shape_id: "sh", ref: null, segment_id: "s" }, confidence: 0.7, candidates: [], created_at: 0, kind: "normal", ...over,
});

export const gate = (over: Partial<GateResult> = {}): GateResult => ({
  action: "update", target_node: "n1", target_shape_id: "shape1", confidence: 0.8, new_content: null, ...over,
});

export const node = (over: Partial<TopicNode> = {}): TopicNode => ({
  id: "n1", title: "Newton's second law", keyterms: ["force", "mass", "acceleration"], prerequisites: [], formula: "F = m a", diagram_type: "free_body",
  candidate: { component: "cmp_free_body_block", version: "1.0.0", params: { angle_deg: 20, labels: { gravity: "W", normal: "R", friction: "f" } } },
  definition: { text: "The net force on a body equals its mass times its acceleration.", simplified: "Push harder, it speeds up faster. Heavier things need a bigger push.", source: null, paraphrase: true },
  ...over,
});
