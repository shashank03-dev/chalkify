"use client";
// BoardPort on tldraw: turns a decided Item into a chalk shape, places it in reading order,
// stamps `appear_at` (drives the draw-in) and frames it with the camera.
import { createShapeId, type Editor, type TLShape, type TLShapeId, type TLShapePartial } from "tldraw";
import type { Rect } from "@contracts/types";
import { layoutHandwriting } from "@/canvas/handwriting/handwriting";
import { SHAPE_TYPES, shapeForAction } from "@/canvas/shapes/mapping";
import { placeFormula, toFormulaShape } from "@/layout/formula";
import { texHasError } from "@/layout/mathjax";
import { boilMarkup, MOTION } from "@/canvas/animation/motion";
import { sketchPath, toneHex, type Tone } from "@/library/design";
import { renderDoodle } from "@/library/doodles";
import { renderShape } from "@/library/shapes";
import { layoutFreeform } from "@/library/miss";
import { registry } from "@/library/registry";
import { CAMERA, easeInOutCubic, type CameraFollow } from "./camera";
import { nextSlot } from "./place";
import type { BoardPort, Removed } from "./session";
import { itemKey, itemTitle, PARTS_MAX, type BoardItem, type Item, type Target } from "./types";

export const NOTE = { headingPx: 64, textPx: 36, maxWidth: 900 } as const;
const FORMULA_FRAME = { x: 0, y: 0, w: 4000, h: 4000, minFontPx: 24 };

/** A named part with its box relative to the shape's top-left at creation size (when known without the DOM). */
export interface BuiltPart {
  id: string;
  label: string;
  bbox?: Rect;
}

interface Built {
  type: string;
  props: Record<string, unknown>;
  w: number;
  h: number;
  parts?: BuiltPart[];
  /** Meaning colour of the whole drawing, kept in shape meta (the shapes read it for their ink). */
  tone?: Tone;
}

export const HIGHLIGHT = { ms: 6000, padPx: 18, color: "#E5484D", stroke: 5 } as const;

const humanize = (id: string) => id.replace(/[_-]+/g, " ").trim();

/** Parts of a component: the ids its renderer gives each piece ("root", "node_3", "force_gravity"). */
function componentParts(component: string, version: string, params: Record<string, unknown>): BuiltPart[] {
  let ids: string[] = [];
  try {
    ids = registry.get(component, version)!.render(params).map((p) => p.id); // validated before this runs
  } catch {
    ids = [];
  }
  return [...new Set(ids)].map((id) => ({ id, label: humanize(id) }));
}

/**
 * A hand-drawn ring around `r`, like a teacher circling something: a loop that overshoots its start.
 * Returns a full <svg> for the freeform shape and its page position.
 */
