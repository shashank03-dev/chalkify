"use client";
// Custom tldraw shapes for library components, stickers, formulas (with meaning cards),
// handwriting and library-miss diagrams (spec 4.6, 4.7, 4.9, 4.12).
import { useEffect, useMemo, useState } from "react";
import { HTMLContainer, Rectangle2d, ShapeUtil, resizeBox, useEditor, useValue, type RecordProps, type TLResizeInfo, type TLShape, type TLShapePartial } from "tldraw";
import { boiled, grainFilter, toneHex, withoutGrain } from "../../library/design";
import { registry } from "../../library/registry";
import { getSticker } from "../../library/stickers";
import { restyle } from "../../library/svg";
import { BOIL_FAR, BOIL_MIN_ZOOM, boilCss, staticMarkup } from "../animation/boil";
import { safeSvg } from "../safeSvg";
import { animatePartsIn, drawInMode, useDrawIn } from "../animation/drawIn";
import { aiInkTint, handMarkup, writeMs } from "../handwriting/handwriting";
import { texToText } from "../handwriting/tex";
import { exportInk, formulaExportSvg, formulaMarkup, freeformExportSvg, handExportSvg, type FormulaPayloadLike } from "../../export/shapeSvg";
import { SHAPE_TYPES } from "./mapping";
import { CHALK_SHAPE_PROPS } from "./schema";
import { morphCss, morphSvg, OPENING, openingLookOf, openingSvg, type OpeningLook } from "@/demo/opening";
import { codeLayout, codeMarkup, framePartsIn, type CodeFrame } from "@/library/code";
import { readCode, readRun, runAt } from "@/board/trace";

declare module "tldraw" {
  interface TLGlobalShapePropsMap {
    "chalk-component": { component: string; version: string; params: string; mode: string; step: number; w: number; h: number; ai: boolean };
    "chalk-sticker": { sticker: string; w: number; h: number };
    "chalk-formula": { payload: string; w: number; h: number; ai: boolean };
    "chalk-hand": { text: string; w: number; h: number; fontPx: number; fontUrl: string; ai: boolean; seed: string };
    "chalk-freeform": { svg: string; w: number; h: number; ai: boolean };
    "chalk-code": { payload: string; w: number; h: number; ai: boolean };
    "chalk-opening": { stage: string; text: string; fontPx: number; ink: string; underline: boolean; logo: string; w: number; h: number; seed: string };
  }
}

type ComponentShape = TLShape<"chalk-component">;
type StickerShape = TLShape<"chalk-sticker">;
type FormulaShape = TLShape<"chalk-formula">;
type HandShape = TLShape<"chalk-hand">;
type FreeformShape = TLShape<"chalk-freeform">;
type OpeningShape = TLShape<"chalk-opening">;
type CodeShape = TLShape<"chalk-code">;

const inkVar = (ai: boolean) => (ai ? `var(--color-ai-ink, ${aiInkTint("#1C1D22")})` : "var(--color-ink, #1C1D22)");
/** The drawing's meaning colour (meta.tone, set by the AI) or the normal ink. */
const inkOf = (shape: { meta?: Record<string, unknown>; props: { ai: boolean } }) => toneHex(shape.meta?.tone) ?? inkVar(shape.props.ai);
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
    <svg ref={drawRef} width={p.w} height={p.h} viewBox={`0 0 ${m.def.bbox.w} ${m.def.bbox.h}`} role="img" aria-label={m.def.title} style={{ color: inkOf(shape), overflow: "visible" }} dangerouslySetInnerHTML={{ __html: m.svg }} />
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
      <style>{morphCss()}</style>
    </>
  );
}

