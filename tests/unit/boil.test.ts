// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { BOIL_OFF, boilCss, DRAWING, setBoilEnabled, staticMarkup } from "@/canvas/animation/boil";
import { boilMarkup, MOTION } from "@/canvas/animation/motion";

describe("line boil player", () => {
  const css = boilCss();

  it("shows only variant 0 by default and swaps 3 variants one per 10 fps frame", () => {
    expect(css).toContain('[data-boil-variant]:not([data-boil-variant="0"]){visibility:hidden}');
    // One clock for all variants; variant i is visible during frame i, at boundaries written once.
    expect(css).toContain(`[data-boil="3"]>[data-boil-variant="0"]{animation:chalk-boil-3-0 ${3 * MOTION.frameMs}ms step-end infinite}`);
    expect(css).toContain("@keyframes chalk-boil-3-0{0%{visibility:visible}33.333%{visibility:hidden}100%{visibility:hidden}}");
    expect(css).toContain("@keyframes chalk-boil-3-1{0%{visibility:hidden}33.333%{visibility:visible}66.667%{visibility:hidden}100%{visibility:hidden}}");
    expect(css).toContain("@keyframes chalk-boil-3-2{0%{visibility:hidden}66.667%{visibility:visible}100%{visibility:visible}}");
    expect(css).toContain("@keyframes chalk-boil-2-1{0%{visibility:hidden}50%{visibility:visible}100%{visibility:visible}}");
    expect(css).not.toContain("animation-delay");
  });

  it("does not boil while drawing on, when switched off, or under reduced motion", () => {
    expect(css).toContain(`.${BOIL_OFF} [data-boil-variant],[${DRAWING}] [data-boil-variant]{animation:none!important}`);
    expect(css).toContain("@media (prefers-reduced-motion: reduce){[data-boil-variant]{animation:none!important}}");
  });

  it("setBoilEnabled toggles the off class on the page or a given root", () => {
    setBoilEnabled(false);
    expect(document.documentElement.classList.contains(BOIL_OFF)).toBe(true);
    setBoilEnabled(true);
    expect(document.documentElement.classList.contains(BOIL_OFF)).toBe(false);
    const board = document.createElement("div");
    setBoilEnabled(false, board);
    expect(board.className).toBe(BOIL_OFF);
  });

  it("staticMarkup keeps variant 0 only, nested content intact", () => {
    const svg = `<svg viewBox="0 0 10 10">${boilMarkup(['<g data-fill=""><path d="M0 0"></path></g>', '<path d="M1 1"></path>', '<path d="M2 2"></path>'])}<text>x</text></svg>`;
    const out = staticMarkup(svg);
    expect(out).toContain('<g data-boil-variant="0"><g data-fill=""><path d="M0 0"></path></g></g>');
    expect(out).not.toContain("M1 1");
    expect(out).not.toContain("M2 2");
    expect(out).toContain("<text>x</text>");
    expect(staticMarkup("<svg></svg>")).toBe("<svg></svg>"); // old markup without a boil group
  });
});
