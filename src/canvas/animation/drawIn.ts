"use client";
// Draw-in: every new AI drawing draws itself on in stop motion. The pen advances in whole 10 fps frames, stroke by
// stroke in DOM order, each stroke in a few chunky steps; fills, textures and text pop in (two-step fade) as their
// stroke completes. Only boil variant 0 is drawn on; the boil (boil.ts) starts once the draw-on is done.
// Driven from JS (Web Animations), on mount only, so a culled shape coming back never replays it, and the SVG
// itself stays deterministic (diagram-design rules).
import { useLayoutEffect, useRef } from "react";
import { BOIL, DRAW, MOTION } from "./motion";
import { DRAWING } from "./boil";

export const DRAW_IN = { windowMs: 1500, reducedFadeMs: 150, fadeFrames: 2, pxPerStep: 120, maxSteps: 4 } as const;

export type DrawInMode = "draw" | "fade" | "none";

/** Only drawings that appeared just now animate, so a reload never replays the board. */
export function drawInMode(appearAt: unknown, now: number, reduced: boolean): DrawInMode {
  if (typeof appearAt !== "number" || now - appearAt > DRAW_IN.windowMs || now < appearAt - DRAW_IN.windowMs) return "none";
  return reduced ? "fade" : "draw";
}

export type UnitKind = "stroke" | "fill" | "fade";
export interface Slot { start: number; frames: number }

/**
 * Frame plan: strokes run one after another, each over its own steps (at most DRAW_IN.maxSteps frames). When that
 * would pass the cap (MOTION.maxRevealMs, minus the closing fade) the start frames are squeezed instead, so strokes
 * overlap but each keeps its chunky steps. Fills start when the next stroke ends (they sit under it), other fades
 * when the previous stroke ends.
 */
export function planReveal(units: { kind: UnitKind; steps: number }[]): { slots: Slot[]; frames: number } {
  const budget = MOTION.maxRevealMs / MOTION.frameMs - DRAW_IN.fadeFrames;
  const len = (u: { steps: number }) => Math.min(DRAW_IN.maxSteps, Math.max(1, u.steps));
  const total = units.reduce((s, u) => s + (u.kind === "stroke" ? len(u) : 0), 0);
  const scale = total > budget ? (budget - DRAW_IN.maxSteps) / total : 1;
  const slots: Slot[] = [];
  const ends: number[] = []; // end frame of each stroke, in order
  const strokeBefore: number[] = []; // per unit: strokes seen before it
  let cum = 0;
  for (const u of units) {
    strokeBefore.push(ends.length);
    if (u.kind !== "stroke") { slots.push({ start: 0, frames: DRAW_IN.fadeFrames }); continue; }
    const start = Math.floor(cum * scale + 1e-9);
    cum += len(u);
    ends.push(start + len(u));
    slots.push({ start, frames: len(u) });
  }
  units.forEach((u, i) => {
    if (u.kind === "stroke") return;
    const k = strokeBefore[i];
    slots[i].start = u.kind === "fill" && k < ends.length ? ends[k] : (ends[k - 1] ?? 0);
  });
  return { slots, frames: Math.max(0, ...slots.map((s) => s.start + s.frames)) };
}

export interface Unit { el: Element; kind: UnitKind; steps: number; len?: number }
type Animatable = Element & { animate?: Element["animate"]; style?: CSSStyleDeclaration };
const GEOMETRY = new Set(["path", "line", "polyline", "polygon", "circle", "ellipse", "rect"]);
const inherited = (el: Element, name: string) => el.closest(`[${name}]`)?.getAttribute(name) ?? null;
const steps = (len: number) => Math.min(DRAW_IN.maxSteps, Math.max(1, Math.ceil(len / DRAW_IN.pxPerStep)));

function strokeLength(el: Element): number {
  const stroke = inherited(el, "stroke");
  if (!stroke || stroke === "none" || inherited(el, "stroke-width") === "0") return 0;
  if (el.tagName.toLowerCase() !== "line" && inherited(el, "fill") !== "none") return 0;
  try {
    const len = (el as SVGGeometryElement).getTotalLength();
    return len > 0 ? len : 0;
  } catch {
    return 0;
  }
}

