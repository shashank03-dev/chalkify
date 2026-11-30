"use client";
// A board drawing on the site: fetched once from /art (a static, cached file), then drawn on with the board's own
// stop-motion plan. `play`: drawn on like the live board when it scrolls into view. `scrub`: tied to scroll, so
// scrolling back undraws it (the parent drives it through `scrub.current(p)`). Decorative: aria-hidden.
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { DRAWING } from "@/canvas/animation/boil";
import { animateDrawIn, collect, planReveal, type Unit } from "@/canvas/animation/drawIn";
import { artUrl } from "@/site/cast";
import { pieceShown, slotReveal } from "@/site/scrub";

const files = new Map<string, Promise<string>>();
/** The file's markup for inlining: its own boil player and grain defs dropped (the page has them once). */
export function loadDrawing(name: string): Promise<string> {
  let p = files.get(name);
  if (!p) {
    p = fetch(artUrl(`draw-${name}`))
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((svg) => svg.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<defs>[\s\S]*?<\/defs>/, "").replace(/\swidth="[\d.]+"\sheight="[\d.]+"/, ""));
    p.catch(() => files.delete(name));
    files.set(name, p);
  }
  return p;
}

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A scroll-driven reveal of `root`: returns set(p) for p in 0..1, the board's frames and steps. */
export function scrubber(root: SVGSVGElement): (p: number) => void {
  const units: Unit[] = collect(root);
  const plan = planReveal(units);
  for (const u of units) if (u.kind === "stroke" && u.len !== undefined) (u.el as SVGElement).style.strokeDasharray = String(u.len);
  return (p: number) => {
    const f = Math.max(0, Math.min(1, p)) * plan.frames;
    units.forEach((u, i) => {
      const slot = plan.slots[i]!, el = u.el as SVGElement;
      if (u.kind === "stroke" && u.len === undefined) {
        [...el.children].forEach((c, j) => ((c as SVGElement).style.opacity = pieceShown(slot, j, u.steps, f) ? "" : "0"));
      } else if (u.kind === "stroke") {
        const r = slotReveal(slot, f);
        el.style.strokeDashoffset = String(u.len! * (1 - r));
        el.style.opacity = r > 0 ? "" : "0";
      } else {
        el.style.opacity = String(slotReveal(slot, f));
      }
    });
    // Still while drawn on; it boils once the drawing is whole.
    root.toggleAttribute(DRAWING, f < plan.frames);
  };
}

export function InkDrawing({ name, w, h, mode, play = false, scrub, className = "" }: {
  name: string; w: number; h: number; mode: "play" | "scrub"; play?: boolean;
  scrub?: MutableRefObject<((p: number) => void) | null>; className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const played = useRef(false);
  const [ready, setReady] = useState(false);

  // Fetched and inlined only once it is within two screens: inlining every drawing at the top of the page froze a
  // slow phone for up to half a second while the first screen was being scrolled.
  useEffect(() => {
    let alive = true;
    const start = () => void loadDrawing(name).then((markup) => {
      const el = box.current;
      if (!alive || !el) return;
      el.innerHTML = markup;
      const root = el.querySelector("svg");
      if (!root) return;
      root.setAttribute("width", "100%");
      root.setAttribute("height", "100%");
      root.setAttribute("aria-hidden", "true");
      root.setAttribute("focusable", "false");
      svg.current = root;
      if (mode === "scrub" && scrub) {
        const set = scrubber(root);
        scrub.current = reduced() ? () => set(1) : set;
        scrub.current(reduced() ? 1 : 0);
        el.dispatchEvent(new Event("ink-ready", { bubbles: true }));
      } else root.style.visibility = "hidden";
      setReady(true);
    }).catch(() => {});
    const el = box.current;
    const io = el && typeof IntersectionObserver === "function"
      ? new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) { io?.disconnect(); start(); } }, { rootMargin: "200% 0px" })
      : null;
    if (io && el) io.observe(el);
    else start();
    return () => {
      alive = false;
      io?.disconnect();
      if (scrub) scrub.current = null;
    };
  }, [name, mode, scrub]);

  // Play once, the first time the parent says it's in view and the drawing is in.
  useEffect(() => {
    if (mode !== "play" || !play || !ready || played.current) return;
    let cancel = () => {};
    const frame = requestAnimationFrame(() => {
      const root = svg.current;
      if (!root) return;
      played.current = true;
      root.style.visibility = "";
      cancel = animateDrawIn(root, reduced() ? "fade" : "draw");
    });
    return () => { cancelAnimationFrame(frame); cancel(); };
  }, [mode, play, ready]);

  return <div ref={box} aria-hidden="true" className={className} style={{ aspectRatio: `${w} / ${h}` }} />;
}