export function ringShape(r: Rect): { x: number; y: number; w: number; h: number; svg: string } {
  const pad = HIGHLIGHT.padPx, w = r.w + pad * 4, h = r.h + pad * 4;
  const cx = w / 2, cy = h / 2, rx = r.w / 2 + pad * 1.4, ry = r.h / 2 + pad * 1.4;
  const pts: string[] = [];
  for (let i = 0; i <= 26; i++) {
    const a = -Math.PI * 0.6 + (i / 24) * Math.PI * 2; // a little more than one turn
    const k = 1 + 0.06 * Math.sin(i * 1.3); // uneven, as by hand
    pts.push(`${(cx + Math.cos(a) * rx * k).toFixed(1)} ${(cy + Math.sin(a) * ry * k).toFixed(1)}`);
  }
  const ring = sketchPath(`M${pts.join(" L")}`, HIGHLIGHT.stroke, { stroke: HIGHLIGHT.color });
  return { x: r.x - pad * 2, y: r.y - pad * 2, w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${ring}</svg>` };
}

/** Shape type + props + size for an item, or null when it cannot be drawn. Pure: no editor needed. */
export function buildShape(item: Item, seed: string): Built | null {
  switch (item.kind) {
    case "component":
    case "diagram": {
      const action = item.kind === "component"
        ? { type: "create" as const, shape_id: seed, ref: { component: item.component, version: item.version, params: item.params }, segment_id: "voice" }
        : { type: "create" as const, shape_id: seed, ref: null, freeform: { nodes: item.nodes.map(({ id, label, icon, color }) => ({ id, label, ...(icon ? { icon } : {}), ...(toneHex(color) ? { color: toneHex(color)! } : {}) })), edges: item.edges }, segment_id: "voice" };
      const spec = shapeForAction(action, "ai");
      if (!spec) return null;
      const parts = item.kind === "component"
        ? componentParts(item.component, item.version, item.params)
        : layoutFreeform({ nodes: item.nodes, edges: item.edges }).nodes.map((n) => ({ id: n.id, label: n.label, bbox: { x: n.x, y: n.y, w: n.w, h: n.h } }));
      return { type: spec.type, props: spec.props, w: spec.props.w, h: spec.props.h, parts, ...(item.kind === "diagram" && item.color ? { tone: item.color } : {}) };
    }
    case "formula": {
      const p = placeFormula({ tex: item.tex, variables: item.variables }, { bounds: [], lastStroke: { x: 0, y: 0 }, safeFrame: FORMULA_FRAME });
      // Broken TeX would show MathJax's red error box on the board: write the formula's name instead.
      if (texHasError(p.formula.svg)) return buildShape({ kind: "note", style: "text", text: item.title, ...(item.color ? { color: item.color } : {}) }, seed);
      const s = toFormulaShape(p);
      const cards = (JSON.parse(s.payload) as { cards: { symbol: string; meaning: string; x: number; y: number; w: number; h: number }[] }).cards;
      const parts = cards.map((c, i) => ({ id: `v${i + 1}`, label: `${c.symbol}: ${c.meaning}`, bbox: { x: c.x, y: c.y, w: c.w, h: c.h } }));
      return { type: SHAPE_TYPES.formula, props: { payload: s.payload, w: s.w, h: s.h, ai: true }, w: s.w, h: s.h, parts, ...(item.color ? { tone: item.color } : {}) };
    }
    case "note": {
      const fontPx = item.style === "heading" ? NOTE.headingPx : NOTE.textPx;
      const l = layoutHandwriting(item.text, { fontPx, maxWidth: NOTE.maxWidth, seed });
      // Same box HandwritingText draws into (it pads by one font size wide, 0.3 tall).
      const w = Math.ceil(l.width + fontPx), h = Math.ceil(l.height + fontPx * 0.3);
      return { type: SHAPE_TYPES.hand, props: { text: item.text, w, h, fontPx, fontUrl: "", ai: true, seed }, w, h, ...(item.color ? { tone: item.color } : {}) };
    }
    case "doodle": {
      // Labelled, with the 3 seeded boil variants; size and part boxes are the same in every variant.
      const v = Array.from({ length: MOTION.boilVariants }, (_, i) => renderDoodle(item.doodle, { seed, variant: i, labels: true }));
      const d = v[0];
      if (!d) return null;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${d.w}" height="${d.h}" viewBox="0 0 ${d.w} ${d.h}" aria-label="${item.title.replace(/[<>&"]/g, "")}">${boilMarkup(v.map((x) => x!.svg))}</svg>`;
      return { type: SHAPE_TYPES.freeform, props: { svg, w: d.w, h: d.h, ai: true }, w: d.w, h: d.h, parts: d.parts.map(({ id, label, bbox }) => ({ id, label, bbox })) };
    }
    case "shape": {
      const s = renderShape(item.shape, item.label);
      return { type: SHAPE_TYPES.freeform, props: { svg: s.svg, w: s.w, h: s.h, ai: true }, w: s.w, h: s.h, ...(item.color ? { tone: item.color } : {}) };
    }
  }
}

const isAi = (s: TLShape) => (s.meta as Record<string, unknown>)?.origin === "ai";
const isHighlight = (s: TLShape) => (s.meta as Record<string, unknown>)?.origin === "highlight";

