// Shared contracts for the app (name lives in BRAND). Read-only for sub-agents; request changes in your report.
// Import as `@contracts/types`.

// ---------- Gate (spec 4.2, 4.14 A1, 4.15 F1/F2) ----------
export type GateAction = "none" | "draw" | "update" | "annotate" | "undo";

export interface NewContent {
  terms: string[];
  claims: string[];
  angle: string | null;
}

export interface GateCandidate {
  node_id: string;
  score: number; // 0..1
}

/** Strict JSON returned by stage 2. Default action is "none". */
export interface GateResult {
  action: GateAction;
  target_node: string | null;
  target_shape_id: string | null;
  confidence: number; // 0..1
  new_content: NewContent | null;
  candidates?: GateCandidate[]; // top 3, for F1 tray
}

export type GateStage = "stage0" | "stage1" | "stage2";
export type GateDecision = "commit" | "ghost" | "ignore";

export interface GateContext {
  transcript20s: string;
  isFinal: boolean;
  voiceScore: number | null; // null = verifier down
  lastAiElements: { shape_id: string; node_id: string | null; segment_id: string }[]; // last 3
  cursor: { x: number; y: number } | null;
}

// ---------- Planner typed actions (stage 3) ----------
export interface ComponentRef {
  component: string; // component id
  version: string; // semver
  params: Record<string, unknown>;
}

export type PlannerAction =
  | { type: "create"; shape_id: string; ref: ComponentRef | null; freeform?: FreeformDiagram; segment_id: string }
  | { type: "update"; shape_id: string; patch: Record<string, unknown>; segment_id: string }
  | { type: "connect"; from_shape_id: string; to_shape_id: string; label?: string; segment_id: string };

/** Library-miss fallback: boxes, arrows and labels laid out with ELK/dagre. Always a ghost. */
export interface FreeformDiagram {
  nodes: { id: string; label: string }[];
  edges: { from: string; to: string; label?: string }[];
}

// ---------- Component library schema (spec 4.14 A6) ----------
export type Subject = "maths" | "chemistry" | "physics" | "biology" | "computer_science";
export type DiagramMode = "static" | "stop-motion" | "smooth";

export interface ComponentStep {
  id: string;
  reveal: string[];
  say: string[];
  frames?: number; // 8..24 for stop-motion
}

export interface ComponentDefinition {
  id: string; // "cmp_free_body_block"
  version: string; // semver, immutable once published
  title: string;
  subject: Subject[];
  grade: number[];
  tags: string[];
  params: Record<string, unknown>; // JSON schema (zod schema lives in the registry)
  renderer: "svg-steps" | "lottie" | "rive";
  asset: string; // storage://components/<name>/<version>/<file>
  steps: ComponentStep[];
  bbox: { w: number; h: number };
  embedding_text: string;
  thumbnail?: string;
}

export interface PlacedDiagram {
  id: string;
  lecture_id: string;
  component_version_id: string;
  mode: DiagramMode; // always "static" when created
  current_step: number;
  step_timestamps: number[];
  ai_controlled: boolean; // false once a human edits it (A5)
}

// ---------- Sticker registry (spec 4.6) ----------
export interface StickerEntry {
  id: string; // "cat"
  label: string;
  file: string; // "/stickers/cat.svg"
  tags: string[]; // meanings, e.g. ["normal force", "rest", "animal"]
  subjects: Subject[];
}

// ---------- Layout ----------
export interface Rect { x: number; y: number; w: number; h: number }
export interface SafeFrame extends Rect { minFontPx: number }
export interface ProjectorProfile { width: number; height: number; aspect: string; safeInsetPct: number; minFontPx: number }

// ---------- Sync room messages (spec 4.14 A5, 4.15 F5) ----------
export type Origin = "ai" | "teacher" | "student";
export type FocusState = "locked" | "free";

export type SyncMessage =
  | { type: "board_op"; op: BoardOp }
  | { type: "focus_state"; state: FocusState; viewport: Viewport; ts: number }
  | { type: "viewport"; viewport: Viewport; ts: number }
  | { type: "presenter_token"; holder_user_id: string; ts: number }
  | { type: "lost_tap"; diagram_id: string; ts: number } // aggregate only, no student id broadcast
  | { type: "catchup"; ops: BoardOp[]; from_ts: number; to_ts: number };

export interface BoardOp {
  id: string;
  lecture_id: string;
  origin: Origin;
  segment_id: string | null;
  ai_action_id: string | null;
  op: PlannerAction | { type: "delete"; shape_id: string } | { type: "human_edit"; shape_id: string };
  ts: number;
}

export interface Viewport { x: number; y: number; zoom: number; target_shape_id: string | null }

/** Ghosts are local-only. This type must never appear in a SyncMessage. */
export interface Ghost {
  id: string;
  action: PlannerAction;
  confidence: number;
  candidates: GateCandidate[];
  created_at: number; // fades after 4 s
  kind: "normal" | "simplified" | "library_miss" | "rehearsal";
}

// ---------- Orchestrator events ----------
export type PipelineStage = "vad" | "asr" | "voice" | "gate" | "planner" | "layout" | "sync";
export type ServiceName = "asr" | "llm" | "voice" | "sync" | "supabase";
export type ServiceStatus = "ok" | "degraded" | "down";

export interface TranscriptSegment {
  id: string;
  lecture_id: string;
  speaker_id: string | null;
  text: string;
  t_start: number;
  t_end: number;
  is_final: boolean;
  voice_score: number | null;
  asr_confidence: number;
  language: string; // "en" or detected other
  overlap: boolean;
}

export type OrchestratorEvent =
  | { type: "transcript"; segment: TranscriptSegment }
  | { type: "gate"; segment_id: string; result: GateResult; decision: GateDecision; latency_ms: number }
  | { type: "ghost"; ghost: Ghost }
  | { type: "commit"; action: PlannerAction; ai_action_id: string }
  | { type: "undo"; ai_action_id: string }
  | { type: "service_status"; service: ServiceName; status: ServiceStatus }
  | { type: "voice_badge"; recognised: boolean }
  | { type: "latency"; stage: PipelineStage; ms: number }
  | { type: "confusion"; node_id: string; score: number }
  | { type: "checkpoint"; ai_action_id: string | null; ts: number };

export interface LectureCheckpoint {
  lecture_id: string;
  board_version: number;
  active_node: string | null;
  gate_cooldowns: Record<string, number>; // node_id -> last commit ts
  viewport: Viewport;
  presenter_token: string | null;
  animation_steps: Record<string, number>; // diagram_id -> step
  transcript_pos: number;
  ai_action_id: string | null;
  ts: number;
}

// ---------- Topic map (spec 4.1, A2) ----------
export interface TopicNode {
  id: string;
  title: string;
  keyterms: string[];
  prerequisites: string[];
  formula: string | null; // TeX
  diagram_type: string;
  candidate: ComponentRef | null;
  definition: { text: string; simplified: string; source: { book: string; page: number } | null; paraphrase: boolean } | null;
  embedding?: number[];
}
export interface TopicMap { lecture_id: string; subject: Subject; grade: number; nodes: TopicNode[] }

// ---------- Style profile (A10) ----------
export interface StyleProfile {
  register: string;
  avg_sentence_words: number;
  signature_phrases: string[];
  preferred_notation: Record<string, string>;
  analogies: string[];
  avoid: string[];
  answer_shape: string;
}

// ---------- Auth ----------
export type Role = "org_admin" | "teacher" | "student";
export interface JwtClaims { sub: string; org_id: string; role: Role; exp: number; iat: number }
