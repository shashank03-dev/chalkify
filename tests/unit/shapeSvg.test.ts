import { describe, expect, it } from "vitest";
import { exportInk, formulaExportSvg, formulaMarkup, handExportSvg, type FormulaPayloadLike } from "@/export/shapeSvg";
import { placeFormula, toFormulaShape } from "@/layout/formula";
import { safeFrameFor, DEFAULT_PROJECTOR } from "@/canvas/safeFrame";
import { MOTION } from "@/canvas/animation/motion";

const frame = safeFrameFor(DEFAULT_PROJECTOR, { x: 0, y: 0, zoom: 1 });
const payload = (tex: string, variables: { symbol: string; meaning: string; sticker?: string | null }[]): FormulaPayloadLike =>
  JSON.parse(toFormulaShape(placeFormula({ tex, variables }, { bounds: [], lastStroke: null, safeFrame: frame })).payload);
const card = { symbol: "m", meaning: "mass", sticker: null, x: 0, y: 100, w: 300, h: 130, fontPx: 32 };

describe("formula markup", () => {
  it("handwritten formula: boil variants of the formula, each card border and each card text, in pen order", () => {
    const p = payload("F = m a", [{ symbol: "F", meaning: "net force", sticker: "cat" }, { symbol: "m", meaning: "mass" }]);
    const svg = formulaMarkup(p);
    expect(svg.match(new RegExp(`data-boil="${MOTION.boilVariants}"`, "g"))).toHaveLength(1 + 2 * 2); // formula + (border, text) per card
    expect(svg).toMatch(new RegExp(`^<svg x="${p.formula.x}" y="${p.formula.y}" width="${p.formula.w}" height="${p.formula.h}" viewBox="0 0 [\\d.]+ [\\d.]+" overflow="visible">`));
    expect(svg.indexOf("<line")).toBeGreaterThan(svg.indexOf("data-boil")); // arrows after the formula
    expect(svg.indexOf("<line")).toBeLessThan(svg.lastIndexOf("data-boil")); // and before the cards
    expect(svg).toContain('<image href="/stickers/cat.svg"');
    expect(svg).toContain('data-fade=""');
    expect(svg.match(/<image /g)).toHaveLength(p.cards.filter((c) => c.sticker).length); // stickers are not boiled
    expect(svg).not.toMatch(/NaN|<text/);
  });

  it("MathJax or stored payloads without tex nest the stored svg at the formula box", () => {
    const p = payload("\\int x\\,dx", []);
    const svg = formulaMarkup(p);
    expect(svg).toContain("data-mml-node");
    const tag = /^<svg\b[^>]*>/.exec(svg)![0];
    expect(tag.match(/\swidth=/g)).toHaveLength(1);
    expect(tag.match(/\sheight=/g)).toHaveLength(1);
    expect(tag).toContain(`width="${p.formula.w}"`);
    const old = formulaMarkup({ formula: { x: 1, y: 2, w: 30, h: 40, svg: '<svg x="9" width="10" height="11" viewBox="0 0 10 11"><path d="M0 0"/></svg>' }, cards: [], arrows: [] });
    expect(old).toBe('<svg x="1" y="2" width="30" height="40" viewBox="0 0 10 11"><path d="M0 0"/></svg>');
  });

  it("card text shrinks to fit a long meaning; Greek symbols are written as letters", () => {
    const sw = (svg: string) => Number(/<g stroke-width="([\d.]+)"/.exec(svg.slice(svg.indexOf("translate(")))![1]);
    const short = formulaMarkup({ formula: { x: 0, y: 0, w: 0, h: 0, svg: "<svg></svg>" }, cards: [card], arrows: [] });
    const long = formulaMarkup({ formula: { x: 0, y: 0, w: 0, h: 0, svg: "<svg></svg>" }, cards: [{ ...card, meaning: "the amount of matter in the object being pushed along the floor" }], arrows: [] });
    expect(sw(long)).toBeLessThan(sw(short));
    const noSize = formulaMarkup({ formula: { x: 0, y: 0, w: 0, h: 0, svg: "<svg></svg>" }, cards: [{ ...card, fontPx: undefined, symbol: "\\theta", sticker: "nope" }], arrows: [] });
    expect(noSize).not.toContain("<image");
    expect(noSize).not.toMatch(/NaN/);
  });

  it("export is the finished drawing: variant 0 only, in the export ink", () => {
    const p = payload("a^2 + b^2 = c^2", [{ symbol: "c", meaning: "longest side" }]);
    const out = formulaExportSvg(p, true);
    expect(out.startsWith(`<g color="${exportInk(true)}">`)).toBe(true);
    expect(out).not.toContain("data-boil");
    expect(formulaMarkup(p)).toContain(formulaMarkup(p, 1).slice(0, 40)); // same pen, same start
    const h = handExportSvg("Forces", 36, 900, false, "s");
    expect(h.startsWith(`<g color="${exportInk(false)}">`)).toBe(true);
    expect(h).not.toContain("data-boil");
    expect(h).toContain("<path");
  });
});
