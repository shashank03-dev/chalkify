"use client";
// Custom tldraw shapes for library components, stickers, formulas (with meaning cards),
// handwriting and library-miss diagrams (spec 4.6, 4.7, 4.9, 4.12).
import { useEffect, useMemo, useState } from "react";
import { HTMLContainer, Rectangle2d, ShapeUtil, resizeBox, useEditor, useValue, type RecordProps, type TLResizeInfo, type TLShape, type TLShapePartial } from "tldraw";
import { boiled, grainFilter, withoutGrain } from "../../library/design";
import { registry } from "../../library/registry";
import { getSticker } from "../../library/stickers";
import { restyle } from "../../library/svg";
import { BOIL_FAR, BOIL_MIN_ZOOM, boilCss, staticMarkup } from "../animation/boil";
import { drawInMode, useDrawIn } from "../animation/drawIn";
import { HandwritingText } from "../handwriting/HandwritingText";
import { aiInkTint, revealDelays } from "../handwriting/handwriting";
import { exportInk, formulaExportSvg, freeformExportSvg, handExportSvg } from "../../export/shapeSvg";
import { SHAPE_TYPES } from "./mapping";
import { CHALK_SHAPE_PROPS } from "./schema";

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

/** A component's parts as SVG markup, `draw` wrapping the renderer (boiled() on screen). Null if unknown or broken. */
function componentSvg(p: ComponentShape["props"], draw: (render: () => string) => string = (render) => render()) {
  const c = registry.get(p.component, p.version);
  if (!c) return null;
  const params = parseParams(p.params);
  try {
    return { def: c.definition, svg: draw(() => c.render(params).map((x) => `<g data-part="${x.id}">${x.svg}</g>`).join("")) };
  } catch { return null; }
}

function ComponentBody({ shape }: { shape: ComponentShape }) {
  const p = shape.props;
  const m = useMemo(() => componentSvg(p, boiled), [p]);
  const drawRef = useDrawIn<SVGSVGElement>(shape.meta?.appear_at);
  if (!m) return <div role="img" aria-label={p.component} style={{ width: p.w, height: p.h, border: "2px dashed var(--color-muted, #6B6F7B)" }} />;
  return (
    <svg ref={drawRef} width={p.w} height={p.h} viewBox={`0 0 ${m.def.bbox.w} ${m.def.bbox.h}`} role="img" aria-label={m.def.title} style={{ color: inkVar(p.ai), overflow: "visible" }} dangerouslySetInnerHTML={{ __html: m.svg }} />
  );
}

/** Page-wide, once: the crayon grain filter and the line-boil stylesheet (tldraw renders these in its canvas defs). */
function MotionDefs() {
  const editor = useEditor();
  const far = useValue("boil far", () => editor.getZoomLevel() < BOIL_MIN_ZOOM, [editor]);
  useEffect(() => { editor.getContainer().classList.toggle(BOIL_FAR, far); }, [editor, far]);
  return (
    <>
      <g dangerouslySetInnerHTML={{ __html: grainFilter() }} />
      <style>{boilCss()}</style>
    </>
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
  override getCanvasSvgDefs() { return [{ key: "chalk-motion", component: MotionDefs }]; }
  /** Export = the final static drawing: every part, boil variant 0, no grain filter (A7). */
  override toSvg(shape: ComponentShape) {
    const m = componentSvg(shape.props);
    if (!m) return null;
    return <g transform={`scale(${shape.props.w / m.def.bbox.w} ${shape.props.h / m.def.bbox.h})`} color={exportInk(shape.props.ai)} dangerouslySetInnerHTML={{ __html: withoutGrain(m.svg) }} />;
  }
}

/** Sticker files, fetched once per page. */
const stickerFiles = new Map<string, Promise<string>>();
const stickerText = (file: string) => {
  if (!stickerFiles.has(file)) stickerFiles.set(file, fetch(file).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status))))));
  return stickerFiles.get(file)!;
};

/** The sticker redrawn in the house style (100x100 art), boiling. Mounts once the file is in, so the draw-on sees it. */
function StickerArt({ raw, label, w, h, appearAt }: { raw: string; label: string; w: number; h: number; appearAt: unknown }) {
  const svg = useMemo(() => boiled(() => restyle(raw)), [raw]);
  const drawRef = useDrawIn<SVGSVGElement>(appearAt);
  return <svg ref={drawRef} width={w} height={h} viewBox="0 0 100 100" role="img" aria-label={label} style={{ overflow: "visible" }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

function StickerBody({ shape }: { shape: StickerShape }) {
  const s = getSticker(shape.props.sticker);
  const [raw, setRaw] = useState<{ file: string; text: string } | null>(null);
  useEffect(() => {
    if (!s) return;
    let live = true;
    stickerText(s.file).then((text) => live && setRaw({ file: s.file, text }), () => live && setRaw({ file: s.file, text: "" }));
    return () => { live = false; };
  }, [s]);
  if (!s || raw?.file !== s.file) return null;
  // A file that failed to load falls back to the plain image.
  if (!raw.text) return <img src={s.file} alt={s.label} width={shape.props.w} height={shape.props.h} draggable={false} />;
  return <StickerArt raw={raw.text} label={s.label} w={shape.props.w} h={shape.props.h} appearAt={shape.meta?.appear_at} />;
}

export class StickerShapeUtil extends BoxUtil<StickerShape> {
  static override type = SHAPE_TYPES.sticker;
  static override props: RecordProps<StickerShape> = CHALK_SHAPE_PROPS[SHAPE_TYPES.sticker];
  getDefaultProps(): StickerShape["props"] { return { sticker: "cat", w: 120, h: 120 }; }
  component(shape: StickerShape) { return <HTMLContainer><StickerBody shape={shape} /></HTMLContainer>; }
  /** Inlines the sticker as drawn on the board (variant 0, no grain) so the PDF stays vector. */
  override async toSvg(shape: StickerShape) {
    const s = getSticker(shape.props.sticker);
    if (!s) return null;
    try {
      const raw = await stickerText(s.file);
      return <g transform={`scale(${shape.props.w / 100} ${shape.props.h / 100})`} dangerouslySetInnerHTML={{ __html: withoutGrain(restyle(raw)) }} />;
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
    return <g dangerouslySetInnerHTML={{ __html: freeformExportSvg(withoutGrain(staticMarkup(shape.props.svg)), shape.props.w, shape.props.h, shape.props.ai) }} />;
  }
}

/** Pass to <Tldraw shapeUtils={CHALK_SHAPE_UTILS} />. */
export const CHALK_SHAPE_UTILS = [ComponentShapeUtil, StickerShapeUtil, FormulaShapeUtil, HandShapeUtil, FreeformShapeUtil];