interface Snapshot extends Removed {
  records: TLShape[];
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export interface PortDeps {
  now?: () => number;
  reducedMotion?: () => boolean;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
  /** Screen box of a part's DOM node (components know their parts only by id, not by position). */
  partScreenRect?: (shapeId: string, part: string) => Rect | null;
}

/** Looks a part up in the rendered shape: the visible `[data-part]` group (hidden boil variants measure 0×0). */
export function domPartRect(shapeId: string, part: string): Rect | null {
  const root = document.querySelector(`[data-shape-id="${CSS.escape(shapeId)}"]`);
  for (const el of root?.querySelectorAll(`[data-part="${CSS.escape(part)}"]`) ?? []) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return { x: r.left, y: r.top, w: r.width, h: r.height };
  }
  return null;
}

export class TldrawBoardPort implements BoardPort {
  private readonly now: () => number;
  private readonly views: { x: number; y: number; z: number }[] = [];
  private ring: { id: TLShapeId; timer: unknown } | null = null;

  constructor(private readonly editor: Editor, private readonly follow: CameraFollow | null, private readonly d: PortDeps = {}) {
    this.now = d.now ?? Date.now;
  }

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
    const view = this.editor.getViewportPageBounds();
    return this.aiShapes().map((s) => {
      const parts = (s.meta.parts as BuiltPart[] | undefined)?.slice(0, PARTS_MAX).map(({ id, label }) => ({ id, label }));
      const r = this.rect(s);
      return {
        id: s.id, kind: s.meta.ai_kind as BoardItem["kind"], title: String(s.meta.title ?? ""),
        ...(s.meta.heading ? { heading: true } : {}), ...(s.meta.ai_key ? { key: String(s.meta.ai_key) } : {}),
        ...(parts?.length ? { parts } : {}), inView: !!r && overlaps(r, { x: view.x, y: view.y, w: view.w, h: view.h }),
      };
    });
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
    const meta = {
      origin: "ai", ai_kind: kind, title: itemTitle(item), ai_key: itemKey(item), appear_at: this.now(), base_w: b.w,
      ...(item.kind === "note" && item.style === "heading" ? { heading: true } : {}), ...(b.parts?.length ? { parts: b.parts } : {}), ...(b.tone ? { tone: b.tone } : {}),
    };
    this.editor.createShape({ id, type: b.type, x: at.x, y: at.y, props: b.props, meta } as unknown as TLShapePartial);
    return id;
  }

  focus(at: Rect) {
    this.follow?.follow(at);
  }

  /** One camera move that frames all of them, so a formula drawn with a diagram is not left off screen. */
  reveal(ids: string[]) {
    const rects = ids.map((id) => this.editor.getShape(id as TLShapeId)).filter((s): s is TLShape => !!s).map((s) => this.rect(s)).filter((r): r is Rect => r !== null);
    if (rects.length === 0) return;
    const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
    this.focus({ x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y });
  }

  private take(shapes: TLShape[]): Snapshot | null {
    if (!shapes.length) return null;
    this.editor.deleteShapes(shapes.map((s) => s.id));
    return { ids: shapes.map((s) => s.id), records: shapes };
  }

  remove(ids: string[]): Removed | null {
    return this.take(ids.map((id) => this.editor.getShape(id as TLShapeId)).filter((s): s is TLShape => !!s));
  }

  clear(): Removed | null {
    this.unring();
    return this.take(this.editor.getCurrentPageShapes().filter((s) => !isHighlight(s)));
  }

  /** Recreated with their old `appear_at`, so they come back drawn, without replaying the draw-in. */
  restore(r: Removed) {
    this.editor.createShapes((r as Snapshot).records.filter((s) => !this.editor.getShape(s.id)) as TLShapePartial[]);
  }

  private anim() {
    return { animation: { duration: this.d.reducedMotion?.() ? 0 : CAMERA.durationMs, easing: easeInOutCubic } };
  }

  private remember() {
    const c = this.editor.getCamera();
    this.views.push({ x: c.x, y: c.y, z: c.z });
    if (this.views.length > 20) this.views.shift();
  }

  camera(op: "zoom_in" | "zoom_out" | "zoom_fit" | "back"): boolean {
    if (op === "back") {
      const v = this.views.pop();
      if (!v) return false;
      this.editor.setCamera(v, this.anim());
      return true;
    }
    this.remember();
    if (op === "zoom_in") this.editor.zoomIn(undefined, this.anim());
    else if (op === "zoom_out") this.editor.zoomOut(undefined, this.anim());
    else this.editor.zoomToFit(this.anim());
    return true;
  }

  /** Page box of a drawing, or of one of its parts: stored box (diagrams, formulas), else measured in the DOM. */
  targetRect(t: Target): Rect | null {
    const shape = this.editor.getShape(t.id as TLShapeId);
    const b = shape && this.rect(shape);
    if (!shape || !b) return null;
    if (!t.part) return b;
    const part = (shape.meta.parts as BuiltPart[] | undefined)?.find((p) => p.id === t.part);
    if (part?.bbox) {
      const k = b.w / (Number(shape.meta.base_w) || b.w);
      return { x: b.x + part.bbox.x * k, y: b.y + part.bbox.y * k, w: part.bbox.w * k, h: part.bbox.h * k };
    }
    const sr = (this.d.partScreenRect ?? domPartRect)(t.id, t.part);
    if (!sr) return b; // off screen or not rendered: the whole drawing is the best we can show
    const a = this.editor.screenToPage({ x: sr.x, y: sr.y }), z = this.editor.screenToPage({ x: sr.x + sr.w, y: sr.y + sr.h });
    return { x: a.x, y: a.y, w: z.x - a.x, h: z.y - a.y };
  }

  zoomTo(t: Target): boolean {
    const r = this.targetRect(t);
    if (!r) return false;
    this.remember();
    this.follow?.show(r, t.part ? CAMERA.partMaxZoom : CAMERA.maxZoom);
    return true;
  }

  private unring() {
    if (!this.ring) return;
    (this.d.clearTimeout ?? clearTimeout)(this.ring.timer as ReturnType<typeof setTimeout>);
    // The ring is locked (so the teacher can't grab it), and tldraw skips locked shapes unless told otherwise.
    if (this.editor.getShape(this.ring.id)) this.editor.run(() => this.editor.deleteShape(this.ring!.id), { history: "ignore", ignoreShapeLock: true });
    this.ring = null;
  }

  highlight(t: Target): boolean {
    const r = this.targetRect(t);
    if (!r) return false;
    this.unring();
    const g = ringShape(r);
    const id = createShapeId();
    // Not part of the lesson: kept out of undo, out of the AI items, and gone after a few seconds.
    this.editor.run(() => this.editor.createShape({ id, type: SHAPE_TYPES.freeform, x: g.x, y: g.y, isLocked: true, props: { svg: g.svg, w: g.w, h: g.h, ai: true }, meta: { origin: "highlight", appear_at: this.now() } } as TLShapePartial), { history: "ignore" });
    this.ring = { id, timer: (this.d.setTimeout ?? setTimeout)(() => this.unring(), HIGHLIGHT.ms) };
    const view = this.editor.getViewportPageBounds();
    if (!overlaps(r, { x: view.x, y: view.y, w: view.w, h: view.h })) this.zoomTo(t);
    return true;
  }

  scale(t: Target, factor: number): boolean {
    const shape = this.editor.getShape(t.id as TLShapeId);
    const b = shape && this.rect(shape);
    if (!shape || !b) return false;
    if (shape.type === SHAPE_TYPES.hand) {
      // A box resize only re-wraps handwriting; "bigger" means bigger letters, so scale the pen size too.
      const p = shape.props as unknown as { fontPx: number; w: number; h: number };
      const w = p.w * factor, h = p.h * factor;
      this.editor.updateShape({ id: shape.id, type: shape.type, x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, props: { fontPx: p.fontPx * factor, w, h } } as TLShapePartial);
      return true;
    }
    this.editor.resizeShape(shape.id, { x: factor, y: factor }, { scaleOrigin: { x: b.x + b.w / 2, y: b.y + b.h / 2 } });
    return true;
  }
}
