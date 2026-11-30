"use client";
// The opening, once per visit: the screen is indigo, the logo's chalk draws its line and the spark lands; then a
// giant marker stroke wipes off along a loop, thinning as it goes, and the page is under it (the idea is
// extrafazant.nl's page transition; the loop and the chalk mark are ours). About 1.6 seconds. Skipped for the rest of
// the visit (sessionStorage), under reduced motion, and when the page's script is slow to arrive: the cover is painted
// before any script, so on a slow phone it was a blank indigo screen for up to 4 s. It now lifts itself after 1.2 s
// (CSS) unless the script has started it by then, and a script that comes later skips it.
// `introScript` runs before first paint, so a skipped opening never flashes.
import { gsap } from "gsap";
import { DrawSVGPlugin } from "gsap/DrawSVGPlugin";
import { useEffect, useRef } from "react";
import { MarkArt } from "./Logo";

gsap.registerPlugin(DrawSVGPlugin);

export const INTRO_KEY = "chalkify:intro";
/** The page tells its parts with these window events: the cover is up (hide what will rise), the wipe has begun. */
export const INTRO_START = "intro:start", INTRO_REVEAL = "intro:reveal";

export const introScript = `try{if(sessionStorage.getItem("${INTRO_KEY}")||matchMedia("(prefers-reduced-motion: reduce)").matches)document.documentElement.dataset.intro="seen"}catch(e){document.documentElement.dataset.intro="seen"}`;

/** A loose chalk loop across a 1000 x 1000 box: down from the top left, round a loop in the middle, out at the bottom. */
const LOOP = "M-60 170C240 -30 860 -10 930 280C1000 570 640 760 380 660C150 572 210 360 450 352C700 344 780 560 640 760C520 930 220 960 40 1070";

export function Intro() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current, html = document.documentElement;
    if (!el || html.dataset.intro === "seen") return;
    // Too late: the cover already lifted itself, so the page is showing; don't cover it again.
    if (getComputedStyle(el).visibility === "hidden") {
      try { sessionStorage.setItem(INTRO_KEY, "1"); } catch { /* private mode */ }
      html.dataset.intro = "seen";
      return;
    }
    html.dataset.intro = "playing";
    const path = el.querySelector<SVGPathElement>("[data-loop]"), ink = el.querySelector<SVGPathElement>(".logo-ink"), dot = el.querySelector(".logo-dot");
    const paper = el.querySelector(".s-intro-paper"), mark = el.querySelector(".s-intro-mark");
    const finish = () => {
      try { sessionStorage.setItem(INTRO_KEY, "1"); } catch { /* private mode: it plays again next time */ }
      html.dataset.intro = "seen";
    };
    if (!path || !ink) { finish(); return; }
    dispatchEvent(new Event(INTRO_START));
    const tl = gsap.timeline({ onComplete: finish });
    tl.set(path, { drawSVG: "0% 100%", attr: { "stroke-width": 0 } })
      .fromTo(ink, { drawSVG: "0%" }, { drawSVG: "100%", duration: 0.45, ease: "steps(8)" }, 0.05)
      .from(dot, { scale: 0, transformOrigin: "50% 50%", duration: 0.3, ease: "back.out(3)" }, 0.46)
      .add("wipe", 0.7)
      .set(path, { attr: { "stroke-width": 520 } }, "wipe")
      .to(paper, { opacity: 0, duration: 0.45, ease: "power2.out" }, "wipe")
      .to(mark, { opacity: 0, scale: 0.86, duration: 0.22, ease: "power2.in" }, "wipe")
      .call(() => { dispatchEvent(new Event(INTRO_REVEAL)); }, [], "wipe")
      .to(path, { drawSVG: "100% 100%", attr: { "stroke-width": 30 }, duration: 0.9, ease: "power1.inOut" }, "wipe");
    // A remount (React's dev double run) starts it over from a clean slate.
    return () => { tl.revert(); };
  }, []);

  return (
    <div ref={root} className="s-intro" aria-hidden="true">
      <div className="s-intro-paper" />
      <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" focusable="false">
        <path data-loop d={LOOP} fill="none" stroke="currentColor" strokeWidth="0" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <svg className="s-intro-mark" viewBox="0 0 64 64" focusable="false">
        <MarkArt />
      </svg>
    </div>
  );
}
