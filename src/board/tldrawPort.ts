"use client";
// BoardPort on tldraw: turns the AI's steps into chalk shapes and edits. Places drawings in reading order or
// relative to another ("inside the circle"), grows diagrams, connects drawings, moves/resizes/recolours/relabels,
// plays motion, stamps `appear_at` (drives the draw-in) and frames it all with the camera.
// A drawing placed inside or around another is joined to it (meta.joined): the board lists them as one drawing,
// and removing, moving or resizing the anchor takes the joined ones along.
import { createShapeId, type Editor, type TLShape, type TLShapeId, type TLShapePartial } from "tldraw";
import type { Rect } from "@contracts/types";
import { layoutHandwriting } from "@/canvas/handwriting/handwriting";
import { SHAPE_TYPES, shapeForAction } from "@/canvas/shapes/mapping";
import { placeFormula, toFormulaShape } from "@/layout/formula";
import { texHasError } from "@/layout/mathjax";
import { boilMarkup, MOTION } from "@/canvas/animation/motion";
import { flowSvg, MOVES, moveTiming, WIGGLE, type FlowEdge } from "@/canvas/animation/meaning";
import { sketchPath, toneHex, type Tone } from "@/library/design";
import { renderDoodle } from "@/library/doodles";
import { renderDoodleData } from "@/library/doodles/engine";
import { renderShape, type ShapeKind } from "@/library/shapes";
import { correctionSvg } from "@/library/correction";
import { codeLayout, codeParts } from "@/library/code";
import { cleanTrace, controlRun, readCode, readRun, type CodeData, type RunControl, type Trace } from "./trace";
import { openingLookOf, openingProps, openingSvg, type OpeningLook } from "@/demo/opening";
import { teamSvg, type TeamDrawing } from "@/demo/team";
import { recapPicPart, recapSvg } from "@/demo/closing";
import { edgePart, layoutFreeform } from "@/library/miss";
import { registry } from "@/library/registry";
import { CAMERA, easeInOutCubic, type CameraFollow } from "./camera";
import { CLEAN, nextSlot, takeScale } from "./place";
import { arrowRoom, COMPOSE, connector, growDiagram, noteMark, OR_LINK, orLink, placeRect, spotPoint, type Spot } from "./compose";
import { PLAN, type DiagramEdge, type DiagramNode, type Motion } from "./plan";
import type { BoardPort, PortChange, PortPlacement, Removed, ShapeMark } from "./session";
import { connectKey, INK_WHERE, itemKey, itemTitle, LINKS_MAX, normText, PARTS_MAX, SENT, type BoardItem, type InkItem, type Item, type Target } from "./types";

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
  /** Its parts' written labels (doodles and sketches), at its own size: an annotation keeps clear of them. */
  labels?: Rect[];
  /** What it was drawn from, so it can grow (add_to) or be relabelled later: diagrams and shapes. */
  source?: Source;
  /** Arrow paths in the shape's own coordinates at creation size (the flow motion travels them). */
  edges?: FlowEdge[];
}

/** Stored in meta.source. */
export type Source =
  | { kind: "diagram"; title: string; nodes: DiagramNode[]; edges: DiagramEdge[]; color?: Tone }
  | { kind: "shape"; shape: ShapeKind; label?: string }
  | { kind: "team"; team: TeamDrawing };

