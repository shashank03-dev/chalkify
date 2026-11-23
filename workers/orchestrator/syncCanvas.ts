// CanvasAdapter for the orchestrator: keeps a mirror of AI shapes and writes through the sync room RPC
// with origin "ai". Writes are queued in order; a failed write marks sync degraded but never throws.
import type { Rect, Viewport } from "@contracts/types";
import { MemoryCanvasAdapter, type CreateAction, type CreateOptions } from "../../src/canvas/adapter";
import { aiMeta } from "../../src/canvas/records";
import { shapeForAction } from "../../src/canvas/shapes/mapping";
import type { AiWrite } from "../sync/types";

export interface SyncRoomRpc {
  applyAi(writes: AiWrite[]): Promise<{ applied: string[]; skipped: string[] }>;
}

export class SyncRoomCanvas extends MemoryCanvasAdapter {
  private chain: Promise<void> = Promise.resolve();
  onSyncStatus: (ok: boolean) => void = () => undefined;

  constructor(private readonly rpc: SyncRoomRpc) {
    super();
  }

  private push(w: AiWrite) {
    this.chain = this.chain.then(async () => {
      try {
        const r = await this.rpc.applyAi([w]);
        // The room refused: a teacher edited that shape, so it is out of AI control for good.
        for (const id of r.skipped) this.humanEdit(id);
        this.onSyncStatus(true);
      } catch {
        this.onSyncStatus(false);
      }
    });
  }

  flush() {
    return this.chain;
  }

  override createShape(action: CreateAction, opts: CreateOptions): string {
    const id = super.createShape(action, opts);
    const meta = { ...aiMeta(action, opts.aiActionId ?? "", opts.nodeId), title: opts.label };
    if (action.type === "create") this.push({ kind: "create", id, rect: opts.at, label: opts.label, meta, spec: shapeForAction(action, "ai") });
    else {
      const from = this.shapes.get(action.from_shape_id)?.rect ?? opts.at;
      const to = this.shapes.get(action.to_shape_id)?.rect ?? opts.at;
      this.push({ kind: "connect", id, from, to, label: action.label ?? "", meta });
    }
    return id;
  }

  override updateShape(shapeId: string, patch: Record<string, unknown>) {
    const prev = super.updateShape(shapeId, patch);
    if (prev) this.push({ kind: "update", id: shapeId, patch });
    return prev;
  }

  override deleteShape(shapeId: string) {
    super.deleteShape(shapeId);
    this.push({ kind: "delete", id: shapeId });
  }

  override setViewport(v: Viewport) {
    super.setViewport(v);
  }

  /** Seed the mirror from the room after a restart (F6). */
  seed(shapes: { id: string; meta: Record<string, unknown>; x: number; y: number; w: number; h: number }[]) {
    for (const s of shapes) {
      const rect: Rect = { x: s.x, y: s.y, w: s.w, h: s.h };
      const isAi = s.meta.origin === "ai";
      this.shapes.set(s.id, {
        id: s.id, rect, nodeId: (s.meta.node_id as string | null) ?? null, label: String(s.meta.title ?? ""),
        aiActionId: isAi ? String(s.meta.ai_action_id ?? "") : null, aiControlled: isAi && s.meta.ai_controlled === true,
        props: { add_terms: s.meta.add_terms }, origin: isAi ? "ai" : "teacher",
        action: { type: "create", shape_id: s.id, ref: null, segment_id: String(s.meta.segment_id ?? "") },
      });
    }
  }
}
