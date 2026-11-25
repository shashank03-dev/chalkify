import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fontCredit, MAX_LEFT_BEARING, parseSvgFont, pathToPolylines, splitRetraces } from "@/canvas/handwriting/svgFont";
import { EMS_TECH } from "@/canvas/handwriting/emsTech";
import { HAND_GLYPHS } from "@/canvas/handwriting/handGlyphs";
import {
  advancePx, aiInkTint, glyphOf, HAND, handMarkup, handStrokes, layoutHandwriting, penGroup, prng, strokePaths, strokeWidthFor, variantsMarkup, writeMs, type HandStroke,
} from "@/canvas/handwriting/handwriting";
import { handTex, texToText } from "@/canvas/handwriting/tex";
import { MOTION } from "@/canvas/animation/motion";

const FONT = readFileSync(resolve(__dirname, "../../scripts/fonts/EMSTech.svg"), "utf8");
const font = (glyphs: string, adv = ' horiz-adv-x="500"') => `<svg><metadata>\nFont name: Test\n</metadata><font id="t"${adv}>${glyphs}</font></svg>`;

describe("SVG font parsing", () => {
  it("reads M/L/C path data, with implicit line-tos after M and flattened cubics", () => {
    expect(pathToPolylines("M 0 0 L 10 0 M5 5 6 6 7 7")).toEqual([[[0, 0], [10, 0]], [[5, 5], [6, 6], [7, 7]]]);
    const c = pathToPolylines("M0 0C0 10 10 10 10 0");
    expect(c[0]).toHaveLength(9);
    expect(c[0][8]).toEqual([10, 0]);
    expect(c[0][4][1]).toBeCloseTo(7.5);
    expect(pathToPolylines("")).toEqual([]);
  });

  it("cuts a retrace into a pen lift and keeps the spur drawn down/right", () => {
    // t: stem down, back up the stem, then the crossbar to the left and across to the right.
    expect(splitRetraces([[216, -671], [232, -6], [223, -378], [30, -378], [389, -381]])).toEqual([
      [[216, -671], [232, -6]],
      [[30, -378], [223, -378], [389, -381]],
    ]);
    // H right stem: drawn up, then one long segment back down past where it started.
    expect(splitRetraces([[0, 0], [100, 0], [100, -300], [100, 200]])).toEqual([[[0, 0], [100, 0]], [[100, -300], [100, 0], [100, 200]]]);
    // A spur drawn down then retraced up: kept where it is, the stroke goes on from the end of the retrace.
    expect(splitRetraces([[0, 0], [0, 300], [0, 100], [200, 100]])).toEqual([[[0, 0], [0, 300]], [[0, 100], [200, 100]]]);
    // A stroke that only retraces at its end loses the retrace.
    expect(splitRetraces([[0, 0], [300, 0], [100, 0]])).toEqual([[[0, 0], [300, 0]]]);
  });

  it("leaves sharp turns that do not run back over the line alone", () => {
    const v: [number, number][] = [[0, -400], [100, 0], [200, -400]];
    expect(splitRetraces(v)).toEqual([v]);
    expect(splitRetraces([[5, 5]])).toEqual([[[5, 5]]]);
    // Repeated points (zero-length segments) and a retrace that ends right at the turn are handled.
    expect(splitRetraces([[0, 0], [0, 0], [100, 0], [50, 0], [50, 100]])).toEqual([[[0, 0], [0, 0], [100, 0]], [[50, 0], [50, 100]]]);
    expect(splitRetraces([[0, 0], [300, 0], [290, 0], [290, 200]])).toEqual([[[0, 0], [300, 0]], [[290, 0], [290, 200]]]);
    expect(splitRetraces([[0, 0], [10, 0], [10, 0], [20, 0]])).toEqual([[[0, 0], [10, 0], [10, 0], [20, 0]]]);
  });

  it("parses glyphs: entities, y flipped, overhanging ink recentred, defaults and skips", () => {
    const t = parseSvgFont(font(
      '<glyph unicode="&amp;" horiz-adv-x="300" d="M 10 0 L 20 100" />' +
      '<glyph unicode="&#x3b1;" d="M 0 0 L 10 10" />' +
      '<glyph unicode="&#946;" horiz-adv-x="100" d="M 150 0 L 250 0" />' +
      '<glyph unicode="&apos;" horiz-adv-x="100" d="M 0 0 L 300 0" />' +
      '<glyph unicode=" " horiz-adv-x="378" />' +
      '<glyph unicode="ff" d="M 0 0 L 1 1" /><glyph glyph-name="nameless" d="M 0 0 L 1 1" />',
    ));
    expect(t["&"]).toEqual([300, [[10, 0, 20, -100]]]);
    expect(t["α"][0]).toBe(500); // font default advance
    expect(t["β"]).toEqual([100, [[0, 0, 100, 0]]]); // ink past the advance is centred in it
    expect(t["'"][0]).toBe(300); // ink wider than the advance widens it
    expect(t[" "]).toEqual([378, []]);
    // A narrow glyph set far right in its box loses the extra left bearing, and the same from its advance.
    expect(parseSvgFont(font('<glyph unicode="i" horiz-adv-x="250" d="M 200 0 L 230 400" />')).i).toEqual([150, [[MAX_LEFT_BEARING, 0, MAX_LEFT_BEARING + 30, -400]]]);
    expect(Object.keys(t)).toHaveLength(5);
    expect(parseSvgFont('<glyph unicode="x" d="M 0 0 L 9 0" />').x[0]).toBe(500);
  });

  it("keeps the font credit, and the committed table is exactly what the generator makes", () => {
    expect(fontCredit(FONT)).toContain("SIL Open Font License");
    expect(fontCredit(FONT)).toContain("Architects Daughter");
    expect(fontCredit("<svg/>")).toBe("");
    expect(parseSvgFont(FONT)).toEqual(EMS_TECH);
    expect(readFileSync(resolve(__dirname, "../../src/canvas/handwriting/emsTech.ts"), "utf8")).toContain("Kimberly Geswein");
  });

  it("every glyph is centerline strokes with an even number of coordinates", () => {
    for (const [ch, [adv, strokes]] of Object.entries({ ...EMS_TECH, ...HAND_GLYPHS })) {
      expect(adv, ch).toBeGreaterThan(0);
      for (const s of strokes) expect(s.length % 2 === 0 && s.length >= 4, ch).toBe(true);
    }
  });
});