abstract class BoxUtil<S extends ComponentShape | StickerShape | FormulaShape | HandShape | FreeformShape | OpeningShape | CodeShape> extends ShapeUtil<S> {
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

/** The formula, arrows and cards (payload relative to the group's top-left) as one SVG in pen order, with boil variants. */
function FormulaBody({ shape }: { shape: FormulaShape }) {
  const data = useMemo<FormulaPayloadLike | null>(() => { try { return JSON.parse(shape.props.payload); } catch { return null; } }, [shape.props.payload]);
  const markup = useMemo(() => (data ? safeSvg(formulaMarkup(data), true) : ""), [data]);
  const drawRef = useDrawIn<SVGSVGElement>(shape.meta?.appear_at);
  if (!data) return null;
  const written = texToText(data.formula.tex ?? "") + data.cards.map((c) => c.symbol + c.meaning).join("");
  return (
    <svg ref={drawRef} width={shape.props.w} height={shape.props.h} role="img" aria-label={[data.formula.tex, ...data.cards.map((c) => `${c.symbol}: ${c.meaning}`)].filter(Boolean).join(", ")} data-draw-ms={writeMs(written)} style={{ color: inkOf(shape), overflow: "visible" }} dangerouslySetInnerHTML={{ __html: markup }} />
  );
}

export class FormulaShapeUtil extends BoxUtil<FormulaShape> {
  static override type = SHAPE_TYPES.formula;
  static override props: RecordProps<FormulaShape> = CHALK_SHAPE_PROPS[SHAPE_TYPES.formula];
  getDefaultProps(): FormulaShape["props"] { return { payload: "", w: 200, h: 80, ai: true }; }
  component(shape: FormulaShape) { return <HTMLContainer><FormulaBody shape={shape} /></HTMLContainer>; }
  override toSvg(shape: FormulaShape) {
    try { return <g dangerouslySetInnerHTML={{ __html: safeSvg(formulaExportSvg(JSON.parse(shape.props.payload), shape.props.ai, shape.meta?.tone), true) }} />; } catch { return null; }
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
    return <g dangerouslySetInnerHTML={{ __html: handExportSvg(p.text, p.fontPx, handWrapWidth(p), p.ai, p.seed || shape.id, shape.meta?.tone) }} />;
  }
}

/** The board sized the box as layout width + fontPx, so wrapping at w - fontPx gives back the same lines. */
const handWrapWidth = (p: HandShape["props"]) => p.w - p.fontPx;

/** Handwritten strokes (boil variants) written in by the shared draw-on, once, only when just appeared. */
function HandBody({ shape }: { shape: HandShape }) {
  const p = shape.props;
  const seed = p.seed || shape.id;
  const markup = useMemo(() => handMarkup(p.text, { fontPx: p.fontPx, maxWidth: handWrapWidth(p), seed }), [p, seed]);
  const drawRef = useDrawIn<SVGSVGElement>(shape.meta?.appear_at);
  return <svg ref={drawRef} width={p.w} height={p.h} role="img" aria-label={p.text} data-draw-ms={writeMs(p.text)} style={{ color: inkOf(shape), overflow: "visible" }} dangerouslySetInnerHTML={{ __html: markup }} />;
}

function FreeformBody({ shape }: { shape: FreeformShape }) {
  const drawRef = useDrawIn<HTMLDivElement>(shape.meta?.appear_at);
  useGrowIn(drawRef, shape.meta?.grow, shape.props.svg);
  const svg = useMemo(() => safeSvg(shape.props.svg), [shape.props.svg]);
  // The stored svg has its own size; stretch it to the shape so a resize ("make it bigger") scales the picture.
  return <div ref={drawRef} className="[&>svg]:size-full" style={{ width: shape.props.w, height: shape.props.h, color: inkOf(shape) }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** A diagram that grew (add_to) or got new words: draw in just those parts, once, right after it changed. */
function useGrowIn(ref: { current: HTMLDivElement | null }, grow: unknown, svg: string) {
  useEffect(() => {
    const g = grow as { at?: unknown; parts?: unknown } | undefined;
    if (!ref.current || !g || !Array.isArray(g.parts)) return;
    const mode = drawInMode(g.at, Date.now(), window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
    return animatePartsIn(ref.current, g.parts.filter((p): p is string => typeof p === "string"), mode);
  }, [ref, grow, svg]);
}

export class FreeformShapeUtil extends BoxUtil<FreeformShape> {
  static override type = SHAPE_TYPES.freeform;
  static override props: RecordProps<FreeformShape> = CHALK_SHAPE_PROPS[SHAPE_TYPES.freeform];
  getDefaultProps(): FreeformShape["props"] { return { svg: "", w: 200, h: 100, ai: true }; }
  component(shape: FreeformShape) {
    return <HTMLContainer><FreeformBody shape={shape} /></HTMLContainer>;
  }
  override toSvg(shape: FreeformShape) {
    return <g dangerouslySetInnerHTML={{ __html: safeSvg(freeformExportSvg(withoutGrain(staticMarkup(shape.props.svg)), shape.props.w, shape.props.h, shape.props.ai, shape.meta?.tone), true) }} />;
  }
}

/**
 * A demo's opening: the step as it rests, written on when it first appears; right after a step changed, the morph
 * from the step before (meta.morph) plays once instead. A reload later shows the step, without replaying either.
 */
function OpeningBody({ shape }: { shape: OpeningShape }) {
  const p = shape.props;
  const seed = p.seed || shape.id;
  const morph = shape.meta?.morph as { from?: OpeningLook; at?: number; dx?: number } | undefined;
  const [live] = useState(() => !!morph?.from && typeof morph.at === "number" && Math.abs(Date.now() - morph.at) < OPENING.liveMs);
  const fresh = live ? morph : undefined;
  const markup = useMemo(() => {
    const look = openingLookOf(p);
    return safeSvg(fresh?.from ? morphSvg(fresh.from, look, seed, fresh.dx ?? 0).svg : openingSvg(look, seed).svg, true);
  }, [p, seed, fresh]);
  const drawRef = useDrawIn<SVGSVGElement>(shape.meta?.appear_at);
  return <svg ref={drawRef} width={p.w} height={p.h} role="img" aria-label={p.text} style={{ overflow: "visible" }} dangerouslySetInnerHTML={{ __html: markup }} />;
}

export class OpeningShapeUtil extends BoxUtil<OpeningShape> {
  static override type = SHAPE_TYPES.opening;
  static override props: RecordProps<OpeningShape> = CHALK_SHAPE_PROPS[SHAPE_TYPES.opening];
  getDefaultProps(): OpeningShape["props"] { return { stage: "name", text: "", fontPx: 96, ink: "#1C1D22", underline: false, logo: "", w: 400, h: 120, seed: "" }; }
  component(shape: OpeningShape) {
    // A new step remounts the body (key), so it decides afresh whether its morph is still live.
    return <HTMLContainer><OpeningBody key={`${shape.props.stage}:${shape.props.text}`} shape={shape} /></HTMLContainer>;
  }
  override toSvg(shape: OpeningShape) {
    return <g dangerouslySetInnerHTML={{ __html: safeSvg(staticMarkup(openingSvg(openingLookOf(shape.props), shape.props.seed || shape.id).svg), true) }} />;
  }
}

const reducedMotion = () => typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

/**
 * A code drawing: the program, and when it runs, the step showing now (runAt: from the run state and the clock
 * alone, so Playback and the export show the same step). Each new step draws in its marker, caption and changed data.
 */
function CodeBody({ shape }: { shape: CodeShape }) {
  const data = useMemo(() => readCode(shape.props.payload), [shape.props.payload]);
  const runKey = JSON.stringify(shape.meta?.run ?? null);
  const run = useMemo(() => readRun(JSON.parse(runKey)), [runKey]);
  const [now, setNow] = useState(() => Date.now());
  // A new run state (started, stepped, paused) shows at once; then the clock moves it on at each step's end.
  useEffect(() => { queueMicrotask(() => setNow(Date.now())); }, [run]);
  const at = data?.trace && run ? runAt(data.trace, run, now) : null;
  const next = at?.next ?? null;
  useEffect(() => {
    if (next === null) return;
    // At least the step's end: a timer can fire a few ms early (Firefox rounds its clock), and a clock read short of
    // the end would keep the same step and the same end, so no new timer would ever be set and the run would stall.
    const t = setTimeout(() => setNow(Math.max(Date.now(), next)), Math.max(0, next - Date.now()));
    return () => clearTimeout(t);
  }, [next]);
  const step = at?.step ?? -1, done = at?.done ?? false, since = at?.since ?? 0;
  const frame = useMemo<CodeFrame>(() => (step < 0 ? null : { step, done }), [step, done]);
  const markup = useMemo(() => (data ? codeMarkup(data, frame) : ""), [data, frame]);
  const drawRef = useDrawIn<SVGSVGElement>(shape.meta?.appear_at);
  useEffect(() => {
    if (!drawRef.current || !data || !frame) return;
    return animatePartsIn(drawRef.current, framePartsIn(data, frame), drawInMode(since, Date.now(), reducedMotion()));
  }, [drawRef, data, frame, since]);
  if (!data) return <div role="img" aria-label="Code" style={{ width: shape.props.w, height: shape.props.h, border: "2px dashed var(--color-muted, #6B6F7B)" }} />;
  const l = codeLayout(data);
  const caption = data.trace && frame ? (frame.done ? data.trace.result : data.trace.steps[frame.step]!.say) : "";
  return <svg ref={drawRef} width={shape.props.w} height={shape.props.h} viewBox={`0 0 ${l.w} ${l.h}`} role="img" aria-label={[`${data.title}${data.language ? ` (${data.language})` : ""}`, caption].filter(Boolean).join(": ")} style={{ color: inkOf(shape), overflow: "visible" }} dangerouslySetInnerHTML={{ __html: markup }} />;
}

export class CodeShapeUtil extends BoxUtil<CodeShape> {
  static override type = SHAPE_TYPES.code;
  static override props: RecordProps<CodeShape> = CHALK_SHAPE_PROPS[SHAPE_TYPES.code];
  getDefaultProps(): CodeShape["props"] { return { payload: "", w: 320, h: 200, ai: true }; }
  component(shape: CodeShape) { return <HTMLContainer><CodeBody shape={shape} /></HTMLContainer>; }
  /** Export = the program, and once it has run, its result: the last step's data with the result caption. */
  override toSvg(shape: CodeShape) {
    const d = readCode(shape.props.payload);
    if (!d) return null;
    const l = codeLayout(d);
    const f: CodeFrame = d.trace ? { step: d.trace.steps.length - 1, done: true } : null;
    return <g transform={`scale(${shape.props.w / l.w} ${shape.props.h / l.h})`} color={toneHex(shape.meta?.tone) ?? exportInk(shape.props.ai)} dangerouslySetInnerHTML={{ __html: codeMarkup(d, f, 1) }} />;
  }
}

/** Pass to <Tldraw shapeUtils={CHALK_SHAPE_UTILS} />. */
export const CHALK_SHAPE_UTILS = [ComponentShapeUtil, StickerShapeUtil, FormulaShapeUtil, HandShapeUtil, FreeformShapeUtil, OpeningShapeUtil, CodeShapeUtil];