export const HIGHLIGHT = { ms: 6000, padPx: 18, color: "#E5484D", stroke: 5 } as const;
/** Background motion in a demo: how long a mention ring stays (short: it only says "this one"). */
export const AMBIENT = { ringMs: 1800 } as const;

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
export function ringShape(r: Rect, color: string = HIGHLIGHT.color): { x: number; y: number; w: number; h: number; svg: string } {
  const pad = HIGHLIGHT.padPx, w = r.w + pad * 4, h = r.h + pad * 4;
  const cx = w / 2, cy = h / 2, rx = r.w / 2 + pad * 1.4, ry = r.h / 2 + pad * 1.4;
  const pts: string[] = [];
  for (let i = 0; i <= 26; i++) {
    const a = -Math.PI * 0.6 + (i / 24) * Math.PI * 2; // a little more than one turn
    const k = 1 + 0.06 * Math.sin(i * 1.3); // uneven, as by hand
    pts.push(`${(cx + Math.cos(a) * rx * k).toFixed(1)} ${(cy + Math.sin(a) * ry * k).toFixed(1)}`);
  }
  const ring = sketchPath(`M${pts.join(" L")}`, HIGHLIGHT.stroke, { stroke: color });
  return { x: r.x - pad * 2, y: r.y - pad * 2, w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${ring}</svg>` };
}

/** Shape type + props + size for an item, or null when it cannot be drawn. Pure: no editor needed. */
export function buildShape(item: Item, seed: string): Built | null {
  switch (item.kind) {
    case "component":
    case "diagram": {
      const action = item.kind === "component"
        ? { type: "create" as const, shape_id: seed, ref: { component: item.component, version: item.version, params: item.params }, segment_id: "voice" }
        : { type: "create" as const, shape_id: seed, ref: null, freeform: { nodes: item.nodes.map(({ id, label, icon, color, group }) => ({ id, label, ...(icon ? { icon } : {}), ...(toneHex(color) ? { color: toneHex(color)! } : {}), ...(group ? { group } : {}) })), edges: item.edges }, segment_id: "voice" };
      const spec = shapeForAction(action, "ai");
      if (!spec) return null;
      if (item.kind === "component") return { type: spec.type, props: spec.props, w: spec.props.w, h: spec.props.h, parts: componentParts(item.component, item.version, item.params) };
      const l = layoutFreeform({ nodes: item.nodes, edges: item.edges });
      const parts = l.nodes.map((n) => ({ id: n.id, label: n.label, bbox: { x: n.x, y: n.y, w: n.w, h: n.h } }));
      const source: Source = { kind: "diagram", title: item.title, nodes: item.nodes, edges: item.edges, ...(item.color ? { color: item.color } : {}) };
      return { type: spec.type, props: spec.props, w: spec.props.w, h: spec.props.h, parts, source, edges: l.edges.map((e) => ({ from: e.from, to: e.to, points: e.points })), ...(item.color ? { tone: item.color } : {}) };
    }
    case "formula": {
      let p: ReturnType<typeof placeFormula> | null = null;
      try {
        p = placeFormula({ tex: item.tex, variables: item.variables }, { bounds: [], lastStroke: { x: 0, y: 0 }, safeFrame: FORMULA_FRAME });
      } catch {
        p = null; // TeX that may not be rendered (links, styles) or that MathJax could not draw
      }
      // Broken or refused TeX would show MathJax's red error box (or worse) on the board: write the formula's name instead.
      if (!p || texHasError(p.formula.svg)) return buildShape({ kind: "note", style: "text", text: item.title, ...(item.color ? { color: item.color } : {}) }, seed);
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
    case "sketch": {
      // The AI's own drawing: the doodle engine, so it draws on and boils like the library's doodles.
      const v = Array.from({ length: MOTION.boilVariants }, (_, i) => renderDoodleData(item.sketch, { seed, variant: i, labels: true }));
      const d = v[0]!;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${d.w}" height="${d.h}" viewBox="0 0 ${d.w} ${d.h}" aria-label="${item.title.replace(/[<>&"]/g, "")}">${boilMarkup(v.map((x) => x.svg))}</svg>`;
      return { type: SHAPE_TYPES.freeform, props: { svg, w: d.w, h: d.h, ai: true }, w: d.w, h: d.h, parts: d.parts.map(({ id, label, bbox }) => ({ id, label, bbox })), labels: d.labels };
    }
    case "doodle": {
      // Labelled, with the 3 seeded boil variants; size and part boxes are the same in every variant.
      const v = Array.from({ length: MOTION.boilVariants }, (_, i) => renderDoodle(item.doodle, { seed, variant: i, labels: true }));
      const d = v[0];
      if (!d) return null;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${d.w}" height="${d.h}" viewBox="0 0 ${d.w} ${d.h}" aria-label="${item.title.replace(/[<>&"]/g, "")}">${boilMarkup(v.map((x) => x!.svg))}</svg>`;
      return { type: SHAPE_TYPES.freeform, props: { svg, w: d.w, h: d.h, ai: true }, w: d.w, h: d.h, parts: d.parts.map(({ id, label, bbox }) => ({ id, label, bbox })), labels: d.labels };
    }
    case "team": {
      const t = teamSvg(item.team, seed);
      return { type: SHAPE_TYPES.freeform, props: { svg: t.svg, w: t.w, h: t.h, ai: true }, w: t.w, h: t.h, parts: t.parts, source: { kind: "team", team: item.team } };
    }
    case "recap": {
      const r = recapSvg(item.titles, []);
      return { type: SHAPE_TYPES.freeform, props: { svg: r.svg, w: r.w, h: r.h, ai: true }, w: r.w, h: r.h, parts: r.parts };
    }
    case "closing":
    case "opening": {
      const o = openingSvg(item.look, seed);
      return { type: SHAPE_TYPES.opening, props: openingProps(item.look, seed, o.w, o.h), w: o.w, h: o.h };
    }
    case "correction": {
      const c = correctionSvg(item.wrong, item.right);
      return { type: SHAPE_TYPES.freeform, props: { svg: c.svg, w: c.w, h: c.h, ai: true }, w: c.w, h: c.h };
    }
    case "code": {
      // The program as data: the shape draws each frame of it (a run steps through it), see ChalkShapes.
      const data: CodeData = { title: item.title, language: item.language, lines: item.lines, notes: item.notes };
      const l = codeLayout(data);
      return { type: SHAPE_TYPES.code, props: { payload: JSON.stringify(data), w: l.w, h: l.h, ai: true }, w: l.w, h: l.h, parts: codeParts(data) };
    }
    case "shape": {
      const s = renderShape(item.shape, item.label);
      const source: Source = { kind: "shape", shape: item.shape, ...(item.label ? { label: item.label } : {}) };
      return { type: SHAPE_TYPES.freeform, props: { svg: s.svg, w: s.w, h: s.h, ai: true }, w: s.w, h: s.h, source, ...(item.color ? { tone: item.color } : {}) };
    }
  }
}

const isAi = (s: TLShape) => (s.meta as Record<string, unknown>)?.origin === "ai";
const isHighlight = (s: TLShape) => (s.meta as Record<string, unknown>)?.origin === "highlight";
const isMotion = (s: TLShape) => (s.meta as Record<string, unknown>)?.origin === "motion";
/** An annotation (annotate): what it labels, its words, where on it, and its label's box relative to the shape. */
interface NoteMeta { on: Target; label: string; spot?: Spot; box: Rect }
const noteOf = (s: TLShape) => (s.meta as Record<string, unknown>)?.note as NoteMeta | undefined;
/** Repeat key of an annotation: the same words on the same drawing. */
export const noteKey = (on: Target, label: string) => `note:${on.id}:${normText(label)}`;
/** Board order: when it was first drawn (a relabelled note draws in again, but keeps its place). */
const order = (s: TLShape) => Number(s.meta.order_at ?? s.meta.appear_at ?? 0);

/** Which way a drawing placed beside, above or below another pushes what it lands on. */
type Away = "down" | "up" | "left" | "right";
const AWAY = { below: "down", above: "up", left_of: "left", right_of: "right" } as const;

/** "make it bigger / smaller" scale factor. */
export const SCALE_BY = 1.5;

/** The rendered body of a shape (what motion moves), or null when it is not on screen. */
export function domShapeElement(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-shape-id="${CSS.escape(id)}"] .tl-html-container > *`);
}

interface Snapshot extends Removed {
  records: TLShape[];
  /**
   * Set by trim: the same drawings right after the step (null: the step removed it). Undo then reverts only what
   * the step changed and nobody changed since (a drawing the teacher dragged keeps its place, one they erased stays
   * gone), and brings back what the step removed.
   */
  after?: (TLShape | null)[];
}

const noGrow = (meta: TLShape["meta"]) => Object.fromEntries(Object.entries(meta).filter(([k]) => k !== "grow"));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * `live` with the step taken back: each field (position as one, each prop, each meta key) goes back to `before` if
 * it is still as the step left it (`after`); a field changed since keeps its new value.
 */
function revert(before: TLShape, after: TLShape, live: TLShape): TLShape {
  type Rec = Record<string, unknown>;
  const back = (to: Rec, b: Rec, a: Rec, l: Rec, keys: string[]) => {
    for (const k of new Set(keys)) {
      if (!same(a[k], l[k])) continue;
      if (k in b) to[k] = b[k];
      else delete to[k];
    }
  };
  const out = { ...live, props: { ...live.props }, meta: noGrow(live.meta) } as unknown as Rec;
  if (same([after.x, after.y], [live.x, live.y])) Object.assign(out, { x: before.x, y: before.y });
  const top = (r: TLShape) => Object.keys(r).filter((k) => !["x", "y", "props", "meta"].includes(k));
  back(out, before as unknown as Rec, after as unknown as Rec, live as unknown as Rec, [...top(before), ...top(after)]);
  back(out.props as Rec, before.props as Rec, after.props as Rec, live.props as Rec, [...Object.keys(before.props), ...Object.keys(after.props)]);
  back(out.meta as Rec, noGrow(before.meta), noGrow(after.meta), noGrow(live.meta), [...Object.keys(before.meta), ...Object.keys(after.meta)]);
  return out as unknown as TLShape;
}

/** Hand strokes closer than this belong to the same piece of ink (letters of a word, parts of a sketch). */
const INK_GAP = 24;
const bounds = (rs: Rect[]): Rect => {
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
};
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export interface PortDeps {
  now?: () => number;
  reducedMotion?: () => boolean;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
  /** Screen box of a part's DOM node (components know their parts only by id, not by position). */
  partScreenRect?: (shapeId: string, part: string) => Rect | null;
  /** The rendered body of a shape, for motion (default: looked up in the DOM). */
  shapeElement?: (shapeId: string) => HTMLElement | null;
  /** A motion played on the page itself, not in the store (Playback records it): a move, or a part's wiggle. */
  onMotion?: (e: { id: string; motion: string; part?: string }) => void;
  /** Screen px hidden on the right by the side panel: that strip is not "in view" (the camera frames around it). */
  cover?: () => number;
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
    // A pointing ring or flow dot outlives its timer when the page reloads (the board is saved): nothing else
    // would ever remove it, and it is locked, so the teacher can't either.
    const stale = editor.getCurrentPageShapes().filter((s) => isHighlight(s) || isMotion(s)).map((s) => s.id);
    if (stale.length) editor.run(() => editor.deleteShapes(stale), { history: "ignore", ignoreShapeLock: true });
    this.offHand = editor.sideEffects.registerAfterChangeHandler("shape", (prev, next) => this.onHandChange(prev, next));
    this.offDelete = editor.sideEffects.registerAfterDeleteHandler("shape", (gone) => this.onDelete(gone));
    editor.on("event", this.onPointer);
  }
  private readonly offHand: () => void;
  private readonly offDelete: () => void;

  /**
   * A drawing erased by hand: the dashed "or" link to its second take goes with it (the take stays). When the board
   * erases one, the link is taken in the same step already (withJoined).
   */
  private onDelete(gone: TLShape) {
    // Its labels go too: a label pointing at nothing would be wrong.
    const links = this.aiShapes().filter((a) => (a.meta.style === "or" && (a.meta.ends as Target[] | undefined)?.some((e) => e.id === gone.id)) || noteOf(a)?.on.id === gone.id);
    if (links.length) this.editor.deleteShapes(links.map((a) => a.id));
  }

  private aiShapes(): TLShape[] {
    return this.editor
      .getCurrentPageShapes()
      .filter(isAi)
      .sort((a, b) => order(a) - order(b));
  }

  private rect(s: TLShape): Rect | null {
    const b = this.editor.getShapePageBounds(s);
    return b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null;
  }

  /** Drawings placed inside or around `id` (and inside or around those), oldest first. */
  private joinedTo(id: string): TLShape[] {
    const all = this.aiShapes(), out: TLShape[] = [], queue = [id];
    while (queue.length) {
      const at = queue.shift()!;
      for (const s of all) if (s.meta.joined === at && !out.includes(s)) { out.push(s); queue.push(s.id); }
    }
    return out;
  }

  /** The drawing a joined one belongs to (itself when it is not joined, or its anchor is gone). */
  private anchorOf(id: string): string {
    for (let at = id, i = 0; i < 20; i++) {
      const j = this.editor.getShape(at as TLShapeId)?.meta.joined as string | null | undefined;
      if (!j || !this.editor.getShape(j as TLShapeId)) return at;
      at = j;
    }
    return id;
  }

  /**
   * The teacher's own drawings that the AI may push aside: not locked, not a tldraw arrow (those follow what they
   * are bound to), and not inside a group (the group moves as one).
   */
  private pushable = (s: TLShape) => !isAi(s) && !isHighlight(s) && !isMotion(s) && !s.isLocked && s.type !== "arrow" && !String(s.parentId ?? "").startsWith("shape:");

  /**
   * The teacher drags or resizes an AI drawing by hand: what is placed inside or around it moves along (unless it
   * was dragged too), and arrows to and from it follow. Only during their own gesture: the board's moves already
   * take these along.
   */
  private onHandChange(prev: TLShape, next: TLShape) {
    if (!(this.editor.isIn("select.translating") || this.editor.isIn("select.resizing"))) return;
    // Their own ink dragged or resized: its labels follow.
    if (!isAi(next)) {
      for (const n of this.aiShapes()) if (noteOf(n)?.on.id === next.id) this.route(n);
      return;
    }
    if (next.meta.ends || noteOf(next)) return;
    const size = (s: TLShape) => [(s.props as { w?: number }).w, (s.props as { h?: number }).h];
    if (prev.x === next.x && prev.y === next.y && same(size(prev), size(next))) return;
    if (same(size(prev), size(next))) {
      // Each joined drawing keeps the offset it had when the gesture began. Absolute, not step by step: when tldraw
      // rolls a cancelled drag back (Escape), the drawing returns to its old offset instead of moving twice.
      const selected = new Set<string>(this.editor.getSelectedShapeIds());
      for (const m of this.joinedTo(next.id)) {
        if (selected.has(m.id)) continue; // dragged along by the gesture itself
        if (!this.carried.has(m.id)) this.carried.set(m.id, { x: m.x - prev.x, y: m.y - prev.y });
        const o = this.carried.get(m.id)!;
        if (m.x !== next.x + o.x || m.y !== next.y + o.y) this.editor.updateShape({ id: m.id, type: m.type, x: next.x + o.x, y: next.y + o.y } as TLShapePartial);
      }
    }
    for (const a of this.aiShapes()) if ((a.meta.ends as Target[] | undefined)?.some((e) => e.id === next.id) || (noteOf(a)?.on.id === next.id && !same(size(prev), size(next)))) this.route(a);
    // Dragged right out of the drawing it was placed in (and not along with it): a drawing of its own again.
    const anchor = this.isMember(next) ? this.editor.getShape(next.meta.joined as TLShapeId)! : null;
    if (anchor && !this.editor.getSelectedShapeIds().includes(anchor.id) && !overlaps(this.rect(next)!, this.rect(anchor)!)) {
      this.editor.updateShape({ id: next.id, type: next.type, meta: { ...next.meta, joined: null, relation: null } } as TLShapePartial);
    }
  }

  /** Offsets of joined drawings carried by the current hand gesture (reset when a new one starts). */
  private readonly carried = new Map<string, { x: number; y: number }>();
  /** Where a press on a shape began, so a click (not a drag) on a callback's copy can show its original. */
  private pressed: { id: string; x: number; y: number } | null = null;
  private readonly onPointer = (info: { name?: string; point?: { x: number; y: number } }) => {
    // tldraw sends pointer events from the canvas: the shape under the pointer is found by hit-testing.
    const under = () => (info.point ? this.editor.getShapeAtPoint(this.editor.screenToPage(info.point), { hitInside: true })?.id : undefined);
    if (info.name === "pointer_down") {
      this.carried.clear();
      const id = under();
      this.pressed = id && info.point ? { id, x: info.point.x, y: info.point.y } : null;
    }
    if (info.name !== "pointer_up" || !this.pressed) return;
    const p = this.pressed;
    this.pressed = null;
    if (!info.point || under() !== p.id || Math.hypot(info.point.x - p.x, info.point.y - p.y) > 4) return;
    const of = this.editor.getShape(p.id as TLShapeId)?.meta.copy_of;
    if (typeof of === "string" && this.editor.getShape(of as TLShapeId)) this.zoomTo({ id: of });
  };

  /** Stops following the teacher's hand (the board is closing). */
  dispose() {
    this.offHand();
    this.offDelete();
    this.editor.off("event", this.onPointer);
  }

  /** Joined drawings whose anchor is still on the board: listed as part of it, not on their own. */
  private isMember = (s: TLShape) => typeof s.meta.joined === "string" && !!this.editor.getShape(s.meta.joined as TLShapeId);

  /**
   * Every AI drawing, oldest first. One placed inside or around another is listed on its own line that says where
   * it sits ("square inside circle"), so it can be changed or erased alone; it has no repeat key (a plain square
   * drawn later is not a repeat of it).
   */
  items(): BoardItem[] {
    const view = this.view();
    const all = this.aiShapes();
    return all.filter((s) => !noteOf(s)).map((s) => {
      const parts = (s.meta.parts as BuiltPart[] | undefined)?.slice(0, PARTS_MAX).map(({ id, label }) => ({ id, label }));
      const notes = this.labelsOn([s.id], all);
      const src = s.meta.source as Source | undefined;
      const links = src?.kind === "diagram" ? src.edges.slice(0, LINKS_MAX).map(({ from, to }) => ({ from, to })) : [];
      const r = this.rect(s);
      const member = this.isMember(s);
      const title = (x: TLShape) => String(x.meta.title ?? "");
      return {
        id: s.id, kind: s.meta.ai_kind as BoardItem["kind"],
        title: member ? `${title(s)} ${String(s.meta.relation ?? "with")} ${title(this.editor.getShape(s.meta.joined as TLShapeId)!)}` : title(s),
        ...(s.meta.heading ? { heading: true } : {}), ...(s.meta.ai_key && !member ? { key: String(s.meta.ai_key) } : {}),
        ...(parts?.length ? { parts } : {}), ...(links.length ? { links } : {}), inView: !!r && overlaps(r, { x: view.x, y: view.y, w: view.w, h: view.h }),
        ...(typeof s.meta.take_of === "string" ? { takeOf: s.meta.take_of, take: Number(s.meta.take) } : {}), ...(typeof s.meta.copy_of === "string" ? { copyOf: s.meta.copy_of } : {}),
        ...(r ? { box: r } : {}), ...(s.meta.ends ? { ends: (s.meta.ends as unknown as Target[]).map((e) => e.id) as [string, string] } : {}),
        ...(notes.length ? { notes } : {}), ...(s.type === SHAPE_TYPES.code && this.codeOf({ id: s.id })?.trace ? { runs: true } : {}),
      };
    });
  }

  /** The words of the labels on these drawings (or strokes), oldest first. */
  private labelsOn(ids: string[], all = this.aiShapes()): string[] {
    const on = new Set(ids);
    return all.flatMap((n) => { const m = noteOf(n); return m && on.has(m.on.id) ? [m.label] : []; }).slice(0, SENT.notes);
  }

  /**
   * The speaker's own ink on screen, in pieces (strokes that touch), oldest first, the newest SENT.ink: each by one of
   * its strokes, where it is on screen, and the labels on it. Only annotate, point and zoom use these.
   */
  ink(): InkItem[] {
    const v = this.view(), all = this.editor.getCurrentPageShapes(), at = new Map(all.map((s, i) => [s.id as string, i]));
    const first = (g: TLShape[]) => Math.min(...g.map((s) => at.get(s.id)!));
    const third = (p: number, from: number, size: number) => (p < from + size / 3 ? 0 : p > from + (size * 2) / 3 ? 2 : 1);
    return this.inkPieces()
      .map((g) => ({ g, r: bounds(g.map((s) => this.rect(s)!)) }))
      .filter(({ r }) => overlaps(r, v))
      .sort((a, b) => first(a.g) - first(b.g))
      .slice(-SENT.ink)
      .map(({ g, r }) => {
        const id = g.slice().sort((a, b) => at.get(a.id)! - at.get(b.id)!)[0]!.id as string;
        const where = INK_WHERE[third(r.y + r.h / 2, v.y, v.h) * 3 + third(r.x + r.w / 2, v.x, v.w)]!;
        const notes = this.labelsOn(g.map((s) => s.id));
        return { id, where, ...(notes.length ? { notes } : {}) };
      });
  }

  /** The piece of the speaker's ink a stroke belongs to; null when `id` is not their ink. */
  private inkPiece(id: string): TLShape[] | null {
    const s = this.editor.getShape(id as TLShapeId);
    if (!s || !this.pushable(s)) return null;
    return this.inkPieces().find((g) => g.some((x) => x.id === s.id))!; // every stroke of theirs is in a piece
  }

  /**
   * Annotate: a short handwritten label outside a drawing (or the speaker's ink) and an arrow from it to the thing:
   * a part, a spot on it, or its middle. The label moves, resizes and goes with what it labels, keeps clear of the
   * other labels on it, and pushes aside what it lands on. Its id, or null when the target is gone.
   */
  annotate(t: Target, label: string, spot?: Spot): string | null {
    if (!this.targetRect(t)) return null;
    const ink = this.inkPiece(t.id), anchor = ink ? t.id : this.anchorOf(t.id);
    const before = ink ? bounds(ink.map((s) => this.rect(s)!)) : this.groupRect(anchor);
    const m = this.notePlace({ on: ink ? { id: t.id } : t, label, ...(spot ? { spot } : {}) }, null)!; // its target is there (checked above)
    const id = createShapeId();
    const meta = {
      origin: "ai", ai_kind: "shape", title: `${label} on ${this.nameOf(t) || "your drawing"}`, ai_key: noteKey(t, label), appear_at: this.now(), base_w: m.w, base_h: m.h,
      edges: [{ from: "a", to: "b", points: m.points }], joined: anchor, relation: "labels", note: { on: ink ? { id: t.id } : t, label, ...(spot ? { spot } : {}), box: m.box },
    };
    this.editor.createShape({ id, type: SHAPE_TYPES.freeform, x: m.x, y: m.y, props: { svg: m.svg, w: m.w, h: m.h, ai: true }, meta } as unknown as TLShapePartial);
    this.makeRoom(anchor, before);
    this.rewire();
    return id;
  }

  /**
   * Where an annotation goes now: beside what it labels (the drawing without its labels, or the ink piece), at the
   * spot on its target, clear of the drawing's other labels (all but `self`). Null when its target is gone.
   */
  private notePlace(n: Omit<NoteMeta, "box">, self: string | null): (ReturnType<typeof noteMark> & { box: Rect }) | null {
    const r = this.targetRect(n.on);
    if (!r) return null;
    const ink = this.inkPiece(n.on.id);
    const anchor = ink ? n.on.id : this.anchorOf(n.on.id);
    const body = ink ? bounds(ink.map((s) => this.rect(s)!)) : bounds([this.editor.getShape(anchor as TLShapeId)!, ...this.joinedTo(anchor).filter((x) => !noteOf(x))].map((x) => this.rect(x)!));
    const piece = new Set(ink?.map((s) => s.id as string));
    const mine = (o: NoteMeta) => (ink ? piece.has(o.on.id) : this.anchorOf(o.on.id) === anchor);
    const taken = this.aiShapes().flatMap((x) => {
      const o = noteOf(x);
      return o && x.id !== self && mine(o) ? [{ ...o.box, x: x.x + o.box.x, y: x.y + o.box.y }] : [];
    });
    // A drawing with labelled parts: its own labels are kept clear too, and a spot on the whole drawing is a spot on
    // its ink, not on its labels around it (seen in the audit: "ropes" pointed at the word "basket").
    const shape = ink ? null : this.editor.getShape(n.on.id as TLShapeId)!, at = shape && this.rect(shape)!;
    const k = shape ? at!.w / (Number(shape.meta.base_w) || at!.w) : 1;
    const scaled = (b: Rect) => ({ x: at!.x + b.x * k, y: at!.y + b.y * k, w: b.w * k, h: b.h * k });
    const own = ((shape?.meta.label_boxes as Rect[] | undefined) ?? []).map(scaled);
    const boxed = ((shape?.meta.parts as BuiltPart[] | undefined) ?? []).flatMap((p) => (p.bbox ? [{ id: p.id, r: scaled(p.bbox) }] : []));
    const point = spotPoint(!n.on.part && boxed.length ? bounds(boxed.map((p) => p.r)) : r, n.spot);
    // The other parts, not the one it points into: its arrow should not run across them.
    const inside = (b: Rect) => point.x >= b.x && point.x <= b.x + b.w && point.y >= b.y && point.y <= b.y + b.h;
    const others = boxed.filter((p) => p.id !== n.on.part && !inside(p.r)).map((p) => p.r);
    const m = noteMark(body, point, n.label, [...own, ...taken], others);
    return { ...m, box: { x: m.label.x - m.x, y: m.label.y - m.y, w: m.label.w, h: m.label.h } };
  }

  private slot(w: number, h: number): Rect {
    const rects = (xs: TLShape[]) => xs.map((s) => this.rect(s)).filter((r): r is Rect => r !== null);
    // Columns follow the drawings themselves: not what is inside them, and not the arrows between them.
    return nextSlot(rects(this.aiShapes().filter((s) => !this.isMember(s) && !s.meta.ends)), rects(this.editor.getCurrentPageShapes()), { w, h });
  }

  slotFor(item: Item): Rect {
    const b = buildShape(item, "preview");
    return this.slot(b?.w ?? 320, b?.h ?? 220);
  }

  /** Round drawings (a circle, a star, a doodle or sketch) have less room inside their box than a square or a diagram. */
  private isRound(s: TLShape | undefined): boolean {
    const src = s?.meta.source as Source | undefined;
    if (src?.kind === "shape") return ["circle", "ellipse", "diamond", "triangle", "hexagon", "star"].includes(src.shape);
    return s?.meta.ai_kind === "doodle" || s?.meta.ai_kind === "sketch";
  }

  /**
   * Where a second take of `of` goes: right of it (and of anything joined to it); below when that spot is taken and
   * below is free; right again when both are taken (what is there is pushed aside).
   */
  freeSide(of: Target, item: Item): "right_of" | "below" {
    return this.sideBy(of, buildShape(item, "preview") ?? { w: 320, h: 220 }, OR_LINK.room);
  }

  /** Right of `of` (and what is joined to it) when a drawing of `size` fits there, else below when that is free, else right. */
  private sideBy(of: Target, size: { w: number; h: number }, gap: number = COMPOSE.gap): "right_of" | "below" {
    const anchor = this.anchorOf(of.id), g = this.groupRect(anchor);
    const own = new Set([anchor, ...this.joinedTo(anchor).map((x) => x.id as string)]);
    const others = this.editor.getCurrentPageShapes().filter((x) => !own.has(x.id) && !isHighlight(x) && !isMotion(x) && !x.meta.ends).flatMap((x) => this.rect(x) ?? []);
    const free = (r: Rect) => !others.some((o) => overlaps(o, r));
    if (free(placeRect(size, g, "right_of", false, false, gap))) return "right_of";
    return free(placeRect(size, g, "below", false, false, gap)) ? "below" : "right_of";
  }

  /**
   * A small copy of a drawing for a callback: the same look at CLEAN.copyScale, beside `near` (right, else below), pushing
   * aside what it lands on. Marked copy_of; it joins nothing and is not a take. Its id, or null.
   */
  copy(of: Target, near: Target): string | null {
    const s = this.editor.getShape(of.id as TLShapeId), r = s && this.rect(s), n = this.targetRect(near);
    if (!s || !r || !n) return null;
    const k = CLEAN.copyScale, size = { w: r.w * k, h: r.h * k };
    const side = this.sideBy(near, size);
    const box = placeRect(size, this.groupRect(this.anchorOf(near.id)), side);
    const id = createShapeId();
    const { joined: _j, relation: _r, take_of: _t, take: _n, heading: _h, order_at: _o, grow: _g, morph: _m, ...meta } = s.meta as Record<string, unknown>;
    const props = this.scaledProps(s.type, s.props as Record<string, unknown>, r.w, r.h, k);
    this.editor.createShape({ id, type: s.type, x: box.x, y: box.y, props, meta: { ...meta, copy_of: s.id, ai_key: `copy:${String(s.meta.ai_key ?? s.id)}`, appear_at: this.now() } } as unknown as TLShapePartial);
    this.makeRoom(id, box, side === "below" ? "down" : "right");
    return id;
  }

  /**
   * A redraw (board-composition rule 10): `item` centred where `old` was, pushing aside only what it now covers; the
   * arrows that ended on `old` (or one of its parts) drawn again to it, with their words and style; then `old` and
   * what is joined to it removed. Null (and nothing changed) when `old` is gone or `item` can't be drawn.
   */
  replace(old: Target, item: Item): { id: string; links: string[]; removed: Removed } | null {
    const was = this.editor.getShape(old.id as TLShapeId), r = was && this.rect(was);
    if (!was || !r) return null;
    const arrows = this.aiShapes().filter((a) => (a.meta.ends as Target[] | undefined)?.some((e) => e.id === was.id)).map((a) => ({ ends: a.meta.ends as unknown as [Target, Target], label: a.meta.label as string | undefined, style: a.meta.style as "or" | undefined }));
    const id = this.create(item);
    if (!id) return null;
    const s = this.editor.getShape(id as TLShapeId)!, n = this.rect(s)!;
    this.editor.updateShape({ id: s.id, type: s.type, x: s.x + (r.x + r.w / 2) - (n.x + n.w / 2), y: s.y + (r.y + r.h / 2) - (n.y + n.h / 2) } as TLShapePartial);
    const removed = this.remove([was.id])!;
    this.makeRoom(id, this.rect(this.editor.getShape(id as TLShapeId)!)!);
    const to = (e: Target): Target => (e.id === was.id ? { id } : e);
    const links = arrows.flatMap((a) => this.connect(to(a.ends[0]), to(a.ends[1]), a.label, a.style) ?? []);
    return { id, links, removed };
  }

  /** The part of the board on screen and not under the side panel, in page coordinates. */
  view(): Rect {
    const v = this.editor.getViewportPageBounds(), px = this.d.cover?.() ?? 0, hidden = px > 0 ? px / this.editor.getZoomLevel() : 0;
    return { x: v.x, y: v.y, w: Math.max(0, v.w - hidden), h: v.h };
  }

  create(item: Item, at?: PortPlacement, mark?: ShapeMark): string | null {
    const id = createShapeId();
    const b = buildShape(item, id);
    if (!b) return null;
    let box: Rect = this.slot(b.w, b.h);
    let joined: string | undefined, group: Rect | undefined;
    if (at) {
      const of = this.targetRect(at.of);
      if (!of) return null;
      // A second take takes at most a quarter of the visible board (board-composition rule 6): placed at that size.
      const t = mark?.takeOf ? takeScale(b, this.view()) : 1, size = t === 1 ? b : { ...b, w: b.w * t, h: b.h * t };
      box = placeRect(size, this.besideRect(at.of, of, at.relation), at.relation, this.isRound(this.editor.getShape(at.of.id as TLShapeId)), item.kind === "shape" && this.isRound({ meta: { source: b.source } } as unknown as TLShape), mark?.takeOf ? OR_LINK.room : COMPOSE.gap);
      if (at.relation === "inside" || at.relation === "around") {
        joined = this.anchorOf(at.of.id);
        group = this.groupRect(joined);
      }
    }
    const kind = item.kind === "formula" && b.type === SHAPE_TYPES.hand ? "note" : item.kind;
    const meta = {
      origin: "ai", ai_kind: kind, title: itemTitle(item), ai_key: itemKey(item), appear_at: this.now(), base_w: b.w, base_h: b.h,
      ...(item.kind === "note" && item.style === "heading" ? { heading: true } : {}), ...(b.parts?.length ? { parts: b.parts } : {}), ...(b.tone ? { tone: b.tone } : {}),
      ...(b.source ? { source: b.source } : {}), ...(b.edges?.length ? { edges: b.edges } : {}), ...(joined ? { joined, relation: at!.relation } : {}),
      ...(b.labels?.length ? { label_boxes: b.labels } : {}),
      ...(mark?.takeOf ? { take_of: mark.takeOf, take: mark.take } : {}), ...(mark?.copyOf ? { copy_of: mark.copyOf } : {}),
    };
    const k = box.w / b.w;
    const props = Math.abs(k - 1) < 0.001 ? b.props : this.scaledProps(b.type, b.props, b.w, b.h, k);
    this.editor.createShape({ id, type: b.type, x: box.x, y: box.y, props, meta } as unknown as TLShapePartial);
    // Placed by another drawing: it may land on a third. Beside, above or below pushes that way; inside or around
    // makes room for the joined group (a ring around something reaches past it).
    if (at) {
      if (joined) this.makeRoom(joined, group!);
      else this.makeRoom(id, box, AWAY[at.relation as keyof typeof AWAY]);
    }
    return id;
  }

  /**
   * What a drawing placed beside, above or below `t` is placed against: level with `t` itself (a drawing or one
   * part of it), but clear of the whole drawing `t` belongs to ("a star right of the square" that sits inside a
   * circle goes right of the circle, not onto it). Inside and around use `t`'s own box.
   */
  private besideRect(t: Target, r: Rect, relation: PortPlacement["relation"]): Rect {
    if (relation === "inside" || relation === "around") return r;
    const g = this.groupRect(this.anchorOf(t.id));
    return relation === "left_of" || relation === "right_of" ? { x: g.x, w: g.w, y: r.y, h: r.h } : { x: r.x, w: r.w, y: g.y, h: g.h };
  }

  /** The box of a drawing and everything joined to it. */
  private groupRect(id: string): Rect {
    return bounds([this.editor.getShape(id as TLShapeId)!, ...this.joinedTo(id)].map((s) => this.rect(s)!));
  }

  /** Props for a drawing scaled by k: the box for pictures, the pen size too for handwriting. */
  private scaledProps(type: string, props: Record<string, unknown>, w: number, h: number, k: number): Record<string, unknown> {
    if (type === SHAPE_TYPES.hand) return { ...props, fontPx: Number(props.fontPx) * k, w: w * k, h: h * k };
    return { ...props, w: w * k, h: h * k };
  }

  addTo(t: Target, nodes: DiagramNode[], edges: DiagramEdge[]): boolean {
    const shape = this.editor.getShape(t.id as TLShapeId);
    const src = shape?.meta.source as Source | undefined;
    if (!shape || src?.kind !== "diagram") return false; // not a diagram, or drawn before diagrams kept their source
    const grown = growDiagram(src, nodes, edges, PLAN.maxNodes); // the session already split what doesn't fit (capGrowth)
    if (!grown) return false;
    const item: Item = { kind: "diagram", title: src.title, nodes: grown.nodes, edges: grown.edges, ...(src.color ? { color: src.color } : {}) };
    const b = buildShape(item, shape.id)!; // a diagram always builds
    const anchor = this.anchorOf(shape.id), old = this.groupRect(anchor);
    const k = Number((shape.props as { w: number }).w) / (Number(shape.meta.base_w) || b.w);
    const props = this.scaledProps(b.type, b.props, b.w, b.h, k);
    const meta = {
      ...shape.meta, title: src.title, ai_key: itemKey(item), base_w: b.w, base_h: b.h, parts: b.parts, source: b.source, edges: b.edges,
      // Only these draw in; the rest of the diagram is already there.
      grow: { at: this.now(), parts: [...grown.added.nodes, ...grown.added.edges.map((e) => edgePart(e))] },
    };
    this.editor.updateShape({ id: shape.id, type: shape.type, props, meta } as TLShapePartial);
    this.makeRoom(anchor, old);
    this.rewire();
    return true;
  }

  /**
   * The drawing `id` grew, moved or was resized, from `old` to its current box: push what it now covers out of the
   * way, in the direction each one sat from the old box (below goes down, above up, left left, else right). Nearest
   * first, and each pushed drawing pushes the next, so nothing ends up on top of anything.
   */
  private makeRoom(id: string, old: Rect, away?: Away) {
    // Their own ink with its labels (an annotation on it), else the drawing with what is joined to it.
    const ink = this.inkPiece(id);
    const blockers = [ink ? bounds([...ink, ...this.aiShapes().filter((n) => ink.some((s) => s.id === noteOf(n)?.on.id))].map((s) => this.rect(s)!)) : this.groupRect(id)];
    const gapTo = (r: Rect) => Math.max(0, old.x - r.x - r.w, r.x - old.x - old.w) + Math.max(0, old.y - r.y - r.h, r.y - old.y - old.h);
    // Drawings with what is joined to them, and the teacher's ink in pieces; arrows are re-routed, not pushed.
    const others = [
      ...this.aiShapes().filter((o) => o.id !== id && !this.isMember(o) && !o.meta.ends).map((o) => ({ shapes: [o, ...this.joinedTo(o.id)], r: this.groupRect(o.id) })),
      ...this.inkPieces().filter((g) => !g.some((s) => s.id === id)).map((g) => ({ shapes: [...g, ...this.aiShapes().filter((n) => g.some((s) => s.id === noteOf(n)?.on.id))], r: bounds(g.map((s) => this.rect(s)!)) })),
    ].sort((a, b) => gapTo(a.r) - gapTo(b.r));
    for (const { shapes, r } of others) {
      const dir = away ?? (r.y >= old.y + old.h - 1 ? "down" : r.y + r.h <= old.y + 1 ? "up" : r.x + r.w <= old.x + 1 ? "left" : "right");
      if (!blockers.some((b) => overlaps(b, r))) continue; // nothing on it: stays where it is
      let at = { ...r };
      for (let hit = blockers.find((b) => overlaps(b, at)), i = 0; hit && i < 50; hit = blockers.find((b) => overlaps(b, at)), i++) {
        if (dir === "down") at = { ...at, y: hit.y + hit.h + COMPOSE.gap };
        else if (dir === "up") at = { ...at, y: hit.y - COMPOSE.gap - at.h };
        else if (dir === "left") at = { ...at, x: hit.x - COMPOSE.gap - at.w };
        else at = { ...at, x: hit.x + hit.w + COMPOSE.gap };
      }
      for (const m of shapes) this.editor.updateShape({ id: m.id, type: m.type, x: m.x + at.x - r.x, y: m.y + at.y - r.y } as TLShapePartial);
      blockers.push(at);
    }
  }

  /**
   * The teacher's ink in pieces that move as one: strokes that touch or nearly touch (a handwritten word, a sketch)
   * belong together, so pushing never scrambles their letters.
   */
  private inkPieces(): TLShape[][] {
    const ink = this.editor.getCurrentPageShapes().filter(this.pushable);
    const grow = (r: Rect): Rect => ({ x: r.x - INK_GAP, y: r.y - INK_GAP, w: r.w + 2 * INK_GAP, h: r.h + 2 * INK_GAP });
    const rects = ink.map((s) => this.rect(s)!);
    const root = ink.map((_, i) => i);
    const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]!)));
    for (let i = 0; i < ink.length; i++) for (let j = i + 1; j < ink.length; j++) if (overlaps(grow(rects[i]!), rects[j]!)) root[find(i)] = find(j);
    const pieces = new Map<number, TLShape[]>();
    ink.forEach((s, i) => pieces.set(find(i), [...(pieces.get(find(i)) ?? []), s]));
    return [...pieces.values()];
  }

  /** Moves a drawing and everything joined to it. */
  private shift(s: TLShape, dx: number, dy: number) {
    for (const m of [s, ...this.joinedTo(s.id)]) this.editor.updateShape({ id: m.id, type: m.type, x: m.x + dx, y: m.y + dy } as TLShapePartial);
  }

  /**
   * An arrow needs room for its head and its label: when the gap between its ends is too short, the drawing at the
   * arrow's end moves further away along it (then pushes on whatever it lands on). Ends on the same drawing can't
   * be pulled apart. True when something moved.
   */
  private giveRoom(from: Target, to: Target, label?: string): boolean {
    const a = this.targetRect(from), b = this.targetRect(to), end = this.anchorOf(to.id);
    const c = a && b ? connector(a, b, label) : null;
    if (!c || end === this.anchorOf(from.id)) return false;
    const [p, q] = c.points as [{ x: number; y: number }, { x: number; y: number }];
    const len = Math.hypot(q.x - p.x, q.y - p.y), need = arrowRoom(label);
    if (len >= need) return false;
    const s = this.editor.getShape(end as TLShapeId)!, old = this.rect(s)!;
    this.shift(s, ((q.x - p.x) / len) * (need - len), ((q.y - p.y) / len) * (need - len));
    this.makeRoom(end, old);
    return true;
  }

  /** Re-routes every arrow drawn by connect to where its two ends are now (after a move, resize or growth). */
  private rewire() {
    // Making room for one arrow can move the end of another: go round again, a few times at most.
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (const s of this.aiShapes()) {
        const ends = s.meta.ends as [Target, Target] | undefined;
        if (ends) moved = this.giveRoom(ends[0], ends[1], s.meta.label as string | undefined) || moved;
      }
      if (!moved) break;
    }
    for (const s of this.aiShapes()) this.route(s);
  }

  /** Draws an arrow from connect again between where its two ends are now. */
  private route(s: TLShape) {
    const note = noteOf(s);
    if (note) {
      const m = this.notePlace(note, s.id);
      if (m) this.editor.updateShape({ id: s.id, type: s.type, x: m.x, y: m.y, props: { svg: m.svg, w: m.w, h: m.h }, meta: { ...s.meta, base_w: m.w, base_h: m.h, edges: [{ from: "a", to: "b", points: m.points }], note: { ...note, box: m.box } } } as unknown as TLShapePartial);
      return;
    }
    const ends = s.meta.ends as [Target, Target] | undefined;
    const a = ends && this.targetRect(ends[0]), b = ends && this.targetRect(ends[1]);
    const c = a && b ? (s.meta.style === "or" ? orLink(a, b) : connector(a, b, s.meta.label as string | undefined)) : null;
    if (!c) return; // not an arrow, an end is gone (it goes with it), or the two now touch: leave it as it was
    this.editor.updateShape({ id: s.id, type: s.type, x: c.x, y: c.y, props: { svg: c.svg, w: c.w, h: c.h }, meta: { ...s.meta, base_w: c.w, base_h: c.h, edges: [{ from: "a", to: "b", points: c.points }] } } as TLShapePartial);
  }

  connect(from: Target, to: Target, label?: string, style?: "or"): string | null {
    if (!this.targetRect(from) || !this.targetRect(to)) return null;
    this.giveRoom(from, to, label);
    const a = this.targetRect(from)!, b = this.targetRect(to)!;
    // "or": the dashed link from a drawing to its second take, not an arrow (neither comes from the other).
    const c = style === "or" ? orLink(a, b) : connector(a, b, label);
    if (!c) return null;
    const id = createShapeId();
    const title = style === "or" ? `${this.nameOf(from)} or ${this.nameOf(to)}` : `${this.nameOf(from)} to ${this.nameOf(to)}`;
    // `ends` ties the arrow to its two drawings: it follows them when they move and goes when either is erased.
    const meta = { origin: "ai", ai_kind: "shape", title, ai_key: connectKey(from, to, label), appear_at: this.now(), base_w: c.w, base_h: c.h, edges: [{ from: "a", to: "b", points: c.points }], ends: [from, to], ...(label ? { label } : {}), ...(style ? { style } : {}) };
    this.editor.createShape({ id, type: SHAPE_TYPES.freeform, x: c.x, y: c.y, props: { svg: c.svg, w: c.w, h: c.h, ai: true }, meta } as unknown as TLShapePartial);
    return id;
  }

  change(t: Target, c: PortChange): boolean {
    const shape = this.editor.getShape(t.id as TLShapeId);
    if (!shape) return false;
    // A move is checked before anything changes, so a change that can't be done leaves the board as it was.
    // It can't go next to, inside or around itself (or one of its parts) or a drawing joined to it.
    const own: string[] = [shape.id, ...this.joinedTo(shape.id).map((s) => s.id)];
    if (c.at && (own.includes(c.at.of.id) || !this.targetRect(c.at.of))) return false;
    const before = this.groupRect(this.anchorOf(shape.id));
    if (t.part) {
      // A part is changed on its own or not at all, never the whole drawing in its place: a diagram node can get new
      // words or a colour; moving or resizing one part is not something the board can do.
      if (c.at || c.size || !this.editNode(shape, t.part, c)) return false;
      this.makeRoom(this.anchorOf(shape.id), before);
      this.rewire();
      return true;
    }
    if (c.label !== undefined && !this.relabel(shape, c.label)) return false;
    if (c.color) this.editor.updateShape({ id: shape.id, type: shape.type, meta: { ...this.editor.getShape(shape.id)!.meta, tone: c.color } } as TLShapePartial);
    if (c.size) this.scale(t, c.size === "bigger" ? SCALE_BY : 1 / SCALE_BY);
    if (c.at) {
      const of = this.targetRect(c.at.of)!, now = this.rect(this.editor.getShape(shape.id)!)!;
      const box = placeRect(now, this.besideRect(c.at.of, of, c.at.relation), c.at.relation, this.isRound(this.editor.getShape(c.at.of.id as TLShapeId)), this.isRound(shape));
      const joins = c.at.relation === "inside" || c.at.relation === "around";
      if (joins) this.scale({ id: shape.id }, box.w / now.w);
      // Inside or around joins it to that drawing; beside, above or below makes it a drawing of its own again.
      this.editor.updateShape({ id: shape.id, type: shape.type, meta: { ...this.editor.getShape(shape.id)!.meta, joined: joins ? this.anchorOf(c.at.of.id) : null, relation: joins ? c.at.relation : null } } as TLShapePartial);
      const moved = this.rect(this.editor.getShape(shape.id)!)!;
      const dx = box.x + (box.w - moved.w) / 2 - moved.x, dy = box.y + (box.h - moved.h) / 2 - moved.y;
      for (const m of [this.editor.getShape(shape.id)!, ...this.joinedTo(shape.id)]) this.editor.updateShape({ id: m.id, type: m.type, x: m.x + dx, y: m.y + dy } as TLShapePartial);
    }
    if (c.size || c.at || c.label !== undefined) {
      // It may now sit on or crowd its neighbours. After a move, room is made around where it landed.
      const a = this.anchorOf(shape.id);
      this.makeRoom(a, c.at ? this.groupRect(a) : before);
      this.rewire();
    }
    return true;
  }

  /**
   * A demo's opening step. The first is drawn like any drawing (written on, in reading order); a later one turns the
   * opening on the board into it in place: the morph from the step before plays once (meta.morph), and anything the
   * new words now crowd is pushed aside.
   */
  open(look: OpeningLook, at?: PortPlacement): string | null {
    // The closing's lockup is its own drawing, with the same look and morph as the opening.
    const kind = look.stage === "cta" || look.stage === "end" ? "closing" : "opening";
    const shape = this.aiShapes().find((s) => s.type === SHAPE_TYPES.opening && s.meta.ai_kind === kind);
    if (!shape) {
      const id = this.create({ kind, look }, at);
      // The closing sits centred under the recap (placing it below lines up left edges).
      const of = id && at ? this.targetRect(at.of) : null, s = id && this.editor.getShape(id as TLShapeId);
      if (of && s) this.editor.updateShape({ id: s.id, type: s.type, x: of.x + (of.w - this.rect(s)!.w) / 2 } as unknown as TLShapePartial);
      return id;
    }
    const p = shape.props as unknown as ReturnType<typeof openingProps>;
    const seed = p.seed; // the board gave it one when it drew the first step
    const o = openingSvg(look, seed);
    const before = this.groupRect(shape.id);
    // Each step keeps the centre of the one before ("Try Chalkify today" becomes "Chalkify" where it was, not at its left end).
    const dx = (o.w - p.w) / 2;
    const meta = { ...shape.meta, title: look.text, ai_key: itemKey({ kind, look }), base_w: o.w, base_h: o.h, morph: { from: openingLookOf(p), at: this.now(), dx } };
    this.editor.updateShape({ id: shape.id, type: shape.type, x: shape.x - dx, props: openingProps(look, seed, o.w, o.h), meta } as unknown as TLShapePartial);
    this.makeRoom(shape.id, before);
    this.rewire();
    return shape.id;
  }

  /**
   * A demo's team. The first teammate draws the team like any drawing; each one named after joins it in place, and
   * only the new member draws in (meta.grow); anything the bigger team now covers is pushed aside.
   */
  team(t: TeamDrawing): string | null {
    const shape = this.aiShapes().find((s) => (s.meta.source as Source | undefined)?.kind === "team");
    if (!shape) return this.create({ kind: "team", team: t });
    const had = ((shape.meta.source as Extract<Source, { kind: "team" }>).team.members).length;
    const b = buildShape({ kind: "team", team: t }, shape.id)!; // seeded by its id, as when it was first drawn
    const before = this.groupRect(shape.id);
    const fresh = b.parts!.slice(had).map((p) => p.id);
    const meta = { ...shape.meta, ai_key: itemKey({ kind: "team", team: t }), base_w: b.w, base_h: b.h, parts: b.parts, source: b.source, grow: { at: this.now(), parts: fresh } };
    this.editor.updateShape({ id: shape.id, type: shape.type, props: b.props, meta } as unknown as TLShapePartial);
    this.makeRoom(shape.id, before);
    this.rewire();
    return shape.id;
  }

  /**
   * A demo's recap row: one small picture of each drawing, captioned. The captions draw on at once; each picture
   * fades in once the board has exported that drawing (an SVG of how it looks now). Its id.
   */
  recap(picks: { id: string; title: string }[]): string {
    const titles = picks.map((p) => p.title);
    const id = this.create({ kind: "recap", titles })!; // a recap always builds
    void Promise.all(picks.map((p) => this.editor.getSvgString([p.id as TLShapeId], { background: false, padding: 12 }).catch(() => undefined))).then((pics) => {
      const shape = this.editor.getShape(id as TLShapeId);
      if (!shape) return; // taken back meanwhile
      const r = recapSvg(titles, pics.map((x) => x ?? null));
      const grow = pics.flatMap((x, i) => (x ? [recapPicPart(i)] : []));
      this.editor.updateShape({ id: shape.id, type: shape.type, props: { svg: r.svg }, meta: { ...shape.meta, grow: { at: this.now(), parts: grow } } } as unknown as TLShapePartial);
    });
    return id;
  }

  /** New words for a whole drawing: a note's text, a shape's label, a diagram's name. */
  private relabel(shape: TLShape, label: string): boolean {
    const src = shape.meta.source as Source | undefined;
    if (shape.type === SHAPE_TYPES.hand) {
      const p = shape.props as unknown as { fontPx: number; seed: string };
      const style = shape.meta.heading ? "heading" : "text";
      // Wraps where a new note of this size would: the max width grows only as much as the note was scaled.
      const k = p.fontPx / (style === "heading" ? NOTE.headingPx : NOTE.textPx);
      const l = layoutHandwriting(label, { fontPx: p.fontPx, maxWidth: NOTE.maxWidth * k, seed: p.seed });
      // Draws in again with the new words (appear_at), keeping its place on the board (order_at).
      const meta = { ...shape.meta, title: label, ai_key: itemKey({ kind: "note", style, text: label }), appear_at: this.now(), order_at: order(shape) };
      this.editor.updateShape({ id: shape.id, type: shape.type, props: { text: label, w: Math.ceil(l.width + p.fontPx), h: Math.ceil(l.height + p.fontPx * 0.3) }, meta } as TLShapePartial);
      return true;
    }
    if (src?.kind === "shape") {
      const r = renderShape(src.shape, label);
      const k = Number((shape.props as { w: number }).w) / (Number(shape.meta.base_w) || r.w);
      const meta = { ...shape.meta, title: label, ai_key: itemKey({ kind: "shape", shape: src.shape, title: label, label }), base_w: r.w, base_h: r.h, source: { ...src, label } };
      this.editor.updateShape({ id: shape.id, type: shape.type, props: { svg: r.svg, w: r.w * k, h: r.h * k }, meta } as TLShapePartial);
      return true;
    }
    if (src?.kind === "diagram") {
      this.editor.updateShape({ id: shape.id, type: shape.type, meta: { ...shape.meta, title: label, source: { ...src, title: label } } } as unknown as TLShapePartial);
      return true;
    }
    return false;
  }

  /** New words or a colour for one diagram node: the diagram is redrawn from its source and only that node draws in. */
  private editNode(shape: TLShape, part: string, c: PortChange): boolean {
    const src = shape.meta.source as Source | undefined;
    if (src?.kind !== "diagram" || !src.nodes.some((n) => n.id === part)) return false;
    const nodes = src.nodes.map((n) => (n.id === part ? { ...n, ...(c.label !== undefined ? { label: c.label } : {}), ...(c.color ? { color: c.color } : {}) } : n));
    this.redraw(shape, src, nodes, src.edges, [part]);
    return true;
  }

  /** A diagram drawn again from new nodes and arrows at its current scale; `fresh` parts draw in. */
  private redraw(shape: TLShape, src: Extract<Source, { kind: "diagram" }>, nodes: DiagramNode[], edges: DiagramEdge[], fresh: string[]) {
    const item: Item = { kind: "diagram", title: src.title, nodes, edges, ...(src.color ? { color: src.color } : {}) };
    const b = buildShape(item, shape.id)!;
    const k = Number((shape.props as { w: number }).w) / (Number(shape.meta.base_w) || b.w);
    this.editor.updateShape({ id: shape.id, type: shape.type, props: this.scaledProps(b.type, b.props, b.w, b.h, k), meta: { ...shape.meta, base_w: b.w, base_h: b.h, parts: b.parts, source: b.source, edges: b.edges, ai_key: itemKey(item), grow: { at: this.now(), parts: fresh } } } as TLShapePartial);
  }

  /**
   * Removes one node from a diagram, with its arrows inside the diagram and any arrow drawn to it from outside.
   * False when the part is not a diagram node, or is the diagram's only node (erase the drawing instead).
   */
  removePart(t: Target): boolean {
    const shape = this.editor.getShape(t.id as TLShapeId);
    const src = shape?.meta.source as Source | undefined;
    if (!shape || src?.kind !== "diagram" || src.nodes.length < 2 || !src.nodes.some((n) => n.id === t.part)) return false;
    this.redraw(shape, src, src.nodes.filter((n) => n.id !== t.part), src.edges.filter((e) => e.from !== t.part && e.to !== t.part), []);
    const dangling = this.aiShapes().filter((a) => (a.meta.ends as Target[] | undefined)?.some((e) => e.id === shape.id && e.part === t.part) || (noteOf(a)?.on.id === shape.id && noteOf(a)?.on.part === t.part));
    if (dangling.length) this.editor.deleteShapes(dangling.map((a) => a.id));
    this.rewire();
    return true;
  }

  animate(t: Target, motion: Motion): boolean {
    const shape = this.editor.getShape(t.id as TLShapeId);
    if (!shape) return false;
    // Pointing, and every motion under reduced motion: the still red ring says "look here" without movement.
    // A run needs its steps first (the session asks for them, then calls run): pointed at meanwhile.
    if (motion === "point" || motion === "run" || this.d.reducedMotion?.()) return this.highlight(t);
    if (motion === "flow") return this.flow(shape) || this.animate(t, "pulse");
    const el = (this.d.shapeElement ?? domShapeElement)(shape.id);
    if (!el || typeof el.animate !== "function") return this.highlight(t); // not rendered right now: point instead
    el.style.transformOrigin = "center";
    el.animate(MOVES[motion].keyframes, moveTiming(motion));
    this.d.onMotion?.({ id: shape.id, motion });
    this.zoomTo({ id: shape.id });
    return true;
  }

  /** The program of a code drawing (its whole drawing, whatever part is named); null when it is not one. */
  codeOf(t: Target): CodeData | null {
    const s = this.editor.getShape(t.id as TLShapeId);
    return s?.type === SHAPE_TYPES.code ? readCode(String((s.props as { payload: unknown }).payload)) : null;
  }

  /**
   * Starts a run of a code drawing with these steps (checked again against its lines): the drawing grows to hold the
   * data beside the code and the caption below, at its current scale, pushing aside what it now covers. The steps
   * then play from the run's start time alone (trace.ts runAt). False when it is not a code drawing or the steps
   * don't fit its code.
   */
  run(t: Target, trace: Trace): boolean {
    const shape = this.editor.getShape(t.id as TLShapeId);
    const code = shape && this.codeOf(t);
    const checked = code && cleanTrace(trace, code.lines);
    if (!shape || !code || !checked) return false;
    const data: CodeData = { title: code.title, language: code.language, lines: code.lines, notes: code.notes, trace: checked };
    const l = codeLayout(data);
    // Its scale now: against its size when drawn (base_w), else what its code (and any earlier run) lays out to.
    const k = Number((shape.props as { w: number }).w) / (Number(shape.meta.base_w) || codeLayout(code).w);
    const anchor = this.anchorOf(shape.id), old = this.groupRect(anchor);
    this.editor.updateShape({ id: shape.id, type: shape.type, props: { payload: JSON.stringify(data), w: l.w * k, h: l.h * k }, meta: { ...shape.meta, base_w: l.w, base_h: l.h, run: { at: this.now(), from: 0 } } } as unknown as TLShapePartial);
    this.makeRoom(anchor, old);
    this.rewire();
    return true;
  }

  /**
   * A voice control of a code drawing's run (next step, back, pause, play, again): a new run state from now, kept out
   * of undo (it is where the run is, not what is drawn). False when it changes nothing or there is no run.
   */
  control(t: Target, c: RunControl): boolean {
    const shape = this.editor.getShape(t.id as TLShapeId);
    const trace = shape && this.codeOf(t)?.trace;
    const next = trace ? controlRun(trace, readRun(shape.meta.run) ?? undefined, c, this.now()) : null;
    if (!shape || !next) return false;
    this.editor.run(() => this.editor.updateShape({ id: shape.id, type: shape.type, meta: { ...shape.meta, run: { ...next } } } as unknown as TLShapePartial), { history: "ignore" });
    return true;
  }

  /** A dot travels the drawing's arrows in order (an overlay, kept out of the lesson and of undo). */
  private flow(shape: TLShape): boolean {
    if (!this.dots(shape, HIGHLIGHT.color)) return false;
    this.zoomTo({ id: shape.id });
    return true;
  }

  /** The flow dots over a drawing, `passes` times through; false when it has no arrows or no box. */
  private dots(shape: TLShape, color: string, passes?: number): boolean {
    const edges = shape.meta.edges as FlowEdge[] | undefined;
    const r = this.rect(shape);
    const bw = Number(shape.meta.base_w), bh = Number(shape.meta.base_h);
    const f = edges?.length && r && bw && bh ? flowSvg(edges, bw, bh, color, passes) : null;
    if (!f || !r) return false;
    this.overlay(r, f.svg, f.ms + 200);
    return true;
  }

  /** A short-lived locked drawing over the board (motion), out of the lesson, undo and the AI's list. */
  private overlay(r: Rect, svg: string, ms: number) {
    const id = createShapeId();
    this.editor.run(() => this.editor.createShape({ id, type: SHAPE_TYPES.freeform, x: r.x, y: r.y, isLocked: true, props: { svg, w: r.w, h: r.h, ai: true }, meta: { origin: "motion" } } as TLShapePartial), { history: "ignore" });
    (this.d.setTimeout ?? setTimeout)(() => {
      if (this.editor.getShape(id)) this.editor.run(() => this.editor.deleteShape(id), { history: "ignore", ignoreShapeLock: true });
    }, ms);
  }

  /**
   * Background motion while the presenter talks in a demo, so the board stays alive between drawings. Never moves the
   * camera; nothing under reduced motion, nothing off screen. "packet": one dot runs the drawing's arrows once.
   * "mention": a short ring in `color` around one part, and that part (only) wiggles in stop motion.
   */
  ambient(t: Target, kind: "packet" | "mention", color: string = HIGHLIGHT.color): boolean {
    const shape = this.editor.getShape(t.id as TLShapeId);
    const r = shape && this.rect(shape);
    if (!shape || !r || this.d.reducedMotion?.() || !overlaps(r, this.editor.getViewportPageBounds())) return false;
    if (kind === "packet") return this.dots(shape, color, 1);
    const pr = t.part ? this.targetRect(t) : null;
    if (!pr) return false;
    const g = ringShape(pr, color);
    this.overlay(g, g.svg, AMBIENT.ringMs);
    const el = (this.d.shapeElement ?? domShapeElement)(shape.id);
    this.d.onMotion?.({ id: shape.id, motion: "wiggle", part: t.part! });
    // Every boil variant holds its own copy of the part; each one wiggles, so it does whichever is showing.
    for (const p of el?.querySelectorAll?.<SVGGElement>("[data-part]") ?? []) {
      if (p.getAttribute("data-part") !== t.part || typeof p.animate !== "function") continue;
      Object.assign(p.style, { transformBox: "fill-box", transformOrigin: "center" });
      p.animate([...WIGGLE.keyframes], { duration: WIGGLE.frames * MOTION.frameMs, easing: `steps(${WIGGLE.frames}, jump-end)` });
    }
    return true;
  }

  nameOf(t: Target): string {
    const s = this.editor.getShape(t.id as TLShapeId);
    if (!s) return "";
    const part = t.part ? (s.meta.parts as BuiltPart[] | undefined)?.find((p) => p.id === t.part) : undefined;
    return part?.label ?? String(s.meta.title ?? "");
  }

  focus(at: Rect) {
    this.follow?.follow(at);
  }

  /** One camera move that frames all of them, so a formula drawn with a diagram is not left off screen. */
  reveal(ids: string[], force = false) {
    const rects = ids.map((id) => this.editor.getShape(id as TLShapeId)).filter((s): s is TLShape => !!s).map((s) => this.rect(s)).filter((r): r is Rect => r !== null);
    if (rects.length === 0) return;
    const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
    const at = { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
    // Forced: even right after a camera move (the closing frames itself after "show everything").
    if (force) {
      this.remember();
      this.follow?.show(at);
    } else this.focus(at);
  }

  private take(shapes: TLShape[]): Snapshot | null {
    if (!shapes.length) return null;
    this.editor.deleteShapes(shapes.map((s) => s.id));
    return { ids: shapes.map((s) => s.id), records: shapes };
  }

  /** The drawings, everything joined to them, and the arrows drawn to or from any of those, each once. */
  private withJoined(ids: string[]): TLShape[] {
    const out: TLShape[] = [];
    for (const id of ids) {
      const s = this.editor.getShape(id as TLShapeId);
      if (!s) continue;
      for (const x of [s, ...this.joinedTo(s.id)]) if (!out.includes(x)) out.push(x);
    }
    const taken = new Set(out.map((s) => s.id as string));
    for (const a of this.aiShapes()) {
      const ends = a.meta.ends as Target[] | undefined;
      if (ends?.some((e) => taken.has(e.id)) && !out.includes(a)) out.push(a);
    }
    return out;
  }

  remove(ids: string[]): Removed | null {
    return this.take(this.withJoined(ids));
  }

  clear(): Removed | null {
    this.unring();
    return this.take(this.editor.getCurrentPageShapes().filter((s) => !isHighlight(s) && !isMotion(s)));
  }

  snapshot(ids: string[]): Removed | null {
    // The teacher's own ink too: a step may push it aside.
    const shapes = [...this.withJoined(ids), ...this.editor.getCurrentPageShapes().filter(this.pushable)];
    return shapes.length ? ({ ids: shapes.map((s) => s.id), records: shapes.map((s) => structuredClone(s)) } as Snapshot) : null;
  }

  /** Of a snapshot, only the drawings that differ from it now (what one step changed); null when none do. */
  trim(r: Removed): Removed | null {
    const plain = (s: TLShape) => JSON.stringify({ ...s, meta: noGrow(s.meta) });
    const records = (r as Snapshot).records.filter((s) => {
      const now = this.editor.getShape(s.id);
      return !now || plain(now) !== plain(s);
    });
    const after = records.map((s) => (this.editor.getShape(s.id) ? structuredClone(this.editor.getShape(s.id)!) : null));
    return records.length ? ({ ids: records.map((s) => s.id), records, after } as Snapshot) : null;
  }

  /**
   * Puts drawings back as they were: removed ones are recreated with their old `appear_at` (they come back drawn,
   * no draw-in replay); changed ones get their old position, size, content and meta back.
   */
  restore(r: Removed) {
    const { records, after } = r as Snapshot;
    // Whole records, not updates: tldraw merges meta key by key, so an update would keep keys added since (a
    // colour, a join) and undo would not fully undo.
    if (after) {
      const removed = records.filter((b, i) => after[i] === null && !this.editor.getShape(b.id));
      if (removed.length) this.editor.createShapes(removed as TLShapePartial[]);
      const back = records.flatMap((b, i) => {
        const live = this.editor.getShape(b.id), a = after[i];
        return live && a ? [revert(b, a, live)] : [];
      });
      if (back.length) this.editor.store.put(back);
      return;
    }
    const gone = records.filter((s) => !this.editor.getShape(s.id));
    if (gone.length) this.editor.createShapes(gone as TLShapePartial[]);
    const changed = records.filter((s) => !gone.includes(s)).map((s) => ({ ...s, meta: noGrow(s.meta) }));
    if (changed.length) this.editor.store.put(changed as TLShape[]);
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
    const ink = this.inkPiece(t.id);
    if (ink) return bounds(ink.map((s) => this.rect(s)!)); // their ink: the whole piece it is part of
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
    if (!overlaps(r, this.view())) this.zoomTo(t);
    return true;
  }

  /** Scales a drawing about its centre; what is joined to it scales about the same centre, so it stays in place. */
  scale(t: Target, factor: number): boolean {
    const shape = this.editor.getShape(t.id as TLShapeId);
    const b = shape && this.rect(shape);
    if (!shape || !b) return false;
    const o = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    for (const s of [shape, ...this.joinedTo(shape.id)].filter((x) => !noteOf(x))) {
      const r = this.rect(s)!; // our own drawings always have a box
      if (s.type === SHAPE_TYPES.hand) {
        // A box resize only re-wraps handwriting; "bigger" means bigger letters, so scale the pen size too.
        const p = s.props as unknown as { fontPx: number; w: number; h: number };
        const w = p.w * factor, h = p.h * factor, cx = o.x + (r.x + r.w / 2 - o.x) * factor, cy = o.y + (r.y + r.h / 2 - o.y) * factor;
        this.editor.updateShape({ id: s.id, type: s.type, x: cx - w / 2, y: cy - h / 2, props: { fontPx: p.fontPx * factor, w, h } } as TLShapePartial);
      } else this.editor.resizeShape(s.id, { x: factor, y: factor }, { scaleOrigin: o });
    }
    for (const n of this.joinedTo(shape.id).filter((x) => noteOf(x))) this.route(this.editor.getShape(n.id)!);
    return true;
  }
}
