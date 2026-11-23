// DB row types (spec section 5). R owns the SQL migrations; columns must match these.
import type { DiagramMode, Origin, Role, StyleProfile, ProjectorProfile, LectureCheckpoint } from "./types";

type UUID = string;
type TS = string; // ISO timestamp

export interface Org { id: UUID; name: string; created_at: TS }
export interface User { id: UUID; org_id: UUID; role: Role; display_name: string; password_hash: string | null; email: string | null; is_minor: boolean; totp_secret: string | null; created_at: TS }
export interface RefreshToken { id: UUID; user_id: UUID; family_id: UUID; token_hash: string; expires_at: TS; revoked_at: TS | null; used_at: TS | null }
export interface ParentalConsent { id: UUID; student_id: UUID; guardian_contact: string; method: string; scope: string; recorded_by: UUID; ts: TS }
export interface AuthEvent { id: UUID; user_id: UUID | null; org_id: UUID | null; kind: string; meta: Record<string, unknown>; ts: TS }
export interface Membership { user_id: UUID; org_id: UUID; role: Role }
export interface Classroom { id: UUID; org_id: UUID; name: string; projector_profile: ProjectorProfile; join_code: string }
export interface Course { id: UUID; org_id: UUID; classroom_id: UUID; name: string; subject: string }
export interface Lecture { id: UUID; org_id: UUID; classroom_id: UUID; teacher_ids: UUID[]; status: "draft" | "live" | "ended"; started_at: TS | null; ended_at: TS | null }
export interface TopicMapRow { id: UUID; org_id: UUID; lecture_id: UUID; nodes: unknown }
export interface TopicNodeRow { id: UUID; org_id: UUID; topic_map_id: UUID; node_key: string; embedding: number[] }
export interface TranscriptSegmentRow { id: UUID; org_id: UUID; lecture_id: UUID; speaker_id: UUID | null; text: string; t_start: number; t_end: number; is_final: boolean; voice_score: number | null }
export interface BoardOpRow { id: UUID; org_id: UUID; lecture_id: UUID; op: unknown; origin: Origin; segment_id: UUID | null; ts: TS }
export interface PlacedDiagramRow { id: UUID; org_id: UUID; lecture_id: UUID; component_version_id: UUID; mode: DiagramMode; current_step: number; step_timestamps: number[] }
export interface UsageEvent { id: UUID; org_id: UUID; lecture_id: UUID; kind: "asr_minutes" | "llm_input_tokens" | "llm_output_tokens"; units: number; cost_usd: number; ts: TS }
export interface AttentionEvent { id: UUID; org_id: UUID; lecture_id: UUID; diagram_id: string; minute: number; focus_ratio: number; lost_taps: number }
export interface LectureCheckpointRow { id: UUID; org_id: UUID; lecture_id: UUID; snapshot: LectureCheckpoint; ai_action_id: string | null; ts: TS }
export interface AiAction { id: UUID; org_id: UUID; lecture_id: UUID; action: string; node_id: string | null; confidence: number; accepted: boolean; dismissed: boolean; meta: { stage?: string; repeat_kind?: "addition" | "identical"; confusion_score?: number; miss?: boolean; drift?: boolean }; ts: TS }
export interface ComponentRow { id: string; org_id: UUID | null; name: string; subject: string[]; tags: string[] }
export interface ComponentVersionRow { id: UUID; component_id: string; version: string; definition: unknown; embedding: number[] | null; published_at: TS }
export interface TeacherProfile { user_id: UUID; org_id: UUID; style: StyleProfile; font_url: string | null; voiceprint_ref: string | null }
export interface TextbookSource { id: UUID; org_id: UUID; title: string; storage_path: string }
export interface Definition { id: UUID; org_id: UUID; source_id: UUID; page: number; text: string; simplified: string }
