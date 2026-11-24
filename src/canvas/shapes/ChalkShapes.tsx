"use client";
// Custom tldraw shapes for library components, stickers, formulas (with meaning cards),
// handwriting and library-miss diagrams (spec 4.6, 4.7, 4.9, 4.12).
import { useEffect, useMemo, useState } from "react";
import { HTMLContainer, Rectangle2d, ShapeUtil, resizeBox, type RecordProps, type TLResizeInfo, type TLShape, type TLShapePartial } from "tldraw";
import type { DiagramMode } from "@contracts/types";
import { registry } from "../../library/registry";
import { getSticker } from "../../library/stickers";
import { framesForStep, frameAt, DEFAULT_FPS } from "../animation/stopMotion";
import { drawInMode, useDrawIn } from "../animation/drawIn";
import { HandwritingText } from "../handwriting/HandwritingText";
import { aiInkTint, revealDelays } from "../handwriting/handwriting";
import { exportInk, formulaExportSvg, freeformExportSvg, handExportSvg } from "../../export/shapeSvg";
import { SHAPE_TYPES } from "./mapping";
import { CHALK_SHAPE_PROPS } from "./schema";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";

declare module "tldraw" {
  interface TLGlobalShapePropsMap {
    "chalk-component": { component: string; version: string; params: string; mode: string; step: number; w: number; h: number; ai: boolean };
    "chalk-sticker": { sticker: string; w: number; h: number };
    "chalk-formula": { payload: string; w: number; h: number; ai: boolean };
    "chalk-hand": { text: string; w: number; h: number; fontPx: number; fontUrl: string; ai: boolean; seed: string };
    "chalk-freeform": { svg: string; w: number; h: number; ai: boolean };
  }
}

type ComponentShape = TLShape<"chalk-component">;
type StickerShape = TLShape<"chalk-sticker">;
type FormulaShape = TLShape<"chalk-formula">;
type HandShape = TLShape<"chalk-hand">;
type FreeformShape = TLShape<"chalk-freeform">;

const inkVar = (ai: boolean) => (ai ? `var(--color-ai-ink, ${aiInkTint("#1C1D22")})` : "var(--color-ink, #1C1D22)");
const box = (w: number, h: number) => new Rectangle2d({ width: Math.max(w, 1), height: Math.max(h, 1), isFilled: true });

