// Per-lecture replay log in this browser: final transcript segments and committed AI board ops.
// TODO(Chalkify): persist board_ops and transcript_segments to Supabase and load replay from there [src/replay/log.ts]
import type { BoardOp, OrchestratorEvent, TranscriptSegment } from "@contracts/types";

export interface ReplayLog { segments: TranscriptSegment[]; ops: BoardOp[] }
const key = (lectureId: string) => `replay:${lectureId}`;
const MAX = 2000;

export function loadReplay(lectureId: string, storage: Pick<Storage, "getItem"> | null = safeStorage()): ReplayLog {
  try {
    const raw = storage?.getItem(key(lectureId));
    const v = raw ? (JSON.parse(raw) as ReplayLog) : null;
    return v && Array.isArray(v.segments) && Array.isArray(v.ops) ? v : { segments: [], ops: [] };
  } catch {
    return { segments: [], ops: [] };
  }
}

/** Records replay data from pipeline events. Returns the updated log, or null if the event is not recorded. */
export function recordReplay(lectureId: string, e: OrchestratorEvent, now: number, storage: Pick<Storage, "getItem" | "setItem"> | null = safeStorage()): ReplayLog | null {
  const log = loadReplay(lectureId, storage);
  if (e.type === "transcript" && e.segment.is_final) {
    if (log.segments.some((s) => s.id === e.segment.id)) return null;
    log.segments = [...log.segments, e.segment].slice(-MAX);
  } else if (e.type === "commit") {
    if (log.ops.some((o) => o.ai_action_id === e.ai_action_id)) return null; // idempotent (F6 restores never double-log)
    const op: BoardOp = { id: `op_${e.ai_action_id}`, lecture_id: lectureId, origin: "ai", segment_id: e.action.segment_id, ai_action_id: e.ai_action_id, op: e.action, ts: now };
    log.ops = [...log.ops, op].slice(-MAX);
  } else if (e.type === "undo") {
    const done = log.ops.find((o) => o.ai_action_id === e.ai_action_id && o.op.type === "create");
    if (!done || done.op.type !== "create") return null; // undoing an update leaves the shape in place
    const op: BoardOp = { id: `undo_${e.ai_action_id}`, lecture_id: lectureId, origin: "ai", segment_id: null, ai_action_id: null, op: { type: "delete", shape_id: done.op.shape_id }, ts: now };
    if (log.ops.some((o) => o.id === op.id)) return null;
    log.ops = [...log.ops, op].slice(-MAX);
  } else return null;
  try {
    storage?.setItem(key(lectureId), JSON.stringify(log));
  } catch {
    // Storage full or blocked: the class continues; replay just has less data.
  }
  return log;
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