describe("glyph lookup", () => {
  it("prefers the hand-drawn table, then the font, then the accent-free form, else '?'", () => {
    expect(glyphOf("F")).toBe(HAND_GLYPHS.F);
    expect(glyphOf("a")).toBe(EMS_TECH.a);
    expect(glyphOf("π")).toBe(HAND_GLYPHS["π"]);
    expect(glyphOf("Ω")).toBe(HAND_GLYPHS["Ω"]); // ohm sign -> Greek capital omega
    expect(glyphOf("µ")).toBe(HAND_GLYPHS["μ"]); // micro sign
    expect(glyphOf("ǵ")).toBe(EMS_TECH.g);
    expect(glyphOf("’")).toBe(EMS_TECH["'"]);
    expect(glyphOf("∆")).toBe(HAND_GLYPHS["Δ"]);
    expect(glyphOf("😀")).toBe(EMS_TECH["?"]);
    expect(glyphOf("日")).toBe(EMS_TECH["?"]);
  });

  it("covers the maths set the board writes", () => {
    for (const ch of "√πθαβγΔλμσωΣΩ∞→←↔≤≥≠≈·×÷±°²³δερτφ∅−") expect(glyphOf(ch), ch).not.toBe(EMS_TECH["?"]);
    for (let c = 32; c < 127; c++) expect(glyphOf(String.fromCharCode(c)), String.fromCharCode(c)).toBeDefined();
  });

  it("prng is deterministic per seed", () => {
    const a = prng("x"), b = prng("x"), c = prng("y");
    const xs = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(xs);
    expect(c()).not.toBe(xs[0]);
    for (const v of xs) expect(v >= 0 && v < 1).toBe(true);
  });
});

const inkBox = (strokes: HandStroke[]) => {
  const xs = strokes.flatMap((s) => s.pts.filter((_, i) => i % 2 === 0)), ys = strokes.flatMap((s) => s.pts.filter((_, i) => i % 2 === 1));
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};