function parseParams(s: string): Record<string, unknown> {
  try { const v = JSON.parse(s); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}

/** Inner SVG markup for a component: parts split into already-shown and the step being drawn now. */
function componentMarkup(p: ComponentShape["props"]) {
  const c = registry.get(p.component, p.version);
  if (!c) return null;
  let parts;
  try { parts = c.render(parseParams(p.params)); } catch { return null; }
  const steps = c.definition.steps;
  const mode = p.mode as DiagramMode;
  const step = Math.min(Math.max(p.step, 0), Math.max(steps.length - 1, 0));
  const baseIds = new Set(mode === "static" ? steps.flatMap((s) => s.reveal) : steps.slice(0, step).flatMap((s) => s.reveal));
  const newIds = new Set(mode === "static" ? [] : steps[step]?.reveal ?? []);
  const html = (ids: Set<string>) => parts.filter((x) => ids.has(x.id)).map((x) => `<g data-part="${x.id}">${x.svg}</g>`).join("");
  return { def: c.definition, base: html(baseIds), fresh: html(newIds), all: parts.map((x) => x.svg).join(""), frames: steps[step]?.frames, step };
}

function ComponentBody({ shape }: { shape: ComponentShape }) {
  const p = shape.props;
  const m = useMemo(() => componentMarkup(p), [p]);
  const reduced = usePrefersReducedMotion();
  const frames = useMemo(() => (m ? framesForStep(`${shape.id}:${m.step}`, m.frames) : []), [m, shape.id]);
  // The frame counter is keyed by the frame set, so a new step starts at frame 0 without a reset effect.
  const [tick, setTick] = useState<{ frames: unknown; frame: number }>({ frames, frame: 0 });
  const frame = tick.frames === frames ? tick.frame : 0;
  const drawRef = useDrawIn<SVGSVGElement>(shape.meta?.appear_at);
  useEffect(() => {
    if (p.mode !== "stop-motion" || reduced || !frames.length) return;
    // Plays one step's frames once and holds on the last: never loops, never runs ahead of speech.
    const start = performance.now();
    const id = setInterval(() => {
      const f = frameAt(performance.now() - start, DEFAULT_FPS, frames.length);
      setTick({ frames, frame: f });
      if (f >= frames.length - 1) clearInterval(id);
    }, 1000 / DEFAULT_FPS);
    return () => clearInterval(id);
  }, [p.mode, p.step, frames, reduced]);
  if (!m) return <div role="img" aria-label={p.component} style={{ width: p.w, height: p.h, border: "2px dashed var(--color-muted, #6B6F7B)" }} />;
  const f = p.mode === "stop-motion" && !reduced ? frames[frame] : null;
  const freshStyle = f
    ? { opacity: f.reveal, transform: `translate(${f.jitter.dx}px, ${f.jitter.dy}px) rotate(${f.jitter.rot}deg)`, transformOrigin: "center", transformBox: "fill-box" as const }
    : p.mode === "smooth" && !reduced ? { animation: "chalk-fade-in 450ms ease-in-out both" } : undefined;
  return (
    <svg ref={drawRef} width={p.w} height={p.h} viewBox={`0 0 ${m.def.bbox.w} ${m.def.bbox.h}`} role="img" aria-label={m.def.title} style={{ color: inkVar(p.ai), overflow: "visible" }}>
      <style>{"@keyframes chalk-fade-in{from{opacity:0}to{opacity:1}}"}</style>
      <g dangerouslySetInnerHTML={{ __html: m.base }} />
      <g key={`${p.step}-${p.mode}`} style={freshStyle} dangerouslySetInnerHTML={{ __html: m.fresh }} />
    </svg>
  );
}

abstract class BoxUtil<S extends ComponentShape | StickerShape | FormulaShape | HandShape | FreeformShape> extends ShapeUtil<S> {
  override isAspectRatioLocked = () => true;
  override canResize = () => true;
  getGeometry(shape: S) { return box(shape.props.w, shape.props.h); }
  indicator(shape: S) { return <rect width={shape.props.w} height={shape.props.h} />; }
  getIndicatorPath(shape: S) { const p = new Path2D(); p.rect(0, 0, shape.props.w, shape.props.h); return p; }
  override onResize(shape: S, info: TLResizeInfo<S>) { return resizeBox(shape, info) as unknown as Omit<TLShapePartial<S>, "id" | "type">; }
}

export class ComponentShapeUtil extends BoxUtil<ComponentShape> {
  static override type = SHAPE_TYPES.component;
  static override props: RecordProps<ComponentShape> = CHALK_SHAPE_PROPS[SHAPE_TYPES.component];
  getDefaultProps(): ComponentShape["props"] { return { component: "", version: "1.0.0", params: "{}", mode: "static", step: 0, w: 320, h: 240, ai: false }; }
  component(shape: ComponentShape) { return <HTMLContainer><ComponentBody shape={shape} /></HTMLContainer>; }
  /** Export = final static state: every step shown, no jitter (A7). */
  override toSvg(shape: ComponentShape) {
    const m = componentMarkup({ ...shape.props, mode: "static" });
    if (!m) return null;
    return <g transform={`scale(${shape.props.w / m.def.bbox.w} ${shape.props.h / m.def.bbox.h})`} color={exportInk(shape.props.ai)} dangerouslySetInnerHTML={{ __html: m.all }} />;
  }
}

export class StickerShapeUtil extends BoxUtil<StickerShape> {
  static override type = SHAPE_TYPES.sticker;
  static override props: RecordProps<StickerShape> = CHALK_SHAPE_PROPS[SHAPE_TYPES.sticker];
  getDefaultProps(): StickerShape["props"] { return { sticker: "cat", w: 120, h: 120 }; }
  component(shape: StickerShape) {
    const s = getSticker(shape.props.sticker);
    return <HTMLContainer>{s ? <img src={s.file} alt={s.label} width={shape.props.w} height={shape.props.h} draggable={false} /> : null}</HTMLContainer>;
  }
  /** Inlines the sticker SVG so the PDF stays vector. */
  override async toSvg(shape: StickerShape) {
    const s = getSticker(shape.props.sticker);
    if (!s) return null;
    try {
      const raw = await (await fetch(s.file)).text();
      const inner = raw.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
      return <g transform={`scale(${shape.props.w / 100} ${shape.props.h / 100})`} dangerouslySetInnerHTML={{ __html: inner }} />;
    } catch {
      return <image href={s.file} width={shape.props.w} height={shape.props.h} />;
    }
  }
}

/** Formula + meaning cards + arrows, stored relative to the group's top-left (see formulaShapeProps). */
export interface FormulaPayload {
  formula: { x: number; y: number; w: number; h: number; svg: string };
  cards: { symbol: string; meaning: string; sticker: string | null; x: number; y: number; w: number; h: number; fontPx: number }[];
  arrows: { x1: number; y1: number; x2: number; y2: number }[];
}

function FormulaBody({ shape }: { shape: FormulaShape }) {
  const data = useMemo<FormulaPayload | null>(() => { try { return JSON.parse(shape.props.payload); } catch { return null; } }, [shape.props.payload]);
  const drawRef = useDrawIn<HTMLDivElement>(shape.meta?.appear_at);
  if (!data) return null;
  const color = inkVar(shape.props.ai);
  return (
    <div ref={drawRef} style={{ position: "relative", width: shape.props.w, height: shape.props.h, color }}>
      <div style={{ position: "absolute", left: data.formula.x, top: data.formula.y, width: data.formula.w, height: data.formula.h }} dangerouslySetInnerHTML={{ __html: data.formula.svg }} />
      <svg width={shape.props.w} height={shape.props.h} style={{ position: "absolute", inset: 0, overflow: "visible" }} aria-hidden>
        {data.arrows.map((a, i) => (
          <g key={i} stroke="currentColor" strokeWidth={2} fill="none" strokeLinecap="round">
            <line x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} />
            <circle cx={a.x2} cy={a.y2} r={3} fill="currentColor" />
          </g>
        ))}
      </svg>
      {data.cards.map((c) => {
        const s = c.sticker ? getSticker(c.sticker) : null;
        return (
          <div key={c.symbol} data-fade="" style={{ position: "absolute", left: c.x, top: c.y, width: c.w, height: c.h, border: "2px solid currentColor", borderRadius: 12, background: "var(--color-paper, #FCFBF7)", display: "flex", alignItems: "center", gap: 8, padding: 8, boxSizing: "border-box", fontFamily: "var(--font-hand, Kalam), cursive" }}>
            {s && <img src={s.file} alt="" width={Math.min(72, c.h - 16)} height={Math.min(72, c.h - 16)} draggable={false} />}
            <span style={{ fontSize: c.fontPx, lineHeight: 1.1 }}><b>{c.symbol.replace(/^\\/, "")}</b>: {c.meaning}</span>
          </div>
        );
      })}
    </div>
  );
}

