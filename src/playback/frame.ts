"use client";
// One frame of the board at a moment of a recording, drawn on a 2D canvas: in-app Playback
// and the MP4 export both draw with this, so the video is what Playback shows. Each drawing's look at that moment
// (draw-in step, grow-in, morph frame, boil variant, flow dots, wiggle) is rasterised once and cached; a frame places
// the cached bitmaps with the camera at that time and applies the moves.
import { moveAt, morphAt, wiggleAt } from "@/canvas/animation/frameAt";
import { MOTION } from "@/canvas/animation/motion";
import type { Move } from "@/canvas/animation/meaning";
import { DRAW_IN } from "@/canvas/animation/drawIn";
import { codeFrameAt, LookCache, lookAt, lookSvg, markupOf, planOf, rasterise, rasteriseInk, type LookKey, type Markup } from "./looks";
import { framePartsIn } from "@/library/code";
import { fitScreen, type Rec, type Scene } from "./replay";

/** Shapes Chalkify doesn't draw itself (the teacher's own ink, tldraw text and arrows): tldraw's own SVG of them. */
export type Fallback = (r: Rec) => Promise<{ svg: string; x: number; y: number; w: number; h: number } | null>;

export interface FrameOptions {
  /** When the recording started (epoch ms): drawings' appear_at and morph times are in epoch ms. */
  startedAt: number;
  background: string;
  fallback?: Fallback;
  /** In-app playback under reduced motion: drawings show whole, nothing boils or moves (the export never sets this). */
  reduced?: boolean;
}

/** Scale buckets (pixels per page unit), so a zoom glide reuses a few rasterisations instead of one per frame. */
const bucket = (s: number) => Math.min(2, 2 ** (Math.ceil(Math.log2(Math.max(1 / 64, s)) * 2) / 2));

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A move's CSS transform as a canvas transform about the drawing's centre. */
function applyMove(ctx: Ctx, css: string, cx: number, cy: number) {
  const n = Number(/-?[\d.]+/.exec(css)![0]);
  ctx.translate(cx, cy);
  if (css.startsWith("scale")) ctx.scale(n, n);
  else if (css.startsWith("rotate")) ctx.rotate((n * Math.PI) / 180);
  else ctx.translate(n, 0);
  ctx.translate(-cx, -cy);
}

const keyText = (k: LookKey) => JSON.stringify(k);

export class FrameRenderer {
  readonly cache = new LookCache();
  private markups = new Map<string, Promise<(Markup & { frames: number }) | null>>();
  private fallbacks = new Map<string, Promise<{ svg: string; x: number; y: number; w: number; h: number } | null>>();
  readonly skipped = new Set<string>();
  /** Where each drawing was drawn in the last frame (frame pixels), for clicks. */
  private placed: { id: string; x: number; y: number; w: number; h: number }[] = [];

  constructor(private readonly o: FrameOptions) {}

  private markup(rec: Rec, ver: number) {
    const id = `${rec.id}@${ver}`;
    if (!this.markups.has(id)) this.markups.set(id, (async () => { const m = await markupOf(rec); return m ? { ...m, frames: planOf(m.svg).frames } : null; })());
    return this.markups.get(id)!;
  }

  /** Draws the board of `scene` into a W x H frame. */
  async draw(ctx: Ctx, s: Scene, W: number, H: number): Promise<void> {
    const fit = fitScreen(s.screen, W, H);
    const cam = s.camera ?? { x: 0, y: 0, z: 1 };
    const k = cam.z * fit.k;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.o.background;
    ctx.fillRect(0, 0, W, H);
    this.placed = [];
    const shapes = [...s.records.values()].filter((l) => l.rec.typeName === "shape" && l.rec.parentId === s.page).sort((a, b) => (String(a.rec.index) < String(b.rec.index) ? -1 : 1));
    for (const { rec, ver, since } of shapes) {
      // One drawing that can't be drawn is left out of this frame; it never takes the rest of the board with it.
      try {
        await this.drawShape(ctx, s, rec, ver, since, cam, k, fit, W, H);
      } catch {
        this.skipped.add(String(rec.type));
      }
    }
  }

