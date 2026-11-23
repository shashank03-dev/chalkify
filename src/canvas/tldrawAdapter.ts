"use client";
// tldraw implementation of CanvasAdapter (browser). Ghosts are NOT created here: they live in GhostLayer.
import type { Editor, TLShapeId, TLShapePartial } from "tldraw";
import { createShapeId } from "tldraw";
import type { Rect, Viewport } from "@contracts/types";
import type { AiShapeInfo, CanvasAdapter, CreateAction, CreateOptions } from "./adapter";
import { aiMeta, arrowProps, geoProps, richText, shapeLabel } from "./records";
import { shapeForAction } from "./shapes/mapping";

type Meta = Record<string, unknown>;

export class TldrawCanvasAdapter implements CanvasAdapter {
  private applying = false;
  private editCbs = new Set<(id: string) => void>();
  private unlisten: () => void;

  constructor(private readonly editor: Editor) {
    // Local user edits to AI shapes take them out of AI control for good (A5).
    this.unlisten = editor.store.listen(
      (entry) => {
        if (this.applying) return;
        for (const [, to] of Object.values(entry.changes.updated)) {
          const rec = to as { typeName?: string; id: string; meta?: Meta; type?: TLShapePartial["type"] };
          if (rec.typeName !== "shape" || rec.meta?.origin !== "ai" || rec.meta?.ai_controlled !== true) continue;
          this.write(() => editor.updateShape({ id: rec.id as TLShapeId, type: rec.type!, meta: { ...rec.meta, ai_controlled: false } }));
          for (const cb of this.editCbs) cb(stripPrefix(rec.id));
        }
      },
      { source: "user", scope: "document" },
    );
  }

  dispose() {
    this.unlisten();
  }

  private write(fn: () => void) {
    this.applying = true;
    try {
      this.editor.run(fn, { history: "ignore" });
    } finally {
      this.applying = false;
    }
  }

  createShape(action: CreateAction, opts: CreateOptions): string {
    if (opts.ghost) throw new Error("ghosts belong to GhostLayer, not the board");
    if (action.type === "connect") {
      const from = this.bounds(action.from_shape_id);
      const to = this.bounds(action.to_shape_id);
      const id = createShapeId();
      if (!from || !to) return stripPrefix(id);
      const meta = { ...aiMeta(action, opts.aiActionId ?? "", opts.nodeId), title: action.label ?? "" };
      this.write(() =>
        this.editor.createShape({ id, type: "arrow", x: from.x + from.w / 2, y: from.y + from.h / 2, props: arrowProps(from, to, action.label ?? ""), meta } as TLShapePartial),
      );
      return stripPrefix(id);
    }
    const id = createShapeId(action.shape_id);
    const meta = opts.aiActionId
      ? { ...aiMeta(action, opts.aiActionId, opts.nodeId), title: opts.label }
      : { origin: "teacher", title: opts.label };
    // Library components, stickers and library-miss diagrams use the custom shapes (one path for AI and drag-drop).
    // Anything the library cannot render falls back to a labelled box.
    const spec = shapeForAction(action, opts.aiActionId ? "ai" : "teacher");
    const partial = spec
      ? { id, type: spec.type, x: opts.at.x, y: opts.at.y, props: { ...spec.props, w: Math.max(1, opts.at.w), h: Math.max(1, opts.at.h) }, meta }
      : { id, type: "geo", x: opts.at.x, y: opts.at.y, props: geoProps(opts.at, opts.label), meta };
    this.write(() => this.editor.createShape(partial as TLShapePartial));
    return action.shape_id;
  }

  updateShape(shapeId: string, patch: Record<string, unknown>) {
    const shape = this.editor.getShape(createShapeId(shapeId));
    const meta = (shape?.meta ?? {}) as Meta;
    if (!shape || meta.origin !== "ai" || meta.ai_controlled !== true) return null;
    const prev: Record<string, unknown> = {};
    for (const k of Object.keys(patch)) prev[k] = meta[k];
    const next: Meta = { ...meta, ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]; // meta must stay JSON
    const terms = Array.isArray(next.add_terms) ? (next.add_terms as string[]) : [];
    this.write(() =>
      this.editor.updateShape({
        id: shape.id, type: shape.type, meta: next as never,
        ...(shape.type === "geo" ? { props: { richText: richText(shapeLabel(String(meta.title ?? ""), terms)) } } : {}),
      } as TLShapePartial),
    );
    return prev;
  }

  deleteShape(shapeId: string) {
    this.write(() => this.editor.deleteShape(createShapeId(shapeId)));
  }

  getBounds(): Rect[] {
    return this.editor.getCurrentPageShapes().flatMap((s) => {
      const b = this.editor.getShapePageBounds(s);
      return b ? [{ x: b.x, y: b.y, w: b.w, h: b.h }] : [];
    });
  }

  private bounds(shapeId: string): Rect | null {
    const b = this.editor.getShapePageBounds(createShapeId(shapeId));
    return b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null;
  }

  setViewport(v: Viewport) {
    this.editor.setCamera({ x: v.x, y: v.y, z: v.zoom });
  }

  getViewport(): Viewport {
    const c = this.editor.getCamera();
    return { x: c.x, y: c.y, zoom: c.z, target_shape_id: null };
  }

  onHumanEdit(cb: (id: string) => void) {
    this.editCbs.add(cb);
    return () => this.editCbs.delete(cb);
  }

  isAiControlled(shapeId: string) {
    const m = this.editor.getShape(createShapeId(shapeId))?.meta as Meta | undefined;
    return m?.origin === "ai" && m.ai_controlled === true;
  }

  exists(shapeId: string) {
    return !!this.editor.getShape(createShapeId(shapeId));
  }

  listAiShapes(): AiShapeInfo[] {
    return this.editor.getCurrentPageShapes().flatMap((s) => {
      const m = s.meta as Meta;
      if (m.origin !== "ai" || s.type === "arrow") return [];
      return [{
        shape_id: stripPrefix(s.id), node_id: (m.node_id as string | null) ?? null, segment_id: String(m.segment_id ?? ""),
        ai_action_id: String(m.ai_action_id ?? ""), ai_controlled: m.ai_controlled === true, terms: (m.add_terms as string[] | undefined) ?? [],
      }];
    });
  }
}

const stripPrefix = (id: string) => id.replace(/^shape:/, "");