describe("handStrokes layout", () => {
  it("is empty for empty or blank text", () => {
    expect(handStrokes("", { fontPx: 36 })).toEqual({ strokes: [], width: 0, height: 0 });
    expect(handStrokes("  \n\t ", { fontPx: 36, seed: "s" })).toEqual({ strokes: [], width: 0, height: 0 });
  });

  it("is deterministic per seed and variant; variants boil but keep size and letter positions", () => {
    const o = { fontPx: 36, maxWidth: 900, seed: "s1" };
    expect(handStrokes("Force is a push", { ...o, variant: 1 })).toEqual(handStrokes("Force is a push", { ...o, variant: 1 }));
    const v0 = handStrokes("Force is a push", o), v1 = handStrokes("Force is a push", { ...o, variant: 1 }), v2 = handStrokes("Force is a push", { ...o, variant: 2 });
    expect(v0).toEqual(handStrokes("Force is a push", { ...o, variant: 0 }));
    expect(v1.strokes).not.toEqual(v0.strokes);
    expect(v2.strokes).not.toEqual(v1.strokes);
    expect([v1.width, v1.height, v1.strokes.length]).toEqual([v0.width, v0.height, v0.strokes.length]);
    // The boil is a small wobble: no point moves more than twice the jitter plus nothing else.
    v1.strokes.forEach((s, i) => s.pts.forEach((p, k) => expect(Math.abs(p - v0.strokes[i].pts[k])).toBeLessThanOrEqual(4 * HAND.jitter * 36 + 1e-9)));
    const other = handStrokes("Force is a push", { ...o, seed: "s2" });
    expect(other.strokes).not.toEqual(v0.strokes);
    expect([other.width, other.height]).toEqual([v0.width, v0.height]);
    expect(handStrokes("abc", { fontPx: 36 })).toEqual(handStrokes("abc", { fontPx: 36, seed: "abc" })); // seed defaults to the text
  });

  it("wraps words at maxWidth on advance widths; width is the longest line", () => {
    const px = 36, words = "push or pull on an object";
    const one = handStrokes(words, { fontPx: px });
    expect(one.height).toBeCloseTo(HAND.lineHeight * px);
    expect(one.width).toBeCloseTo(advancePx(words.replace(/ /g, ""), px) + 5 * HAND.space * px);
    const two = handStrokes(words, { fontPx: px, maxWidth: one.width / 2 });
    expect(two.height).toBeGreaterThanOrEqual(2 * HAND.lineHeight * px);
    expect(two.width).toBeLessThanOrEqual(one.width / 2);
    expect(two.strokes.length).toBe(one.strokes.length);
  });

  it("breaks a word wider than the line between letters", () => {
    const px = 36, word = "Supercalifragilistic";
    const l = handStrokes(word, { fontPx: px, maxWidth: advancePx(word, px) / 3 });
    expect(l.height / (HAND.lineHeight * px)).toBeGreaterThanOrEqual(3);
    expect(l.width).toBeLessThanOrEqual(advancePx(word, px) / 3);
    expect(handStrokes("W", { fontPx: px, maxWidth: 1 }).width).toBe(advancePx("W", px)); // at least one letter per line
  });

  it("keeps all ink inside the note box the board sizes (width + 1 em, height + 0.3 em)", () => {
    const texts = ["Newton's Second Law", "jumpy quirky glyphs (g, j, p, q, y)", "a² + b² = c³", "√π θ ∞ Ω ≤ ≥ → Δ", "WAVY AWAY Mjölnir", "Photosynthesis makes glucose and oxygen from light, water and carbon dioxide"];
    for (const fontPx of [20, 36, 64]) for (const text of texts) for (const seed of ["a", "b", "c"]) for (const variant of [0, 1, 2]) {
      const l = handStrokes(text, { fontPx, maxWidth: 900, seed, variant });
      const b = inkBox(l.strokes), half = strokeWidthFor(fontPx) / 2;
      expect(b.x0 - half, text).toBeGreaterThanOrEqual(0);
      expect(b.y0 - half, text).toBeGreaterThanOrEqual(0);
      expect(b.x1 + half, text).toBeLessThanOrEqual(l.width + fontPx);
      expect(b.y1 + half, text).toBeLessThanOrEqual(l.height + 0.3 * fontPx);
    }
  });

  it("re-wrapping at (box width - fontPx) gives back the same lines the board sized", () => {
    const px = 36;
    const sameAfterResize = (text: string, maxWidth: number) => {
      const a = layoutHandwriting(text, { fontPx: px, maxWidth, seed: "k" });
      const w = Math.ceil(a.width + px);
      expect(layoutHandwriting(text, { fontPx: px, maxWidth: w - px, seed: "k" }), `${text} @ ${maxWidth}`).toEqual(a);
    };
    const w1 = advancePx("momentum", px), gap = HAND.space * px, w2 = advancePx("inertia", px);
    sameAfterResize("momentum inertia", w1 + gap + w2 - 0.4); // breaks by under half a pixel
    sameAfterResize("momentum inertia", w1 + gap + w2 + 0.4); // fits by under half a pixel
    sameAfterResize("Force is a push or a pull on an object, measured in newtons, always with a direction", 900);
    sameAfterResize("Pneumonoultramicroscopicsilicovolcanoconiosis".repeat(3), 900);
    sameAfterResize("Heading", 900);
  });

  it("writes i/j dots and full stops after the rest of their word", () => {
    const { strokes } = handStrokes("is", { fontPx: 100, seed: "d" });
    const dot = HAND.dot * 100;
    expect(strokes[0].len).toBeGreaterThan(dot); // the stem of the i first
    expect(strokes.at(-1)!.len).toBeLessThan(dot); // its dot last, after the s
    const s = handStrokes("a. b", { fontPx: 100, seed: "d" }).strokes;
    expect(s.filter((x) => x.len < dot)).toHaveLength(1);
    expect(s[EMS_TECH.a[1].length].len).toBeLessThan(dot); // the full stop ends the first word
  });

  it("stroke lengths are the polyline lengths", () => {
    for (const s of handStrokes("Zx", { fontPx: 50 }).strokes) {
      let len = 0;
      for (let i = 2; i < s.pts.length; i += 2) len += Math.hypot(s.pts[i] - s.pts[i - 2], s.pts[i + 1] - s.pts[i - 1]);
      expect(s.len).toBeCloseTo(len);
    }
  });
});