  private async drawShape(ctx: Ctx, s: Scene, rec: Rec, ver: number, since: number, cam: { x: number; y: number; z: number }, k: number, fit: { ox: number; oy: number }, W: number, H: number) {
    const t = s.t;
    const m = await this.markup(rec, ver);
    const meta = (rec.meta ?? {}) as Record<string, unknown>;
    let bmp: ImageBitmap, left: number, top: number, w: number, h: number;
    if (m) {
      left = (Number(rec.x) + cam.x) * k + fit.ox; top = (Number(rec.y) + cam.y) * k + fit.oy; w = m.w * k; h = m.h * k;
      if (left > W || top > H || left + w < 0 || top + h < 0) return; // off screen
      const key = this.lookOf(m, meta, t, since, s);
      const scale = bucket(k);
      bmp = await this.cache.get(`${rec.id}@${ver}|${keyText(key)}|${scale}`, () => rasterise(lookSvg(m.svg, key, m), m.w, m.h, scale));
    } else {
      const f = await this.fallbackOf(rec, ver);
      if (!f) { this.skipped.add(String(rec.type)); return; }
      left = (f.x + cam.x) * k + fit.ox; top = (f.y + cam.y) * k + fit.oy; w = f.w * k; h = f.h * k;
      if (left > W || top > H || left + w < 0 || top + h < 0) return;
      const scale = bucket(k);
      bmp = await this.cache.get(`${rec.id}@${ver}|ink|${scale}`, () => rasteriseInk(f.svg, f.w, f.h, scale));
    }
    ctx.save();
    try {
      for (const mo of this.o.reduced ? [] : s.motions) {
        if (mo.id !== rec.id || mo.part) continue;
        const css = ["pulse", "shake", "spin", "grow"].includes(mo.motion) ? moveAt(mo.motion as Move, t - mo.at) : null;
        if (css) applyMove(ctx, css, left + w / 2, top + h / 2);
      }
      ctx.globalAlpha = Number(rec.opacity ?? 1);
      ctx.drawImage(bmp, left, top, w, h);
    } finally {
      ctx.restore();
    }
    if (meta.origin === "ai") this.placed.push({ id: rec.id, x: left, y: top, w, h });
  }

  /** Which look a drawing has at t: a morph frame, a grow-in or draw-in step, flow dots, or a boil variant (with a wiggle). */
  private lookOf(m: Markup & { frames: number }, meta: Record<string, unknown>, t: number, since: number, s: Scene): LookKey {
    // A code drawing that is running: the step at this moment (trace.ts runAt), its new parts drawing in as on the board.
    const run = m.code ? codeFrameAt(m.code, this.o.startedAt + t) : null;
    if (run) {
      const code = run.frame, in_ = this.o.startedAt + t - run.since;
      if (this.o.reduced) return { variant: 0, code };
      if (in_ < MOTION.maxRevealMs) return { reveal: Math.floor(in_ / MOTION.frameMs), parts: framePartsIn(m.code!.data, code), code };
      return { ...lookAt(t, null, m.frames), code };
    }
    if (this.o.reduced) return m.dots ? { dots: -1 } : { variant: 0 };
    const rel = (at: unknown) => (typeof at === "number" ? at - this.o.startedAt : null);
    const morph = meta.morph as { at?: number } | undefined, mAt = rel(morph?.at);
    if (m.morph && mAt !== null) {
      const f = morphAt(m.morph.frames, t - mAt);
      if (f !== "end" && t >= mAt) return { morph: f };
    }
    if (m.dots) return { dots: Math.floor((t - since) / MOTION.frameMs) };
    const grow = meta.grow as { at?: number; parts?: string[] } | undefined, gAt = rel(grow?.at);
    if (grow?.parts?.length && gAt !== null && t >= gAt && t - gAt < MOTION.maxRevealMs) return { reveal: Math.floor((t - gAt) / MOTION.frameMs), parts: grow.parts };
    const base = lookAt(t, rel(meta.appear_at), m.frames);
    if ("reveal" in base) return base;
    const w = s.motions.findLast((x) => x.id && x.part && x.motion === "wiggle" && t - x.at < DRAW_IN.windowMs && wiggleAt(t - x.at));
    const deg = w ? wiggleAt(t - w.at) : null;
    return deg && w ? { ...base, wiggle: { part: w.part!, deg: Number(/-?[\d.]+/.exec(deg)![0]) } } : base;
  }

  private fallbackOf(rec: Rec, ver: number) {
    const id = `${rec.id}@${ver}`;
    if (!this.fallbacks.has(id)) this.fallbacks.set(id, this.o.fallback ? this.o.fallback(rec) : Promise.resolve(null));
    return this.fallbacks.get(id)!;
  }

  /** The drawing under a frame point in the last frame drawn (topmost first), or null. */
  hit(x: number, y: number): string | null {
    return this.placed.findLast((p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h)?.id ?? null;
  }
}
