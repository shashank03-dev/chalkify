"use client";
// How each drawing looks at a moment: its markup with one boil variant showing, part way
// through its draw-in or grow-in, a frame of an opening morph, its flow dots, or a part wiggling; rasterised once to an
// ImageBitmap and cached. SVG can only be decoded where there is a document, so this runs on the page.
import { collect, DRAW_IN, planReveal, type Unit } from "@/canvas/animation/drawIn";
import { BOIL, MOTION } from "@/canvas/animation/motion";
import { boilAt, revealAt } from "@/canvas/animation/frameAt";
import { BOIL_CLOCK_FRAMES } from "@/canvas/animation/boil";
import { exportInk, formulaMarkup, freeformExportSvg, type FormulaPayloadLike } from "@/export/shapeSvg";
import { handMarkup } from "@/canvas/handwriting/handwriting";
import { grainFilter, toneHex } from "@/library/design";
import { MORPH_CLASS, morphSvg, openingLookOf, openingSvg, type OpeningLook } from "@/demo/opening";
import type { Rec } from "./replay";
import { codeLayout, codeMarkup, type CodeFrame } from "@/library/code";
import { readCode, readRun, runAt, type CodeData, type RunState } from "@/board/trace";

const NS = "http://www.w3.org/2000/svg";

/**
 * A drawing's markup with all its boil variants, in its own box; an opening's morph from the step before; flow dots; a
 * code drawing's run (each frame's markup, by step).
 */
export interface Markup { svg: string; w: number; h: number; morph?: { svg: string; frames: number }; dots?: true; code?: { data: CodeData; run: RunState | null; frame: (f: CodeFrame) => string } }

