"use client";
// Draw-in: every new AI drawing draws itself stroke by stroke (rough.js strokes via stroke-dash),
// fills, text and images fade in as the pen reaches them. Runs in the shape component on mount,
// never inside render(), so the SVG itself stays deterministic (diagram-design rules).
import { useLayoutEffect, useRef } from "react";

export const DRAW_IN = { windowMs: 1500, totalMs: 900, fadeMs: 250, reducedFadeMs: 150, minStrokeMs: 150, maxStrokeMs: 600 } as const;

export type DrawInMode = "draw" | "fade" | "none";

/** Only drawings that appeared just now animate, so a reload never replays the board. */
export function drawInMode(appearAt: unknown, now: number, reduced: boolean): DrawInMode {
  if (typeof appearAt !== "number" || now - appearAt > DRAW_IN.windowMs || now < appearAt - DRAW_IN.windowMs) return "none";
  return reduced ? "fade" : "draw";
}

type Animatable = Element & { animate?: Element["animate"]; style?: CSSStyleDeclaration };
const STROKES = new Set(["path", "line", "polyline", "polygon", "circle", "ellipse", "rect"]);

function isStroke(el: Element): el is SVGGeometryElement {
  const stroke = el.getAttribute("stroke");
  return STROKES.has(el.tagName.toLowerCase()) && !!stroke && stroke !== "none" && typeof (el as SVGGeometryElement).getTotalLength === "function";
}

function isFade(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === "text" || tag === "img" || el.hasAttribute("data-fade")) return true;
  const fill = el.getAttribute("fill");
  return STROKES.has(tag) && !!fill && fill !== "none" && !isStroke(el);
}

/** Starts the animation on `root`'s descendants; returns a cancel function. */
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
  const order = [...root.querySelectorAll("*")].filter((el) => isStroke(el) || isFade(el));
  const strokes = order.filter(isStroke).length;
  const strokeMs = Math.min(DRAW_IN.maxStrokeMs, Math.max(DRAW_IN.minStrokeMs, (DRAW_IN.totalMs * 2) / (strokes + 1)));
  const span = Math.max(DRAW_IN.totalMs - strokeMs, 0);
  order.forEach((el, i) => {
    const a = el as Animatable;
    if (typeof a.animate !== "function") return;
    const delay = order.length > 1 ? (i / (order.length - 1)) * span : 0;
    if (isStroke(el)) {
      let len = 0;
      try {
        len = el.getTotalLength();
      } catch {
        len = 0;
      }
      if (!(len > 0)) return;
      const prev = a.style!.strokeDasharray;
      a.style!.strokeDasharray = String(len);
      cleanups.push(() => (a.style!.strokeDasharray = prev));
      const anim = a.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: strokeMs, delay, easing: "ease-out", fill: "backwards" });
      anim.onfinish = () => (a.style!.strokeDasharray = prev);
      running.push(anim);
    } else {
      running.push(a.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DRAW_IN.fadeMs, delay, easing: "ease-in", fill: "backwards" }));
    }
  });
  return cancel;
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
