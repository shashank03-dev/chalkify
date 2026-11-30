"use client";
// Chalk text on a board (the WebGL drawing is in ./chalkGl.ts). Put <ChalkWords> inside a host element along with a
// canvas covering it, and call useChalk: the words stay real, see-through text that keeps the layout and is what
// readers and find-in-page get, and the canvas draws them as chalk. `mode: "time"` writes them once when they come on
// screen; `mode: "scroll"` hands back a setter for the parent to drive. The pointer rubbing over the letters knocks
// dust off. Without WebGL the host is marked data-chalk="fallback" and the text shows with the CSS chalk filter.
// Reduced motion: written in full, no dust.
import { Fragment, useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import { wordTokens } from "@/site/chalk";
import { canChalk, ChalkGl } from "./chalkGl";

/** Words to be chalked. `colour` is the chalk's colour (hex); white chalk when left out. */
export function ChalkWords({ text, colour, className = "" }: { text: string; colour?: string; className?: string }) {
  return (
    <span className={className}>
      {wordTokens(text).map((w, i) => (
        <Fragment key={i}>
          {w.space && " "}
          <span data-chalk-word={colour ?? ""} className="inline-block whitespace-nowrap">{w.text}</span>
        </Fragment>
      ))}
    </span>
  );
}

/** The chalk renderer on this canvas, or null when the browser can't (no WebGL, or the shaders won't build). */
function start(c: HTMLCanvasElement): ChalkGl | null {
  if (!canChalk()) return null;
  try { return new ChalkGl(c); } catch { return null; }
}

interface ChalkOpts { mode: "time" | "scroll"; floor?: () => number; sprinkle: number }

/** The renderer on this host from now on, at the progress the parent last asked for; what stops it. */
function begin(root: HTMLElement, c: HTMLCanvasElement, pending: number, o: ChalkOpts, set: MutableRefObject<(p: number) => void>): () => void {
  const { mode, floor, sprinkle } = o;
  const gl = start(c);
  root.setAttribute("data-chalk", gl ? "gl" : "fallback");
  if (!gl) return () => root.removeAttribute("data-chalk");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  gl.sprinkle = still ? 0 : sprinkle;
  let raf = 0, last = 0, visible = false, written = false, progress = still ? 1 : 0, layFrame = 0, dead = false;

  const loop = (now: number) => {
    raf = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    gl.frame(dt);
    if (visible && !document.hidden && (gl.busy || gl.sprinkle > 0)) raf = requestAnimationFrame(loop);
    else last = 0;
  };
  const run = () => { if (!raf && !dead) raf = requestAnimationFrame(loop); };
  const lay = () => {
    layFrame = 0;
    gl.layout([...root.querySelectorAll<HTMLElement>("[data-chalk-word]")]);
    if (floor) { const f = floor(); gl.floor = Number.isFinite(f) ? f : Infinity; }
    gl.setProgress(progress, false);
    run();
  };
  // Late callers (fonts loading after an unmount) find it gone and do nothing.
  const relay = () => { if (!layFrame && !dead) layFrame = requestAnimationFrame(lay); };
  set.current = (p: number) => {
    progress = still ? 1 : p;
    gl.setProgress(progress, !still);
    run();
  };

  // Written once, by time, the first time it is seen.
  const write = () => {
    if (written) return;
    written = true;
    if (still) { set.current(1); return; }
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 2200);
      set.current(1 - (1 - k) ** 2);
      if (k < 1 && !dead) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  const io = new IntersectionObserver(([e]) => {
    visible = !!e?.isIntersecting;
    if (!visible) return;
    if (mode === "time") write();
    run();
  }, { threshold: 0.15 });
  io.observe(root);
  const ro = new ResizeObserver(relay);
  ro.observe(root);
  void document.fonts?.ready.then(relay);
  lay();
  if (still || pending) set.current(still ? 1 : pending);

  // Rubbing the letters knocks dust off them.
  let prev: { x: number; y: number } | null = null;
  const onMove = (e: PointerEvent) => {
    if (still || (e.pointerType !== "mouse" && e.pointerType !== "pen")) return;
    const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (prev) { gl.rub(x, y, Math.hypot(x - prev.x, y - prev.y)); run(); }
    prev = { x, y };
  };
  const onLeave = () => { prev = null; };
  const onVis = () => { if (!document.hidden) run(); };
  root.addEventListener("pointermove", onMove);
  root.addEventListener("pointerleave", onLeave);
  document.addEventListener("visibilitychange", onVis);
  return () => {
    cancelAnimationFrame(raf); cancelAnimationFrame(layFrame);
    io.disconnect(); ro.disconnect();
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("visibilitychange", onVis);
    dead = true;
    gl.destroy();
    root.removeAttribute("data-chalk");
  };
}

export function useChalk({ host, canvas, mode, floor, sprinkle = 5 }: {
  host: RefObject<HTMLElement | null>;
  canvas: RefObject<HTMLCanvasElement | null>;
  mode: "time" | "scroll";
  /** The floor dust settles on, css px from the canvas's top; none and it falls away. */
  floor?: () => number;
  sprinkle?: number;
}) {
  const set = useRef<(p: number) => void>(() => {});
  const opts = useRef({ mode, floor, sprinkle });

  useEffect(() => {
    const root = host.current, c = canvas.current;
    if (!root || !c) return;
    // Started only once it is within a screen of view: WebGL and the word mask (a full-size image read, redone on
    // every resize as the page above loads) cost a slow phone up to a quarter second while it was still at the top.
    let pending = 0, stop: (() => void) | null = null;
    set.current = (p: number) => { pending = p; };
    const near = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      near.disconnect();
      stop = begin(root, c, pending, opts.current, set);
    }, { rootMargin: "100% 0px" });
    near.observe(root);
    return () => {
      near.disconnect();
      stop?.();
      set.current = () => {};
    };
  }, [host, canvas]);


  return set;
}

/** A line of chalk on its own (the footer's wordmark): written once when it comes on screen, dust drifting off it. */
export function ChalkMark({ text, className = "" }: { text: string; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useChalk({ host, canvas, mode: "time", sprinkle: 22 });
  return (
    <div ref={host} aria-hidden="true" className="relative">
      <p data-chalk-text className={className}><ChalkWords text={text} /></p>
      <canvas ref={canvas} data-chalk-canvas className="pointer-events-none absolute inset-0 size-full" />
    </div>
  );
}