/** Pictures a drawing links to (a teammate's photo), inlined: an image decoder loads nothing from outside. */
const inlined = new Map<string, Promise<string>>();
export async function inlineImages(svg: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const urls = [...new Set([...svg.matchAll(/href="((?:https?:)?\/[^"]+)"/g)].map((m) => m[1]!))];
  for (const u of urls) {
    if (!inlined.has(u)) inlined.set(u, fetchFn(u).then(async (r) => {
      if (!r.ok) return u;
      const b = await r.blob();
      return await new Promise<string>((ok) => { const f = new FileReader(); f.onload = () => ok(String(f.result)); f.readAsDataURL(b); });
    }).catch(() => u));
    svg = svg.split(`href="${u}"`).join(`href="${await inlined.get(u)!}"`);
  }
  return svg;
}

export async function markupOf(r: Rec): Promise<Markup | null> {
  const p = r.props as Record<string, unknown>, m = (r.meta ?? {}) as Record<string, unknown>;
  const w = Number(p.w), h = Number(p.h);
  if (!(w > 0 && h > 0)) return null;
  const ai = !!p.ai, ink = `color="${toneHex(m.tone) ?? exportInk(ai)}"`;
  // The crayon grain is a page-wide filter on the board: each look carries its own copy.
  const defs = `<defs>${grainFilter()}</defs>`;
  const wrap = (inner: string, vw = w, vh = h) => `<svg xmlns="${NS}" width="${w}" height="${h}" viewBox="0 0 ${vw} ${vh}" overflow="visible">${defs}<g ${ink}>${inner}</g></svg>`;
  const baseW = Number(m.base_w) || w, baseH = Number(m.base_h) || h;
  switch (r.type) {
    case "chalk-freeform": {
      const svg = String(p.svg);
      // The stored svg has its own size: replaced (not repeated, which an image decoder refuses) by the shape's.
      const nested = freeformExportSvg(svg.replace(/^<svg\b[^>]*>/, (tag) => tag.replace(/\s(?:x|y|width|height)="[^"]*"/g, "")), w, h, ai, m.tone);
      return { svg: await inlineImages(`<svg xmlns="${NS}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${defs}${nested}</svg>`), w, h, ...(svg.includes("<animateMotion") ? { dots: true as const } : {}) };
    }
    // The board wraps handwriting at w - fontPx (the box was sized layout width + fontPx).
    case "chalk-hand": return { svg: wrap(handMarkup(String(p.text), { fontPx: Number(p.fontPx), maxWidth: w - Number(p.fontPx), seed: String(p.seed || r.id) }, MOTION.boilVariants)), w, h };
    // A formula's layout keeps its first size; a resize scales it.
    case "chalk-formula": return { svg: wrap(formulaMarkup(JSON.parse(String(p.payload)) as FormulaPayloadLike, MOTION.boilVariants), baseW, baseH), w, h };
    case "chalk-opening": {
      const seed = String(p.seed || r.id), look = openingLookOf(p as never);
      const mo = m.morph as { from?: OpeningLook; dx?: number } | undefined;
      const morph = mo?.from ? morphSvg(mo.from, look, seed, mo.dx ?? 0) : null;
      return { svg: await inlineImages(wrap(openingSvg(look, seed).svg)), w, h, ...(morph ? { morph: { svg: await inlineImages(wrap(morph.svg)), frames: Math.round(morph.ms / MOTION.frameMs) } } : {}) };
    }
    case "chalk-code": {
      const data = readCode(String(p.payload));
      if (!data) return null;
      const l = codeLayout(data), frame = (f: CodeFrame) => wrap(codeMarkup(data, f), l.w, l.h);
      return { svg: frame(null), w, h, code: { data, run: readRun(m.run), frame } };
    }
    default: return null;
  }
}

/** A code drawing at epoch time `at`: the frame its run shows, and since when (null: no run, or not started yet). */
export function codeFrameAt(code: NonNullable<Markup["code"]>, at: number): { frame: { step: number; done: boolean }; since: number } | null {
  const { data, run } = code;
  if (!data.trace || !run || at < run.at) return null;
  const r = runAt(data.trace, run, at);
  return { frame: { step: r.step, done: r.done }, since: r.since };
}

/**
 * One look: a draw-in frame (all of it, or only `parts` growing in), a boil variant (with one part wiggling), a frame
 * of an opening morph, or the flow dots `dots` frames after they started.
 */
export type LookKey = ({ reveal: number; parts?: string[] } | { variant: number; wiggle?: { part: string; deg: number } }) & { code?: { step: number; done: boolean } } | { morph: number } | { dots: number };

/** The draw-in plan of a drawing's markup (the same units, in the same order, as the live board's draw-in). */
export function planOf(svg: string): { frames: number; slots: ReturnType<typeof planReveal>["slots"] } {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const p = planReveal(collect(doc.documentElement));
  return { frames: p.frames, slots: p.slots };
}

/** Which look a drawing has `t` ms into the recording, given when it appeared (null: it never draws on here). */
export function lookAt(t: number, appearAt: number | null, frames: number): { reveal: number } | { variant: number } {
  const since = appearAt === null ? Infinity : t - appearAt;
  if (since >= 0 && since < frames * MOTION.frameMs && since <= DRAW_IN.windowMs + frames * MOTION.frameMs) return { reveal: Math.floor(since / MOTION.frameMs) };
  return { variant: boilAt(t, BOIL_CLOCK_FRAMES) }; // the boil clock; a group of n variants shows clock % n
}

/** Keeps one boil variant of every group (clock % its size). */
function oneVariant(root: Element, clock: number) {
  for (const g of [...root.querySelectorAll(`[${BOIL.group}]`)]) {
    const kids = [...g.children].filter((c) => c.hasAttribute(BOIL.variant));
    for (const c of kids) if (Number(c.getAttribute(BOIL.variant)) !== clock % kids.length) c.remove();
  }
}

/** Shows each unit as far as the draw-in has got (`shown`: 0..1 per unit). */
function reveal(units: Unit[], shown: number[]) {
  units.forEach((u, i) => {
    const r = shown[i]!;
    const el = u.el as SVGElement;
    if (u.kind !== "stroke") el.setAttribute("opacity", String(r));
    else if (u.len === undefined) [...el.children].forEach((c, j) => { if (j >= Math.round(r * el.children.length)) c.setAttribute("display", "none"); });
    else {
      el.setAttribute("stroke-dasharray", String(u.len));
      el.setAttribute("stroke-dashoffset", String(u.len * (1 - r)));
      if (r === 0) el.setAttribute("opacity", "0");
    }
  });
}

/** Flow dots `frame` frames after they started, from their SMIL timing (flowSvg): each dot that is moving, where it is. */
function dotsAt(root: Element, frame: number) {
  const ms = frame * MOTION.frameMs;
  for (const c of [...root.querySelectorAll("circle")]) {
    const mo = c.querySelector("animateMotion");
    if (!mo) continue;
    const begin = parseFloat(mo.getAttribute("begin") ?? "0"), dur = parseFloat(mo.getAttribute("dur") ?? "0");
    const pts = (mo.getAttribute("path") ?? "").match(/-?[\d.]+/g)?.map(Number) ?? [];
    for (const x of [...c.children]) x.remove();
    if (ms < begin || ms >= begin + dur || pts.length < 4) { c.setAttribute("opacity", "0"); continue; }
    const at = Math.floor((ms - begin) / MOTION.frameMs) / Math.round(dur / MOTION.frameMs);
    const seg: number[] = [];
    for (let i = 2; i + 1 < pts.length; i += 2) seg.push(Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!));
    let left = at * seg.reduce((a, b) => a + b, 0), i = 0;
    while (i < seg.length - 1 && left > seg[i]!) left -= seg[i++]!;
    const u = seg[i] ? left / seg[i]! : 0;
    c.setAttribute("cx", String(pts[i * 2]! + (pts[i * 2 + 2]! - pts[i * 2]!) * u));
    c.setAttribute("cy", String(pts[i * 2 + 1]! + (pts[i * 2 + 3]! - pts[i * 2 + 1]!) * u));
    c.setAttribute("opacity", "1");
  }
}

/** The markup for one look of a drawing. */
export function lookSvg(svg: string, key: LookKey, m?: Pick<Markup, "morph" | "code">): string {
  // A code drawing's run: that step's frame, then drawn in or boiling like any drawing.
  if ("code" in key && key.code && m?.code) svg = m.code.frame(key.code);
  if ("morph" in key) {
    const doc = new DOMParser().parseFromString(m!.morph!.svg, "image/svg+xml");
    [...doc.documentElement.querySelectorAll(`.${MORPH_CLASS.frame}`)].forEach((f, i) => { if (i !== key.morph) f.remove(); else f.removeAttribute("class"); });
    for (const e of [...doc.documentElement.querySelectorAll(`.${MORPH_CLASS.end}`)]) e.remove();
    return new XMLSerializer().serializeToString(doc.documentElement);
  }
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if ("dots" in key) {
    dotsAt(root, key.dots);
    return new XMLSerializer().serializeToString(root);
  }
  oneVariant(root, "variant" in key ? key.variant : 0);
  if ("reveal" in key) {
    // A grow-in draws only its new parts; everything else is already there.
    const scope = key.parts ? key.parts.flatMap((id) => [...root.querySelectorAll(`[data-part="${CSS.escape(id)}"]`)]) : [root];
    for (const el of scope) {
      const units = collect(el);
      reveal(units, revealAt(planReveal(units).slots, key.reveal * MOTION.frameMs));
    }
  }
  if ("wiggle" in key && key.wiggle) for (const el of [...root.querySelectorAll(`[data-part="${CSS.escape(key.wiggle.part)}"]`)]) el.setAttribute("style", `transform-box:fill-box;transform-origin:center;transform:rotate(${key.wiggle.deg}deg)`);
  return new XMLSerializer().serializeToString(root);
}

/** Rasterises markup at `scale` (pixels per page unit). */
export async function rasterise(svg: string, w: number, h: number, scale: number): Promise<ImageBitmap> {
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    await img.decode();
    return await createImageBitmap(img, { resizeWidth: Math.max(1, Math.round(w * scale)), resizeHeight: Math.max(1, Math.round(h * scale)), resizeQuality: "high" });
  } catch (e) {
    throw new Error(`could not draw a look (${Math.round(w)}x${Math.round(h)} at ${scale}): ${(e as Error).message} ${svg.slice(0, 160)}`);
  } finally {
    URL.revokeObjectURL(img.src);
  }
}

/**
 * tldraw's SVG of a shape Chalkify doesn't draw (ink.ts), as a bitmap. Not through a blob: URL or
 * createImageBitmap(img) like rasterise: tldraw's SVG of typed text holds a <foreignObject>, and Chrome marks a canvas
 * that drew one that way as tainted, so the MP4 encoder refused every frame after it ("VideoFrames can't be created
 * from tainted sources", reproduced 2027-01-01 with a real recording). A data: URL drawn onto a canvas stays clean.
 */
export async function rasteriseInk(svg: string, w: number, h: number, scale: number): Promise<ImageBitmap> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const W = Math.max(1, Math.round(w * scale)), H = Math.max(1, Math.round(h * scale));
  try {
    await img.decode();
    const c = new OffscreenCanvas(W, H);
    c.getContext("2d")!.drawImage(img, 0, 0, W, H);
    return await createImageBitmap(c, { resizeWidth: W, resizeHeight: H });
  } catch (e) {
    throw new Error(`could not draw ink (${Math.round(w)}x${Math.round(h)} at ${scale}): ${(e as Error).message}`);
  }
}

/** Bitmaps by look, kept until the cache passes `maxBytes` (oldest dropped first): memory stays flat on a long talk. */
export class LookCache {
  private m = new Map<string, ImageBitmap>();
  private bytes = 0;
  constructor(private readonly maxBytes = 512 * 1024 * 1024) {}
  async get(key: string, make: () => Promise<ImageBitmap>): Promise<ImageBitmap> {
    const hit = this.m.get(key);
    if (hit) {
      this.m.delete(key);
      this.m.set(key, hit);
      return hit;
    }
    const b = await make();
    this.m.set(key, b);
    this.bytes += b.width * b.height * 4;
    for (const [k, v] of this.m) {
      if (this.bytes <= this.maxBytes || k === key) break;
      this.m.delete(k);
      this.bytes -= v.width * v.height * 4;
      v.close();
    }
    return b;
  }
  get size() { return this.m.size; }
  get used() { return this.bytes; }
}
