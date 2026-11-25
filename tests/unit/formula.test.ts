import { describe, expect, it } from "vitest";
import { placeFormula, renderFormula, segmentsCross, toFormulaShape, CARD, DEFAULT_FORMULA_FONT_PX } from "@/layout/formula";
import { renderTex, texHasError, wrapVariables } from "@/layout/mathjax";
import { rectsOverlap } from "@/layout/freeSpace";
import { buildShape } from "@/board/tldrawPort";
import { safeFrameFor, DEFAULT_PROJECTOR, rectInside } from "@/canvas/safeFrame";

const frame = safeFrameFor(DEFAULT_PROJECTOR, { x: 0, y: 0, zoom: 1 });
const FMA = { tex: "F = m \\cdot a", variables: [{ symbol: "a", meaning: "how fast speed changes" }, { symbol: "F", meaning: "push or pull" }, { symbol: "m", meaning: "how much stuff" }] };

describe("MathJax rendering", () => {
  it("wraps each variable once with \\cssId and leaves commands alone", () => {
    expect(wrapVariables("m \\cdot a + m", ["m", "a"])).toBe("\\cssId{chalk-var-0}{m} \\cdot \\cssId{chalk-var-1}{a} + m");
    expect(wrapVariables("\\mathrm{d}", ["m", "d"])).toBe("\\mathrm{\\cssId{chalk-var-1}{d}}");
  });
  it("renders SVG and reports variable x positions in reading order", () => {
    const r = renderTex("F = m \\cdot a", ["F", "m", "a"], 48);
    expect(r.svg.startsWith("<svg")).toBe(true);
    expect(r.svg).toContain('id="chalk-var-1"');
    expect(r.width).toBeGreaterThan(100);
    expect(r.varX.F).toBeLessThan(r.varX.m);
    expect(r.varX.m).toBeLessThan(r.varX.a);
    expect(r.varX.a).toBeLessThanOrEqual(r.width);
  });
  it("handles fractions and Greek variables", () => {
    const r = renderTex("v = \\frac{d}{t} + \\theta", ["v", "d", "t", "\\theta"]);
    expect(Object.keys(r.varX).sort()).toEqual(["\\theta", "d", "t", "v"].sort());
    expect(r.varX.v).toBeLessThan(r.varX["\\theta"]);
  });
});