/** Reveal units in DOM order. Boil variants other than 0 are skipped: they stay hidden until the boil starts. */
export function collect(root: Element, out: Unit[] = []): Unit[] {
  for (const el of root.children) {
    const v = el.getAttribute(BOIL.variant);
    if (v !== null && v !== "0") continue;
    const tag = el.tagName.toLowerCase();
    if (el.hasAttribute(DRAW.stroke)) out.push({ el, kind: "stroke", steps: Math.max(1, el.children.length) });
    else if (el.hasAttribute(DRAW.fill)) out.push({ el, kind: "fill", steps: 1 });
    else if (el.hasAttribute(DRAW.fade) || tag === "text" || tag === "img") out.push({ el, kind: "fade", steps: 1 });
    else if (GEOMETRY.has(tag)) {
      const len = strokeLength(el);
      if (len) out.push({ el, kind: "stroke", steps: steps(len), len });
      else if (inherited(el, "fill") !== "none") out.push({ el, kind: "fade", steps: 1 });
    } else collect(el, out);
  }
  return out;
}

/** Starts the animation on `root`'s descendants; returns a cancel function that restores everything. */
export function animateDrawIn(root: Element, mode: DrawInMode): () => void {
  const running: Animation[] = [];
  const cleanups: (() => void)[] = [];
  const cancel = () => {
    for (const a of running) a.cancel();
    for (const c of cleanups) c();
  };
  if (mode === "none") return cancel;
  const r = root as Animatable;
  if (mode === "fade") {
    if (typeof r.animate === "function") running.push(r.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DRAW_IN.reducedFadeMs, fill: "backwards" }));
    return cancel;
  }
  const units = collect(root);
  const plan = planReveal(units);
  const ms = MOTION.frameMs;
  const pop = (el: Animatable, start: number, frames: number, n: number) =>
    typeof el.animate === "function" && running.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: frames * ms, delay: start * ms, easing: `steps(${n}, jump-start)`, fill: "backwards" }));
  units.forEach((u, i) => {
    const { start, frames } = plan.slots[i];
    const a = u.el as Animatable;
    if (u.kind !== "stroke") pop(a, start, frames, frames);
    else if (u.len === undefined) {
      // Outline pieces: piece j appears on its own frame (pieces share a frame when the stroke was squeezed).
      [...u.el.children].forEach((p, j) => pop(p as Animatable, start + Math.floor((j * frames) / u.steps), 1, 1));
    } else if (typeof a.animate === "function") {
      const prev = a.style!.strokeDasharray;
      a.style!.strokeDasharray = String(u.len);
      const restore = () => (a.style!.strokeDasharray = prev);
      cleanups.push(restore);
      const anim = a.animate([{ strokeDashoffset: u.len }, { strokeDashoffset: 0 }], { duration: frames * ms, delay: start * ms, easing: `steps(${frames}, jump-start)`, fill: "backwards" });
      anim.onfinish = restore;
      running.push(anim);
      // Hidden until its first frame: a round cap on a not-yet-started dash would show as a lone dot.
      pop(a, start, 1, 1);
    }
  });
  // Variants other than 0 stay hidden, and the boil waits, until the last frame is on screen.
  root.setAttribute(DRAWING, "");
  const done = () => root.removeAttribute(DRAWING);
  const t = setTimeout(done, plan.frames * ms);
  cleanups.push(() => { clearTimeout(t); done(); });
  return cancel;
}

/**
 * Draws in only some parts of a drawing that is already on screen (a diagram that just grew, a node relabelled):
 * each `[data-part]` named in `parts`, in boil variant 0, gets the normal draw-on; the rest stays as it is. The
 * whole drawing holds still (no boil) until the new parts are drawn. Returns a cancel function.
 */
export function animatePartsIn(root: Element, parts: string[], mode: DrawInMode): () => void {
  const els = parts.flatMap((id) => {
    const all = [...root.querySelectorAll(`[data-part="${CSS.escape(id)}"]`)];
    const v0 = all.filter((el) => el.closest(`[${BOIL.variant}]`)?.getAttribute(BOIL.variant) === "0");
    return v0.length ? v0 : all.slice(0, 1);
  });
  if (mode === "none" || !els.length) return () => undefined;
  root.setAttribute(DRAWING, "");
  const cancels = els.map((el) => animateDrawIn(el, mode));
  const t = setTimeout(() => root.removeAttribute(DRAWING), MOTION.maxRevealMs);
  return () => {
    clearTimeout(t);
    root.removeAttribute(DRAWING);
    for (const c of cancels) c();
  };
}

const reducedNow = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Animates the element once, on mount, when the shape appeared just now. */
export function useDrawIn<T extends Element>(appearAt: unknown) {
  const ref = useRef<T>(null);
  const first = useRef(appearAt);
  useLayoutEffect(() => {
    if (!ref.current) return;
    return animateDrawIn(ref.current, drawInMode(first.current, Date.now(), reducedNow()));
  }, []);
  return ref;
}
