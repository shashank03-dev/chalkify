// Line boil player for the boilMarkup() contract (motion.ts): pure CSS, registered once for the whole page.
// Base rule: only variant 0 is shown. While boiling, each variant is shown for one frame in turn (steps, 10 fps),
// so there is no React render and no JS per frame, and a culled shape that comes back simply boils on.
// No boil while a drawing draws on ([data-drawing], set by drawIn.ts), under reduced motion, or when switched off.
import { BOIL, MOTION } from "./motion";

/** Set on a drawing's root while its draw-on plays. */
export const DRAWING = "data-drawing";
/** Class that switches the boil off for everything inside it (see setBoilEnabled). */
export const BOIL_OFF = "chalk-boil-off";
/** Set on the editor container while zoomed out below BOIL_MIN_ZOOM: drawings are too small for the wobble to show. */
export const BOIL_FAR = "chalk-boil-far";
/** 200 boiling drawings all on screen (zoom ~0.1) pan at 53 fps against 60 without boil (headless Chromium). */
export const BOIL_MIN_ZOOM = 0.3;

/**
 * The page-wide stylesheet; groups of 2..MOTION.boilVariants variants boil. All variants of a group share one clock
 * (no per-variant delay) and switch at the same written boundaries, so exactly one is shown at any time.
 * The swap animates display as well as visibility: Chrome still runs the grain filter on visibility:hidden groups
 * (200 drawings on screen pan at 48 fps with visibility alone). A browser that cannot animate display still swaps
 * by visibility. When not boiling, the variants other than 0 are display:none.
 */
export function boilCss(): string {
  const v = `[${BOIL.variant}]`, rest = `${v}:not([${BOIL.variant}="0"])`;
  let css = `${rest}{display:none}`;
  for (let n = 2; n <= MOTION.boilVariants; n++) {
    const at = (i: number) => `${+((100 * i) / n).toFixed(3)}%`;
    for (let i = 0; i < n; i++) {
      const name = `chalk-boil-${n}-${i}`;
      const show = (on: boolean) => (on ? "{display:inline;visibility:visible}" : "{display:none;visibility:hidden}");
      css += `[${BOIL.group}="${n}"]>[${BOIL.variant}="${i}"]{display:inline;animation:${name} ${n * MOTION.frameMs}ms step-end infinite}`;
      css += `@keyframes ${name}{0%${show(i === 0)}${i > 0 ? at(i) + show(true) : ""}${i < n - 1 ? at(i + 1) + show(false) : ""}100%${show(i === n - 1)}}`;
    }
  }
  const still = (scope: string) => `${scope.split(",").map((x) => `${x} ${v}`).join(",")}{animation:none!important}${scope.split(",").map((x) => `${x} ${rest}`).join(",")}{display:none!important}`;
  return css + still(`.${BOIL_OFF},.${BOIL_FAR},[${DRAWING}]`) + `@media (prefers-reduced-motion: reduce){${still(":root")}}`;
}

/** Turns the line boil on or off for everything under `root` (default: the whole page). */
export function setBoilEnabled(on: boolean, root: Element = document.documentElement) {
  root.classList.toggle(BOIL_OFF, !on);
}

/** Markup with only boil variant 0 kept: the static final drawing, for export. */
export function staticMarkup(html: string): string {
  const t = document.createElement("template");
  t.innerHTML = html;
  for (const el of t.content.querySelectorAll(`[${BOIL.variant}]:not([${BOIL.variant}="0"])`)) el.remove();
  return t.innerHTML;
}