describe("markup and timing", () => {
  it("one stroke path per pen stroke, each with its own stroke and no fill", () => {
    const l = handStrokes("Hi", { fontPx: 40 });
    const svg = strokePaths(l.strokes);
    expect(svg.match(/<path /g)).toHaveLength(l.strokes.length);
    expect(svg.match(/stroke="currentColor"/g)).toHaveLength(l.strokes.length);
    expect(svg.match(/fill="none"/g)).toHaveLength(l.strokes.length);
    expect(svg).toMatch(/^<path d="M[\d.]+ [\d.]+ L/);
    expect(svg).not.toMatch(/NaN/);
    expect(strokePaths(l.strokes, "#f00")).toContain('stroke="#f00"');
    expect(penGroup(2.345, "x")).toBe('<g stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">x</g>');
  });

  it("marker width scales with size, bolder for bold, never below the hairline", () => {
    expect(strokeWidthFor(64)).toBeCloseTo(64 * HAND.stroke);
    expect(strokeWidthFor(64, true)).toBeGreaterThan(strokeWidthFor(64));
    expect(strokeWidthFor(10)).toBe(HAND.minStrokePx);
  });

  it("boil markup holds MOTION.boilVariants renders; one variant is plain static strokes", () => {
    const v = variantsMarkup((i) => `<p${i}/>`);
    expect(v).toBe(`<g data-boil="3"><g data-boil-variant="0"><p0/></g><g data-boil-variant="1"><p1/></g><g data-boil-variant="2"><p2/></g></g>`);
    expect(variantsMarkup((i) => `<p${i}/>`, 1)).toBe("<p0/>");
    const board = handMarkup("Ohm", { fontPx: 36, seed: "z" });
    expect(board).toContain(`data-boil="${MOTION.boilVariants}"`);
    const still = handMarkup("Ohm", { fontPx: 36, seed: "z" }, 1);
    expect(still).not.toContain("data-boil");
    expect(board).toContain(still.replace(/^<g[^>]*>/, "").replace(/<\/g>$/, "")); // export = variant 0
  });

  it("write-on time is MOTION.charMs per written character, capped", () => {
    expect(writeMs("")).toBe(0);
    expect(writeMs("F = ma")).toBe(4 * MOTION.charMs);
    expect(writeMs("x".repeat(500))).toBe(MOTION.maxRevealMs);
  });

  it("AI ink tint blends the teacher ink toward indigo; bad input falls back", () => {
    expect(aiInkTint("#000000")).toBe(aiInkTint("000"));
    expect(aiInkTint("nope")).toBe(aiInkTint("#1C1D22"));
    expect(aiInkTint("#FFFFFF")).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("handwritten formulas", () => {
  const ok = ["F = m a", "F = ma", "v = \\frac{d}{t}", "a^2 + b^2 = c^2", "E = mc^2", "\\sqrt{2} \\approx 1.41", "\\Delta x = v_0 t + \\frac{1}{2} a t^2", "x_1^2", "\\left( a + b \\right)^2", "\\left. x \\right|", "\\text{speed} = \\frac{\\text{distance}}{\\text{time}}", "F_{\\text{net force}} = 5\\,\\text{N}", "\\text{50\\% off}", "-x + (-y) = -3", "θ ≤ π", "\\alpha, \\; \\beta \\quad \\omega", "50\\%", "\\frac{}{x}", "^2"];
  it("lays out the TeX the board writes", () => {
    for (const tex of ok) {
      const h = handTex(tex, [], 48);
      expect(h, tex).not.toBeNull();
      expect(h!.width).toBeGreaterThan(0);
      expect(h!.markup()).not.toMatch(/NaN/);
    }
  });

  it("returns null for anything outside the subset, so MathJax takes over", () => {
    for (const tex of ["", "  ", "\\frac{", "\\undefinedmacro x", "x^^2", "x^2^3", "x_1_2", "\\sqrt[3]{x}", "a \\\\ b", "a & b", "x}", "{x", "\\text{open", "\\text{\\int}", "\\text x", "\\frac{1}", "\\left", "\\sqrt\\left(", "\\frac\\right)2", "x^", "x^}", "😀", "$x$", "\\int_0^1 x\\,dx", "\\"]) {
      expect(handTex(tex, [], 48), tex).toBeNull();
    }
  });

  it("is deterministic, boils per variant, and the static export is variant 0", () => {
    const a = handTex("F = m a", [], 48)!, b = handTex("F = m a", [], 48)!;
    expect(a.markup()).toBe(b.markup());
    expect(a.markup()).toContain(`data-boil="${MOTION.boilVariants}"`);
    const still = a.markup(1);
    expect(still).not.toContain("data-boil");
    expect(a.markup()).toContain(still.replace(/^<g[^>]*>/, "").replace(/<\/g>$/, ""));
  });

  it("superscripts are small and raised, fractions stack, roots add a radical", () => {
    const line = handTex("x", [], 48)!, sup = handTex("x^2", [], 48)!, big = handTex("x2", [], 48)!;
    expect(sup.width).toBeLessThan(big.width); // the 2 is ~60% size
    expect(sup.height).toBeGreaterThan(line.height); // and raised above the x
    const frac = handTex("\\frac{d}{t}", [], 48)!;
    expect(frac.height).toBeGreaterThan(1.6 * handTex("d", [], 48)!.height);
    expect(frac.width).toBeLessThan(2 * handTex("d", [], 48)!.width);
    expect(frac.markup(1).match(/<path /g)!.length).toBe(EMS_TECH.d[1].length + 1 + EMS_TECH.t[1].length); // d, bar, t
    const root = handTex("\\sqrt{2}", [], 48)!, two = handTex("2", [], 48)!;
    expect(root.width).toBeGreaterThan(two.width + 0.4 * 48);
    expect(root.markup(1).match(/<path /g)!.length).toBe(1 + EMS_TECH["2"][1].length);
    const sub = handTex("x_1", [], 48)!;
    expect(sub.height).toBeGreaterThan(line.height); // dropped below the baseline
  });

  it("writes the dot of an i or j after its stem", () => {
    const lens = (tex: string) => [...handTex(tex, [], 100)!.markup(1).matchAll(/d="([^"]+)"/g)].map(([, d]) => {
      const n = d.match(/-?[\d.]+/g)!.map(Number);
      let len = 0;
      for (let i = 2; i < n.length; i += 2) len += Math.hypot(n[i] - n[i - 2], n[i + 1] - n[i - 1]);
      return len;
    });
    expect(EMS_TECH.i[1][0].length).toBe(4); // the font draws the dot first
    for (const tex of ["i", "\\text{i}", "x_j"]) {
      const l = lens(tex);
      expect(l.at(-1), tex).toBeLessThan(HAND.dot * 100);
      expect(l[l.length - 2], tex).toBeGreaterThan(HAND.dot * 100);
    }
  });

  it("spaces relations and binary operators, but not a sign", () => {
    expect(handTex("a=b", [], 48)!.width).toBeCloseTo(handTex("a = b", [], 48)!.width);
    expect(handTex("a=b", [], 48)!.width).toBeGreaterThan(handTex("ab", [], 48)!.width + advancePx("=", 48));
    expect(handTex("-a", [], 48)!.width).toBeCloseTo(handTex("a", [], 48)!.width + advancePx("−", 48));
    // TeX spacing commands are space, never a drawn ";" or ",".
    const paths = (tex: string) => handTex(tex, [], 48)!.markup(1).match(/<path /g)!.length;
    expect(paths("a\\;b\\,c\\:d\\ e\\quad f\\!g")).toBe(paths("abcdefg"));
    expect(handTex("a\\;b", [], 48)!.width).toBeCloseTo(handTex("ab", [], 48)!.width + 0.28 * 48);
    expect(handTex("b-a", [], 48)!.width).toBeGreaterThan(handTex("b", [], 48)!.width + handTex("-a", [], 48)!.width - 0.3 * 48 + 0.3 * 48);
  });

  it("reports each variable's centre x in reading order, first standalone occurrence only", () => {
    const h = handTex("F = m \\cdot a + m_0", ["F", "m", "a", "\\theta"], 48)!;
    expect(Object.keys(h.varX).sort()).toEqual(["F", "a", "m"]);
    expect(h.varX.F).toBeLessThan(h.varX.m);
    expect(h.varX.m).toBeLessThan(h.varX.a);
    expect(h.varX.a).toBeLessThan(h.width);
    expect(handTex("v = \\frac{d}{t} + \\theta", ["v", "\\theta", "v_0"], 48)!.varX).toEqual({ v: expect.any(Number), "\\theta": expect.any(Number) });
  });

  it("turns TeX symbols into card text", () => {
    expect(texToText("\\theta")).toBe("θ");
    expect(texToText("v_0")).toBe("v0");
    expect(texToText("\\Delta x^{2}")).toBe("Δ x2");
    expect(texToText("a\\,b")).toBe("a b");
    expect(texToText("\\foo")).toBe("foo");
  });
});

describe("text the model or speech-to-text may send", () => {
  it("an accent typed as a separate mark is written on its letter, not as an extra \"?\"", () => {
    const one = handStrokes("café", { fontPx: 36, seed: "s" }), two = handStrokes("café", { fontPx: 36, seed: "s" });
    expect(two.width).toBeCloseTo(one.width);
    expect(two.strokes.length).toBe(one.strokes.length);
  });
  it("invisible characters (zero-width space, joiners, byte-order mark) take no room and draw nothing", () => {
    const plain = handStrokes("ab", { fontPx: 36, seed: "s" });
    for (const z of ["​", "‍", "﻿", "⁠"]) {
      const h = handStrokes(`a${z}b`, { fontPx: 36, seed: "s" });
      expect(h.width, JSON.stringify(z)).toBeCloseTo(plain.width);
      expect(h.strokes.length).toBe(plain.strokes.length);
    }
    expect(glyphOf("́")).toEqual([0, []]);
    expect(glyphOf("😀")).toEqual(glyphOf("?")); // a character the hand has no glyph for is still shown as one
  });
});

describe("TeX names that are also JavaScript object keys", () => {
  it("\\constructor, \\toString and friends are unknown TeX (MathJax decides), never drawn as code", () => {
    for (const name of ["constructor", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf"]) {
      expect(handTex(`x \\${name} y`, [], 36), name).toBeNull();
      expect(handTex(`\\text{a \\${name}}`, [], 36), name).toBeNull();
      expect(texToText(`\\${name}`)).toBe(name);
    }
  });
});
