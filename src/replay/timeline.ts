// Session replay (spec 4.10): one timeline of transcript segments and board ops by timestamp.
import type { BoardOp, PlannerAction, TranscriptSegment } from "@contracts/types";

export interface ReplayTimeline { start: number; end: number; segments: TranscriptSegment[]; ops: BoardOp[] }

export function buildTimeline(segments: TranscriptSegment[], ops: BoardOp[]): ReplayTimeline {
  const segs = segments.filter((s) => s.is_final).sort((a, b) => a.t_start - b.t_start);
  const o = [...ops].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  const times = [...segs.flatMap((s) => [s.t_start, s.t_end]), ...o.map((x) => x.ts)];
  return { start: times.length ? Math.min(...times) : 0, end: times.length ? Math.max(...times) : 0, segments: segs, ops: o };
}

export interface ReplayState {
  shapes: Map<string, { create: Extract<PlannerAction, { type: "create" }> | null; patches: Record<string, unknown>[]; connects: Extract<PlannerAction, { type: "connect" }>[]; humanEdited: boolean }>;
  segment: TranscriptSegment | null;
  appliedOps: number;
}

/** Board and caption as they were at time t (ops with ts <= t applied in order). */
export function stateAt(tl: ReplayTimeline, t: number): ReplayState {
  const shapes: ReplayState["shapes"] = new Map();
  let applied = 0;
  const get = (id: string) => {
    let s = shapes.get(id);
    if (!s) { s = { create: null, patches: [], connects: [], humanEdited: false }; shapes.set(id, s); }
    return s;
  };
  for (const o of tl.ops) {
    if (o.ts > t) break;
    applied++;
    const op = o.op;
    if (op.type === "create") get(op.shape_id).create = op;
    else if (op.type === "update") get(op.shape_id).patches.push(op.patch);
    else if (op.type === "connect") get(op.from_shape_id).connects.push(op);
    else if (op.type === "delete") shapes.delete(op.shape_id);
    else if (op.type === "human_edit") get(op.shape_id).humanEdited = true;
  }
  const segment = [...tl.segments].reverse().find((s) => s.t_start <= t && t <= s.t_end + 2000) ?? null;
  return { shapes, segment, appliedOps: applied };
}

/** Jump targets for the scrubber: each transcript segment start. */
export function segmentMarks(tl: ReplayTimeline): { t: number; label: string }[] {
  return tl.segments.map((s) => ({ t: s.t_start, label: s.text.length > 48 ? `${s.text.slice(0, 47)}…` : s.text }));
}

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
