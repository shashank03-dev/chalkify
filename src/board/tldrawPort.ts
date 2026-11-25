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
import { flowSvg, MOVES, moveTiming, type FlowEdge } from "@/canvas/animation/meaning";
import { sketchPath, toneHex, type Tone } from "@/library/design";
import { renderDoodle } from "@/library/doodles";
import { renderShape, type ShapeKind } from "@/library/shapes";
import { edgePart, layoutFreeform } from "@/library/miss";
import { registry } from "@/library/registry";
import { CAMERA, easeInOutCubic, type CameraFollow } from "./camera";
import { nextSlot } from "./place";
import { arrowRoom, COMPOSE, connector, growDiagram, placeRect } from "./compose";
import type { DiagramEdge, DiagramNode, Motion } from "./plan";
import type { BoardPort, PortChange, PortPlacement, Removed } from "./session";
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
  /** What it was drawn from, so it can grow (add_to) or be relabelled later: diagrams and shapes. */
  source?: Source;
  /** Arrow paths in the shape's own coordinates at creation size (the flow motion travels them). */
  edges?: FlowEdge[];
}

/** Stored in meta.source. */
export type Source =
  | { kind: "diagram"; title: string; nodes: DiagramNode[]; edges: DiagramEdge[]; color?: Tone }
  | { kind: "shape"; shape: ShapeKind; label?: string };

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
      if (item.kind === "component") return { type: spec.type, props: spec.props, w: spec.props.w, h: spec.props.h, parts: componentParts(item.component, item.version, item.params) };
      const l = layoutFreeform({ nodes: item.nodes, edges: item.edges });
      const parts = l.nodes.map((n) => ({ id: n.id, label: n.label, bbox: { x: n.x, y: n.y, w: n.w, h: n.h } }));
      const source: Source = { kind: "diagram", title: item.title, nodes: item.nodes, edges: item.edges, ...(item.color ? { color: item.color } : {}) };
      return { type: spec.type, props: spec.props, w: spec.props.w, h: spec.props.h, parts, source, edges: l.edges.map((e) => ({ from: e.from, to: e.to, points: e.points })), ...(item.color ? { tone: item.color } : {}) };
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
      const source: Source = { kind: "shape", shape: item.shape, ...(item.label ? { label: item.label } : {}) };
      return { type: SHAPE_TYPES.freeform, props: { svg: s.svg, w: s.w, h: s.h, ai: true }, w: s.w, h: s.h, source, ...(item.color ? { tone: item.color } : {}) };
    }
  }
}

