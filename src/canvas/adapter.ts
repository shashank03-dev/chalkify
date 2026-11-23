// Canvas adapter (spec 3, A5). The pipeline only talks to this, so tldraw can be swapped for Excalidraw + Yjs.
// Ghosts live in a local-only layer (GhostLayer) and never enter the synced store.
import type { Ghost, PlannerAction, Rect, Viewport } from "@contracts/types";

export type CreateAction = Extract<PlannerAction, { type: "create" }> | Extract<PlannerAction, { type: "connect" }>;

export interface CreateOptions {
  ghost: boolean;
  aiActionId: string | null;
  /** Free space chosen by layout (canvas coordinates). */
  at: Rect;
  /** Node the shape draws, kept in shape meta for repetition and checkpoints. */
  nodeId: string | null;
  label: string;
}

export interface CanvasAdapter {
  /** Returns the shape id. With ghost:true the shape goes to the local ghost layer only. */
  createShape(action: CreateAction, opts: CreateOptions): string;
  /** Returns the previous values of patched keys (for AI undo), or null if the shape is not AI-controlled. */
  updateShape(shapeId: string, patch: Record<string, unknown>): Record<string, unknown> | null;
  deleteShape(shapeId: string): void;
  /** Occupied rects in canvas coordinates (layout input). */
  getBounds(): Rect[];
  setViewport(v: Viewport): void;
  /** Fires when a teacher edits an AI shape; that shape leaves AI control for good. */
  onHumanEdit(cb: (shapeId: string) => void): () => void;
  isAiControlled(shapeId: string): boolean;
  exists(shapeId: string): boolean;
  /** AI shapes still on the board (used to rebuild AI context after a crash, F6). */
  listAiShapes(): AiShapeInfo[];
}

export interface AiShapeInfo { shape_id: string; node_id: string | null; segment_id: string; ai_action_id: string; ai_controlled: boolean; terms: string[] }

/** Local-only ghost layer. Rendered as an overlay; not part of the board document. */
export class GhostLayer {
  private ghosts = new Map<string, { ghost: Ghost; at: Rect; label: string }>();
  private listeners = new Set<() => void>();

  set(ghost: Ghost, at: Rect, label: string) {
    this.ghosts.set(ghost.id, { ghost, at, label });
    this.changed();
  }
  remove(id: string) {
    if (this.ghosts.delete(id)) this.changed();
  }
  clear() {
    if (this.ghosts.size === 0) return;
    this.ghosts.clear();
    this.changed();
  }
  /** Stable snapshot (same array until the next change), safe for useSyncExternalStore. */
  list() {
    return this.snapshot;
  }
  private snapshot: { ghost: Ghost; at: Rect; label: string }[] = [];
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed() {
    this.snapshot = [...this.ghosts.values()];
    for (const l of this.listeners) l();
  }
}

export interface MemoryShape {
  id: string;
  action: CreateAction;
  rect: Rect;
  nodeId: string | null;
  label: string;
  aiActionId: string | null;
  aiControlled: boolean;
  props: Record<string, unknown>;
  origin: "ai" | "teacher";
}

/** In-memory adapter: headless tests and the orchestrator's model of the board. */
export class MemoryCanvasAdapter implements CanvasAdapter {
  shapes = new Map<string, MemoryShape>();
  viewport: Viewport = { x: 0, y: 0, zoom: 1, target_shape_id: null };
  private editCbs = new Set<(id: string) => void>();

  createShape(action: CreateAction, opts: CreateOptions): string {
    if (opts.ghost) throw new Error("ghosts belong to GhostLayer, not the board");
    const id = action.type === "create" ? action.shape_id : `${action.from_shape_id}->${action.to_shape_id}`;
    this.shapes.set(id, {
      id, action, rect: opts.at, nodeId: opts.nodeId, label: opts.label, aiActionId: opts.aiActionId,
      aiControlled: opts.aiActionId !== null, props: {}, origin: opts.aiActionId ? "ai" : "teacher",
    });
    return id;
  }

  updateShape(shapeId: string, patch: Record<string, unknown>) {
    const s = this.shapes.get(shapeId);
    if (!s || !s.aiControlled) return null;
    const prev: Record<string, unknown> = {};
    for (const k of Object.keys(patch)) prev[k] = s.props[k];
    s.props = { ...s.props, ...patch };
    return prev;
  }

  deleteShape(shapeId: string) {
    this.shapes.delete(shapeId);
  }

  getBounds() {
    return [...this.shapes.values()].map((s) => s.rect);
  }

  setViewport(v: Viewport) {
    this.viewport = v;
  }

  onHumanEdit(cb: (id: string) => void) {
    this.editCbs.add(cb);
    return () => this.editCbs.delete(cb);
  }

  /** Test/host hook: simulate a teacher editing a shape. */
  humanEdit(shapeId: string, patch: Record<string, unknown> = {}) {
    const s = this.shapes.get(shapeId);
    if (!s) return;
    s.props = { ...s.props, ...patch };
    if (s.aiControlled) {
      s.aiControlled = false;
      for (const cb of this.editCbs) cb(shapeId);
    }
  }

  isAiControlled(shapeId: string) {
    return this.shapes.get(shapeId)?.aiControlled ?? false;
  }

  exists(shapeId: string) {
    return this.shapes.has(shapeId);
  }

  listAiShapes(): AiShapeInfo[] {
    return [...this.shapes.values()]
      .filter((s) => s.aiActionId && s.action.type === "create")
      .map((s) => ({
        shape_id: s.id,
        node_id: s.nodeId,
        segment_id: s.action.segment_id,
        ai_action_id: s.aiActionId!,
        ai_controlled: s.aiControlled,
        terms: Array.isArray(s.props.add_terms) ? (s.props.add_terms as string[]) : [],
      }));
  }
}
