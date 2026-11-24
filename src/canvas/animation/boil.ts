// Line boil player for the boilMarkup() contract (motion.ts): pure CSS, registered once for the whole page.
// Base rule: only variant 0 is visible. While boiling, each variant is visible for one frame in turn (steps, 10 fps),
// so there is no React render and no JS per frame, and a culled shape that comes back simply boils on.
// No boil while a drawing draws on ([data-drawing], set by drawIn.ts), under reduced motion, or when switched off.
import { BOIL, MOTION } from "./motion";

/** Set on a drawing's root while its draw-on plays. */
export const DRAWING = "data-drawing";
/** Class that switches the boil off for everything inside it (see setBoilEnabled). */
export const BOIL_OFF = "chalk-boil-off";

/**
 * The page-wide stylesheet; groups of 2..MOTION.boilVariants variants boil. All variants of a group share one clock
 * (no per-variant delay) and switch at the same written boundaries, so exactly one is visible at any time.
 */
export function boilCss(): string {
  const v = `[${BOIL.variant}]`;
  let css = `${v}:not([${BOIL.variant}="0"]){visibility:hidden}`;
  for (let n = 2; n <= MOTION.boilVariants; n++) {
    const at = (i: number) => `${+((100 * i) / n).toFixed(3)}%`;
    for (let i = 0; i < n; i++) {
      const name = `chalk-boil-${n}-${i}`;
      const show = (on: boolean) => `{visibility:${on ? "visible" : "hidden"}}`;
      css += `[${BOIL.group}="${n}"]>[${BOIL.variant}="${i}"]{animation:${name} ${n * MOTION.frameMs}ms step-end infinite}`;
      css += `@keyframes ${name}{0%${show(i === 0)}${i > 0 ? at(i) + show(true) : ""}${i < n - 1 ? at(i + 1) + show(false) : ""}100%${show(i === n - 1)}}`;
    }
  }
  return css + `.${BOIL_OFF} ${v},[${DRAWING}] ${v}{animation:none!important}@media (prefers-reduced-motion: reduce){${v}{animation:none!important}}`;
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