const isAi = (s: TLShape) => (s.meta as Record<string, unknown>)?.origin === "ai";
const isHighlight = (s: TLShape) => (s.meta as Record<string, unknown>)?.origin === "highlight";
const isMotion = (s: TLShape) => (s.meta as Record<string, unknown>)?.origin === "motion";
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
}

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

  /** Joined drawings whose anchor is still on the board: listed as part of it, not on their own. */
  private isMember = (s: TLShape) => typeof s.meta.joined === "string" && !!this.editor.getShape(s.meta.joined as TLShapeId);

  items(): BoardItem[] {
    const view = this.editor.getViewportPageBounds();
    return this.aiShapes().filter((s) => !this.isMember(s)).map((s) => {
      const parts = (s.meta.parts as BuiltPart[] | undefined)?.slice(0, PARTS_MAX).map(({ id, label }) => ({ id, label }));
      const r = this.rect(s);
      const members = this.joinedTo(s.id).map((m) => `${String(m.meta.title)} ${String(m.meta.relation)}`);
      return {
        id: s.id, kind: s.meta.ai_kind as BoardItem["kind"], title: [String(s.meta.title ?? ""), ...members].join(" + "),
        ...(s.meta.heading ? { heading: true } : {}), ...(s.meta.ai_key ? { key: String(s.meta.ai_key) } : {}),
        ...(parts?.length ? { parts } : {}), inView: !!r && overlaps(r, { x: view.x, y: view.y, w: view.w, h: view.h }),
      };
    });
  }

  private slot(w: number, h: number): Rect {
    const rects = (xs: TLShape[]) => xs.map((s) => this.rect(s)).filter((r): r is Rect => r !== null);
    return nextSlot(rects(this.aiShapes().filter((s) => !this.isMember(s))), rects(this.editor.getCurrentPageShapes()), { w, h });
  }

  slotFor(item: Item): Rect {
    const b = buildShape(item, "preview");
    return this.slot(b?.w ?? 320, b?.h ?? 220);
  }

  /** Round drawings (a circle, a star, a doodle) have less room inside their box than a square or a diagram. */
  private isRound(s: TLShape | undefined): boolean {
    const src = s?.meta.source as Source | undefined;
    if (src?.kind === "shape") return ["circle", "ellipse", "diamond", "triangle", "hexagon", "star"].includes(src.shape);
    return s?.meta.ai_kind === "doodle";
  }

  create(item: Item, at?: PortPlacement): string | null {
    const id = createShapeId();
    const b = buildShape(item, id);
    if (!b) return null;
    let box: Rect = this.slot(b.w, b.h);
    let joined: string | undefined, group: Rect | undefined;
    if (at) {
      const of = this.targetRect(at.of);
      if (!of) return null;
      box = placeRect(b, of, at.relation, this.isRound(this.editor.getShape(at.of.id as TLShapeId)), item.kind === "shape" && this.isRound({ meta: { source: b.source } } as unknown as TLShape));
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

  /** The box of a drawing and everything joined to it. */
  private groupRect(id: string): Rect {
    const rs = [this.editor.getShape(id as TLShapeId)!, ...this.joinedTo(id)].map((s) => this.rect(s)!);
    const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
    return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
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
    const grown = growDiagram(src, nodes, edges);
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
    const blockers = [this.groupRect(id)];
    const gapTo = (r: Rect) => Math.max(0, old.x - r.x - r.w, r.x - old.x - old.w) + Math.max(0, old.y - r.y - r.h, r.y - old.y - old.h);
    const others = this.aiShapes()
      .filter((o) => o.id !== id && !this.isMember(o) && !o.meta.ends) // arrows are re-routed, not pushed
      .map((o) => ({ o, r: this.groupRect(o.id) }))
      .sort((a, b) => gapTo(a.r) - gapTo(b.r));
    for (const { o, r } of others) {
      const dir = away ?? (r.y >= old.y + old.h - 1 ? "down" : r.y + r.h <= old.y + 1 ? "up" : r.x + r.w <= old.x + 1 ? "left" : "right");
      if (!blockers.some((b) => overlaps(b, r))) continue; // nothing on it: stays where it is
      let at = { ...r };
      for (let hit = blockers.find((b) => overlaps(b, at)), i = 0; hit && i < 50; hit = blockers.find((b) => overlaps(b, at)), i++) {
        if (dir === "down") at = { ...at, y: hit.y + hit.h + COMPOSE.gap };
        else if (dir === "up") at = { ...at, y: hit.y - COMPOSE.gap - at.h };
        else if (dir === "left") at = { ...at, x: hit.x - COMPOSE.gap - at.w };
        else at = { ...at, x: hit.x + hit.w + COMPOSE.gap };
      }
      this.shift(o, at.x - r.x, at.y - r.y);
      blockers.push(at);
    }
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
    for (const s of this.aiShapes()) {
      const ends = s.meta.ends as [Target, Target] | undefined;
      const a = ends && this.targetRect(ends[0]), b = ends && this.targetRect(ends[1]);
      const c = a && b ? connector(a, b, s.meta.label as string | undefined) : null;
      if (!c) continue; // an end is gone (it goes with it) or the two now touch: leave it as it was
      this.editor.updateShape({ id: s.id, type: s.type, x: c.x, y: c.y, props: { svg: c.svg, w: c.w, h: c.h }, meta: { ...s.meta, base_w: c.w, base_h: c.h, edges: [{ from: "a", to: "b", points: c.points }] } } as TLShapePartial);
    }
  }

  connect(from: Target, to: Target, label?: string): string | null {
    if (!this.targetRect(from) || !this.targetRect(to)) return null;
    this.giveRoom(from, to, label);
    const a = this.targetRect(from)!, b = this.targetRect(to)!;
    const c = connector(a, b, label);
    if (!c) return null;
    const id = createShapeId();
    const title = `${this.nameOf(from)} to ${this.nameOf(to)}`;
    // `ends` ties the arrow to its two drawings: it follows them when they move and goes when either is erased.
    const meta = { origin: "ai", ai_kind: "shape", title, ai_key: `connect:${from.id}:${to.id}:${label ?? ""}`, appear_at: this.now(), base_w: c.w, base_h: c.h, edges: [{ from: "a", to: "b", points: c.points }], ends: [from, to], ...(label ? { label } : {}) };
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
    if (c.label !== undefined && !this.relabel(shape, t.part, c.label)) return false;
    if (c.color) this.editor.updateShape({ id: shape.id, type: shape.type, meta: { ...this.editor.getShape(shape.id)!.meta, tone: c.color } } as TLShapePartial);
    if (c.size) this.scale(t, c.size === "bigger" ? SCALE_BY : 1 / SCALE_BY);
    if (c.at) {
      const of = this.targetRect(c.at.of)!, now = this.rect(this.editor.getShape(shape.id)!)!;
      const box = placeRect(now, of, c.at.relation, this.isRound(this.editor.getShape(c.at.of.id as TLShapeId)), this.isRound(shape));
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

  /** New words: a note's text, a shape's label, a diagram node's label (or the diagram's name). */
  private relabel(shape: TLShape, part: string | undefined, label: string): boolean {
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
      if (!part) { this.editor.updateShape({ id: shape.id, type: shape.type, meta: { ...shape.meta, title: label, source: { ...src, title: label } } } as unknown as TLShapePartial); return true; }
      if (!src.nodes.some((n) => n.id === part)) return false;
      const item: Item = { kind: "diagram", title: src.title, nodes: src.nodes.map((n) => (n.id === part ? { ...n, label } : n)), edges: src.edges, ...(src.color ? { color: src.color } : {}) };
      const b = buildShape(item, shape.id)!;
      const k = Number((shape.props as { w: number }).w) / (Number(shape.meta.base_w) || b.w);
      this.editor.updateShape({ id: shape.id, type: shape.type, props: this.scaledProps(b.type, b.props, b.w, b.h, k), meta: { ...shape.meta, base_w: b.w, base_h: b.h, parts: b.parts, source: b.source, edges: b.edges, ai_key: itemKey(item), grow: { at: this.now(), parts: [part] } } } as TLShapePartial);
      return true;
    }
    return false;
  }

  animate(t: Target, motion: Motion): boolean {
    const shape = this.editor.getShape(t.id as TLShapeId);
    if (!shape) return false;
    // Pointing, and every motion under reduced motion: the still red ring says "look here" without movement.
    if (motion === "point" || this.d.reducedMotion?.()) return this.highlight(t);
    if (motion === "flow") return this.flow(shape) || this.animate(t, "pulse");
    const el = (this.d.shapeElement ?? domShapeElement)(shape.id);
    if (!el || typeof el.animate !== "function") return this.highlight(t); // not rendered right now: point instead
    el.style.transformOrigin = "center";
    el.animate(MOVES[motion].keyframes, moveTiming(motion));
    this.zoomTo({ id: shape.id });
    return true;
  }

  /** A dot travels the drawing's arrows in order (an overlay, kept out of the lesson and of undo). */
  private flow(shape: TLShape): boolean {
    const edges = shape.meta.edges as FlowEdge[] | undefined;
    const r = this.rect(shape);
    const bw = Number(shape.meta.base_w), bh = Number(shape.meta.base_h);
    const f = edges?.length && r && bw && bh ? flowSvg(edges, bw, bh, HIGHLIGHT.color) : null;
    if (!f || !r) return false;
    const id = createShapeId();
    this.editor.run(() => this.editor.createShape({ id, type: SHAPE_TYPES.freeform, x: r.x, y: r.y, isLocked: true, props: { svg: f.svg, w: r.w, h: r.h, ai: true }, meta: { origin: "motion" } } as TLShapePartial), { history: "ignore" });
    (this.d.setTimeout ?? setTimeout)(() => {
      if (this.editor.getShape(id)) this.editor.run(() => this.editor.deleteShape(id), { history: "ignore", ignoreShapeLock: true });
    }, f.ms + 200);
    this.zoomTo({ id: shape.id });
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
    const shapes = this.withJoined(ids);
    return shapes.length ? ({ ids: shapes.map((s) => s.id), records: shapes.map((s) => structuredClone(s)) } as Snapshot) : null;
  }

  /** Of a snapshot, only the drawings that differ from it now (what one step changed); null when none do. */
  trim(r: Removed): Removed | null {
    const plain = (s: TLShape) => JSON.stringify({ ...s, meta: Object.fromEntries(Object.entries(s.meta).filter(([k]) => k !== "grow")) });
    const records = (r as Snapshot).records.filter((s) => {
      const now = this.editor.getShape(s.id);
      return now && plain(now) !== plain(s);
    });
    return records.length ? ({ ids: records.map((s) => s.id), records } as Snapshot) : null;
  }

  /**
   * Puts drawings back as they were: removed ones are recreated with their old `appear_at` (they come back drawn,
   * no draw-in replay); changed ones get their old position, size, content and meta back.
   */
  restore(r: Removed) {
    const records = (r as Snapshot).records;
    const gone = records.filter((s) => !this.editor.getShape(s.id));
    if (gone.length) this.editor.createShapes(gone as TLShapePartial[]);
    // The whole old record, not an update: tldraw merges meta key by key, so an update would keep keys added
    // since (a colour, a join) and undo would not fully undo.
    const changed = records.filter((s) => !gone.includes(s)).map((s) => ({ ...s, meta: Object.fromEntries(Object.entries(s.meta).filter(([k]) => k !== "grow")) }));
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

  /** Scales a drawing about its centre; what is joined to it scales about the same centre, so it stays in place. */
  scale(t: Target, factor: number): boolean {
    const shape = this.editor.getShape(t.id as TLShapeId);
    const b = shape && this.rect(shape);
    if (!shape || !b) return false;
    const o = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    for (const s of [shape, ...this.joinedTo(shape.id)]) {
      const r = this.rect(s)!; // our own drawings always have a box
      if (s.type === SHAPE_TYPES.hand) {
        // A box resize only re-wraps handwriting; "bigger" means bigger letters, so scale the pen size too.
        const p = s.props as unknown as { fontPx: number; w: number; h: number };
        const w = p.w * factor, h = p.h * factor, cx = o.x + (r.x + r.w / 2 - o.x) * factor, cy = o.y + (r.y + r.h / 2 - o.y) * factor;
        this.editor.updateShape({ id: s.id, type: s.type, x: cx - w / 2, y: cy - h / 2, props: { fontPx: p.fontPx * factor, w, h } } as TLShapePartial);
      } else this.editor.resizeShape(s.id, { x: factor, y: factor }, { scaleOrigin: o });
    }
    return true;
  }
}
