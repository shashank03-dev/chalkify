"use client";
// BoardPort on tldraw: turns a decided Item into a chalk shape, places it in reading order,
// stamps `appear_at` (drives the draw-in) and frames it with the camera.
import { createShapeId, type Editor, type TLShape, type TLShapeId, type TLShapePartial } from "tldraw";
import type { Rect } from "@contracts/types";
import { layoutHandwriting } from "@/canvas/handwriting/handwriting";
import { SHAPE_TYPES, shapeForAction } from "@/canvas/shapes/mapping";
import { placeFormula, toFormulaShape } from "@/layout/formula";
import { texHasError } from "@/layout/mathjax";
import type { CameraFollow } from "./camera";
import { nextSlot } from "./place";
import type { BoardPort } from "./session";
import { itemKey, itemTitle, type BoardItem, type Item } from "./types";

export const NOTE = { headingPx: 64, textPx: 36, maxWidth: 900 } as const;
const FORMULA_FRAME = { x: 0, y: 0, w: 4000, h: 4000, minFontPx: 24 };

interface Built {
  type: string;
  props: Record<string, unknown>;
  w: number;
  h: number;
}

/** Shape type + props + size for an item, or null when it cannot be drawn. Pure: no editor needed. */
export function buildShape(item: Item, seed: string): Built | null {
  switch (item.kind) {
    case "component":
    case "diagram": {
      const action = item.kind === "component"
        ? { type: "create" as const, shape_id: seed, ref: { component: item.component, version: item.version, params: item.params }, segment_id: "voice" }
        : { type: "create" as const, shape_id: seed, ref: null, freeform: { nodes: item.nodes, edges: item.edges }, segment_id: "voice" };
      const spec = shapeForAction(action, "ai");
      return spec ? { type: spec.type, props: spec.props, w: spec.props.w, h: spec.props.h } : null;
    }
    case "formula": {
      const p = placeFormula({ tex: item.tex, variables: item.variables }, { bounds: [], lastStroke: { x: 0, y: 0 }, safeFrame: FORMULA_FRAME });
      // Broken TeX would show MathJax's red error box on the board: write the formula's name instead.
      if (texHasError(p.formula.svg)) return buildShape({ kind: "note", style: "text", text: item.title }, seed);
      const s = toFormulaShape(p);
      return { type: SHAPE_TYPES.formula, props: { payload: s.payload, w: s.w, h: s.h, ai: true }, w: s.w, h: s.h };
    }
    case "note": {
      const fontPx = item.style === "heading" ? NOTE.headingPx : NOTE.textPx;
      const l = layoutHandwriting(item.text, { fontPx, maxWidth: NOTE.maxWidth, seed });
      // Same box HandwritingText draws into (it pads by one font size wide, 0.3 tall).
      const w = Math.ceil(l.width + fontPx), h = Math.ceil(l.height + fontPx * 0.3);
      return { type: SHAPE_TYPES.hand, props: { text: item.text, w, h, fontPx, fontUrl: "", ai: true, seed }, w, h };
    }
  }
}

const isAi = (s: TLShape) => (s.meta as Record<string, unknown>)?.origin === "ai";

export class TldrawBoardPort implements BoardPort {
  constructor(private readonly editor: Editor, private readonly camera: CameraFollow | null, private readonly now: () => number = Date.now) {}

  private aiShapes(): TLShape[] {
    return this.editor
      .getCurrentPageShapes()
      .filter(isAi)
      .sort((a, b) => Number(a.meta.appear_at ?? 0) - Number(b.meta.appear_at ?? 0));
  }

  private rect(s: TLShape): Rect | null {
    const b = this.editor.getShapePageBounds(s);
    return b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null;
  }

  items(): BoardItem[] {
    return this.aiShapes().map((s) => ({ id: s.id, kind: s.meta.ai_kind as BoardItem["kind"], title: String(s.meta.title ?? ""), ...(s.meta.heading ? { heading: true } : {}), ...(s.meta.ai_key ? { key: String(s.meta.ai_key) } : {}) }));
  }

  private slot(w: number, h: number): Rect {
    const rects = (xs: TLShape[]) => xs.map((s) => this.rect(s)).filter((r): r is Rect => r !== null);
    return nextSlot(rects(this.aiShapes()), rects(this.editor.getCurrentPageShapes()), { w, h });
  }

  slotFor(item: Item): Rect {
    const b = buildShape(item, "preview");
    return this.slot(b?.w ?? 320, b?.h ?? 220);
  }

  create(item: Item): string | null {
    const id = createShapeId();
    const b = buildShape(item, id);
    if (!b) return null;
    const at = this.slot(b.w, b.h);
    const kind = item.kind === "formula" && b.type === SHAPE_TYPES.hand ? "note" : item.kind;
    this.editor.createShape({ id, type: b.type, x: at.x, y: at.y, props: b.props, meta: { origin: "ai", ai_kind: kind, title: itemTitle(item), ai_key: itemKey(item), appear_at: this.now(), ...(item.kind === "note" && item.style === "heading" ? { heading: true } : {}) } } as TLShapePartial);
    return id;
  }

  focus(at: Rect) {
    this.camera?.follow(at);
  }

  /** One camera move that frames all of them, so a formula drawn with a diagram is not left off screen. */
  reveal(ids: string[]) {
    const rects = ids.map((id) => this.editor.getShape(id as TLShapeId)).filter((s): s is TLShape => !!s).map((s) => this.rect(s)).filter((r): r is Rect => r !== null);
    if (rects.length === 0) return;
    const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
    this.focus({ x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y });
  }

  remove(id: string): boolean {
    const shape = this.editor.getShape(id as TLShapeId);
    if (!shape) return false;
    this.editor.deleteShape(shape.id);
    return true;
  }
}