describe("placeFormula", () => {
  it("places at full size near the last stroke, cards ordered by variable x, arrows never cross", () => {
    const p = placeFormula(FMA, { bounds: [], lastStroke: { x: 600, y: 400 }, safeFrame: frame });
    expect(p.mode).toBe("placed");
    expect(p.scale).toBe(1);
    expect(p.cards.map((c) => c.symbol)).toEqual(["F", "m", "a"]);
    for (let i = 1; i < p.cards.length; i++) expect(p.cards[i].rect.x).toBeGreaterThan(p.cards[i - 1].rect.x);
    for (let i = 0; i < p.arrows.length; i++) for (let j = i + 1; j < p.arrows.length; j++) expect(segmentsCross(p.arrows[i], p.arrows[j])).toBe(false);
    expect(rectInside(p.group, frame)).toBe(true);
    expect(p.linkArrow).toBeNull();
    expect(p.focus).toBeNull();
    // Cards get a relatable sticker by meaning: "how much stuff" -> bricks or box.
    expect(["bricks", "box"]).toContain(p.cards[1].sticker?.id);
  });

  it("avoids existing content (no overlapping layout)", () => {
    const bounds = [{ x: frame.x, y: frame.y, w: frame.w / 2, h: frame.h }];
    const p = placeFormula(FMA, { bounds, lastStroke: { x: 400, y: 400 }, safeFrame: frame });
    expect(rectsOverlap(p.group, bounds[0])).toBe(false);
    expect(rectInside(p.group, frame)).toBe(true);
  });

  it("shrinks to fit but not below the minimum readable size", () => {
    const full = placeFormula(FMA, { bounds: [], lastStroke: null, safeFrame: frame });
    const stripH = full.group.h * 0.93 + 32;
    const bounds = [{ x: frame.x, y: frame.y + stripH, w: frame.w, h: frame.h - stripH }];
    const p = placeFormula(FMA, { bounds, lastStroke: { x: 900, y: 100 }, safeFrame: frame, gap: 16 });
    expect(p.mode).toBe("shrunk");
    expect(p.scale).toBeLessThan(1);
    // Card text (32 px) is the smallest text, so it bounds the shrink at the 28 px back-row minimum.
    expect(p.scale).toBeGreaterThanOrEqual(frame.minFontPx / 32);
    for (const c of p.cards) expect(c.fontPx).toBeGreaterThanOrEqual(frame.minFontPx);
    expect(rectsOverlap(p.group, bounds[0])).toBe(false);
  });

  it("falls back to fresh space with a link arrow and a morph focus when even min size does not fit", () => {
    const full = placeFormula(FMA, { bounds: [], lastStroke: null, safeFrame: frame });
    const bounds = [{ x: frame.x, y: frame.y + full.group.h * 0.8, w: frame.w, h: frame.h - full.group.h * 0.8 }];
    const p = placeFormula(FMA, { bounds, lastStroke: { x: 500, y: 300 }, safeFrame: frame });
    expect(p.mode).toBe("fresh");
    expect(p.group.x).toBeGreaterThan(frame.x + frame.w);
    expect(p.linkArrow).toEqual({ from: { x: 500, y: 300 }, to: { x: p.group.x, y: p.group.y + p.group.h / 2 } });
    expect(p.focus).toEqual(p.group);
    for (const b of bounds) expect(rectsOverlap(p.group, b)).toBe(false);
  });

  it("handles a formula with no variables and a variable missing from the TeX", () => {
    const none = placeFormula({ tex: "1 + 1 = 2", variables: [] }, { bounds: [], lastStroke: null, safeFrame: frame });
    expect(none.cards).toEqual([]);
    expect(none.group.h).toBeCloseTo(none.formula.h);
    const miss = placeFormula({ tex: "E = mc^2", variables: [{ symbol: "q", meaning: "charge" }, { symbol: "E", meaning: "energy" }] }, { bounds: [], lastStroke: null, safeFrame: frame });
    expect(miss.cards.map((c) => c.symbol)).toEqual(["E", "q"]);
    expect(miss.cards[0].rect.w).toBe(CARD.w);
  });

  it("writes simple TeX by hand and keeps MathJax for the rest", () => {
    const hand = renderFormula("F = m \\cdot a", ["F", "m", "a"]);
    expect(hand.hand).toBe(true);
    expect(hand.svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="[\d.]+" height="[\d.]+" viewBox="0 0 [\d.]+ [\d.]+"><g stroke-width/);
    expect(hand.svg).not.toContain("data-boil"); // the stored svg is the finished drawing
    expect(hand.varX.F).toBeLessThan(hand.varX.m);
    expect(hand.varX.m).toBeLessThan(hand.varX.a);
    expect(renderFormula("F = m a").width).toBeGreaterThan(0); // default symbols and size
    const mj = renderFormula("\\int_0^1 x\\,dx", ["x"], 48);
    expect(mj.hand).toBeUndefined();
    expect(mj.svg).toContain("data-mml-node");
    // Broken TeX is outside the subset, so it still reaches MathJax and still reads as an error.
    for (const tex of ["\\frac{", "\\undefinedmacro x", "x^^2"]) expect(texHasError(renderFormula(tex).svg), tex).toBe(true);
  });

  it("stores tex and fontPx only for handwritten formulas, so the shape can re-draw its boil variants", () => {
    const a = JSON.parse(toFormulaShape(placeFormula(FMA, { bounds: [], lastStroke: null, safeFrame: frame })).payload);
    expect(a.formula).toMatchObject({ tex: FMA.tex, fontPx: DEFAULT_FORMULA_FONT_PX });
    const b = JSON.parse(toFormulaShape(placeFormula({ tex: "\\int x\\,dx", variables: [] }, { bounds: [], lastStroke: null, safeFrame: frame })).payload);
    expect(b.formula.tex).toBeUndefined();
    expect(b.formula.fontPx).toBeUndefined();
  });

  it("uses an explicit sticker when given, null when unknown", () => {
    const p = placeFormula({ tex: "m", variables: [{ symbol: "m", meaning: "x", sticker: "cat" }] }, { bounds: [], lastStroke: null, safeFrame: frame });
    expect(p.cards[0].sticker?.id).toBe("cat");
    const q = placeFormula({ tex: "m", variables: [{ symbol: "m", meaning: "x", sticker: "nope" }] }, { bounds: [], lastStroke: null, safeFrame: frame });
    expect(q.cards[0].sticker).toBeNull();
  });
});

describe("TeX the board must not render as it is", () => {
  const formula = (tex: string) => buildShape({ kind: "formula", tex, variables: [], title: "Law" }, "seed")!;
  it("links, styles and pop-up actions never reach the page: the formula's name is written instead", () => {
    for (const tex of ["\\href{javascript:alert(1)}{x}", "\\style{background:red}{x}", "\\class{a}{x}", "\\cssId{a}{x}", "\\require{action}x", "\\mathtip{a}{b}", "\\toggle{a}{b}\\endtoggle", "\\unicode{x41} + \\href{https://e.x}{y}"]) {
      const b = formula(tex);
      expect(b.type, tex).toBe("chalk-hand");
      expect(JSON.stringify(b.props), tex).not.toMatch(/javascript|href=|style=/);
    }
  });
  it("a colour inside the TeX is a formula, not an error", () => {
    expect(texHasError(renderTex("\\color{red}{F} = m a").svg)).toBe(false);
    expect(formula("\\color{blue}{v} = \\frac{d}{t}").type).toBe("chalk-formula");
    expect(texHasError(renderTex("\\undefinedmacro x").svg)).toBe(true);
  });
});