export class FormulaShapeUtil extends BoxUtil<FormulaShape> {
  static override type = SHAPE_TYPES.formula;
  static override props: RecordProps<FormulaShape> = CHALK_SHAPE_PROPS[SHAPE_TYPES.formula];
  getDefaultProps(): FormulaShape["props"] { return { payload: "", w: 200, h: 80, ai: true }; }
  component(shape: FormulaShape) { return <HTMLContainer><FormulaBody shape={shape} /></HTMLContainer>; }
  override toSvg(shape: FormulaShape) {
    try { return <g dangerouslySetInnerHTML={{ __html: formulaExportSvg(JSON.parse(shape.props.payload), shape.props.ai) }} />; } catch { return null; }
  }
}

export class HandShapeUtil extends BoxUtil<HandShape> {
  static override type = SHAPE_TYPES.hand;
  static override props: RecordProps<HandShape> = CHALK_SHAPE_PROPS[SHAPE_TYPES.hand];
  getDefaultProps(): HandShape["props"] { return { text: "", w: 400, h: 60, fontPx: 32, fontUrl: "", ai: true, seed: "" }; }
  component(shape: HandShape) {
    return <HTMLContainer><HandBody shape={shape} /></HTMLContainer>;
  }
  override toSvg(shape: HandShape) {
    const p = shape.props;
    return <g dangerouslySetInnerHTML={{ __html: handExportSvg(p.text, p.fontPx, p.w, p.ai, p.seed || shape.id) }} />;
  }
}

/** How long HandwritingText's write-on takes: the last glyph's delay plus its draw and fill (380 + 200 ms). */
export const handWriteMs = (glyphs: number) => (revealDelays(glyphs).at(-1) ?? 0) + 600;

/** Writes itself in only when it just appeared; a reloaded board shows the text at once. */
function HandBody({ shape }: { shape: HandShape }) {
  const p = shape.props;
  const [animate, setAnimate] = useState(() => drawInMode(shape.meta?.appear_at, Date.now(), false) !== "none");
  // The write-on is CSS, and CSS animations replay when tldraw re-shows a culled shape; switch it off once played.
  useEffect(() => {
    if (!animate) return;
    const t = setTimeout(() => setAnimate(false), handWriteMs(p.text.length));
    return () => clearTimeout(t);
  }, [animate, p.text.length]);
  return <HandwritingText text={p.text} fontPx={p.fontPx} maxWidth={p.w} fontUrl={p.fontUrl || null} ink="#1C1D22" ai={p.ai} seed={p.seed || shape.id} animate={animate} />;
}

function FreeformBody({ shape }: { shape: FreeformShape }) {
  const drawRef = useDrawIn<HTMLDivElement>(shape.meta?.appear_at);
  return <div ref={drawRef} style={{ width: shape.props.w, height: shape.props.h, color: inkVar(shape.props.ai) }} dangerouslySetInnerHTML={{ __html: shape.props.svg }} />;
}

export class FreeformShapeUtil extends BoxUtil<FreeformShape> {
  static override type = SHAPE_TYPES.freeform;
  static override props: RecordProps<FreeformShape> = CHALK_SHAPE_PROPS[SHAPE_TYPES.freeform];
  getDefaultProps(): FreeformShape["props"] { return { svg: "", w: 200, h: 100, ai: true }; }
  component(shape: FreeformShape) {
    return <HTMLContainer><FreeformBody shape={shape} /></HTMLContainer>;
  }
  override toSvg(shape: FreeformShape) {
    return <g dangerouslySetInnerHTML={{ __html: freeformExportSvg(shape.props.svg, shape.props.w, shape.props.h, shape.props.ai) }} />;
  }
}

/** Pass to <Tldraw shapeUtils={CHALK_SHAPE_UTILS} />. */
export const CHALK_SHAPE_UTILS = [ComponentShapeUtil, StickerShapeUtil, FormulaShapeUtil, HandShapeUtil, FreeformShapeUtil];
