// Handwritten formulas: a small layout for the TeX the board's model writes (F = m a, \frac, \sqrt, ^, _,
// Greek, relations), written with the same pen as notes. Superscripts and subscripts are 60% size, raised
// or lowered; \frac stacks numerator, a drawn bar, then denominator; \sqrt draws its radical first.
// The parser is a strict whitelist: anything else returns null and the caller falls back to MathJax.
import { MOTION, variantSeed } from "../animation/motion";
import { glyphLook, glyphOf, type HandStroke, penGroup, prng, strokePaths, strokeWidthFor, variantsMarkup, writeGlyph, HAND } from "./handwriting";

/** TeX control words written as one character. */
export const TEX_SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ",
  sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", omega: "ω", Delta: "Δ", Sigma: "Σ", Omega: "Ω", sum: "Σ", infty: "∞",
  cdot: "·", times: "×", div: "÷", pm: "±", approx: "≈", neq: "≠", ne: "≠", leq: "≤", le: "≤", geq: "≥", ge: "≥",
  to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔", circ: "°", degree: "°", emptyset: "∅", varnothing: "∅",
  "%": "%", "{": "{", "}": "}", "#": "#", "&": "&", _: "_",
};
const SPACES: Record<string, number> = { ",": 0.17, ":": 0.22, ";": 0.28, " ": 0.3, quad: 1, qquad: 2, "!": 0 };
/** Own entries only: "\constructor" or "\toString" must not find Object's built-ins. */
const symbolOf = (name: string) => (Object.hasOwn(TEX_SYMBOLS, name) ? TEX_SYMBOLS[name] : undefined);
const spaceOf = (name: string) => (Object.hasOwn(SPACES, name) ? SPACES[name] : undefined);
const TEXT_MACROS = new Set(["text", "mathrm", "textrm", "mathit", "mathbf", "textbf", "operatorname", "mathsf"]);
const FRACS = new Set(["frac", "dfrac", "tfrac"]);
const REL = new Set("=<>≤≥≠≈→←↔");
const BIN = new Set("+−±×÷·");
/** Characters allowed as typed in math: everything else (\\, &, $, unknown symbols) goes to MathJax. */
const PLAIN = /^[A-Za-z0-9+\-=()[\],.\/<>!|':;?*]$/;
const SYMBOL_CHARS = new Set([...Object.values(TEX_SYMBOLS), "−"].filter((c) => c > "\x7f")); // not % # & _ { }: TeX syntax when typed

type Node =
  | { t: "ch"; ch: string; tok: string; text?: boolean }
  | { t: "row"; items: Node[] }
  | { t: "frac"; num: Node; den: Node }
  | { t: "sqrt"; body: Node }
  | { t: "scripts"; base: Node; sup?: Node; sub?: Node }
  | { t: "space"; em: number };

const fail = (): never => { throw new Error("TeX outside the handwritten subset"); };

function parse(tex: string): Node {
  const toks = tex.match(/\\[a-zA-Z]+|\\.|\s+|[\s\S]/gu) ?? [];
  let i = 0;
  const skipWs = () => { while (i < toks.length && /^\s+$/.test(toks[i])) i++; };
  const textGroup = (): Node => {
    skipWs();
    if (toks[i++] !== "{") fail();
    const items: Node[] = [];
    for (; toks[i] !== "}"; i++) {
      const t = toks[i] ?? fail();
      if (/^\s+$/.test(t)) items.push({ t: "space", em: HAND.space });
      else if (t.length === 1 || symbolOf(t.slice(1))) items.push({ t: "ch", ch: t.length === 1 ? t : symbolOf(t.slice(1))!, tok: t, text: true });
      else fail();
    }
    i++;
    return { t: "row", items };
  };
  const atom = (): Node | null => {
    const t = toks[i++];
    if (t === "{") {
      const row = parseRow(true);
      i++;
      return row;
    }
    if (t.startsWith("\\") && t.length > 1) {
      const name = t.slice(1);
      if (FRACS.has(name)) return { t: "frac", num: arg(), den: arg() };
      if (name === "sqrt") {
        skipWs();
        if (toks[i] === "[") fail(); // n-th roots: MathJax
        return { t: "sqrt", body: arg() };
      }
      if (TEXT_MACROS.has(name)) return textGroup();
      if (name === "left" || name === "right") {
        skipWs();
        if (toks[i] === ".") i++;
        return null;
      }
      const space = spaceOf(name), sym = symbolOf(name);
      if (space !== undefined) return { t: "space", em: space };
      if (sym) return { t: "ch", ch: sym, tok: t };
      return fail();
    }
    if (!PLAIN.test(t) && !SYMBOL_CHARS.has(t)) fail();
    return { t: "ch", ch: t === "-" ? "−" : t, tok: t };
  };
  const arg = (): Node => {
    skipWs();
    const t = toks[i];
    if (t === undefined || t === "}" || t === "^" || t === "_") fail();
    return atom() ?? fail();
  };
  const parseRow = (inGroup: boolean): Node => {
    const items: Node[] = [];
    while (i < toks.length) {
      const t = toks[i];
      if (t === "}") {
        if (!inGroup) fail();
        return { t: "row", items };
      }
      if (/^\s+$/.test(t)) { i++; continue; }
      if (t === "^" || t === "_") {
        i++;
        const prev = items[items.length - 1];
        const s: Extract<Node, { t: "scripts" }> = prev?.t === "scripts" ? prev : { t: "scripts", base: prev ?? { t: "row", items: [] } };
        if (prev?.t !== "scripts") items[Math.max(items.length - 1, 0)] = s;
        const key = t === "^" ? "sup" : "sub";
        if (s[key]) fail(); // double superscript
        s[key] = arg();
        continue;
      }
      const n = atom();
      if (n) items.push(n);
    }
    if (inGroup) fail(); // unbalanced {
    return { t: "row", items };
  };
  return parseRow(false);
}

type Item = { k: "glyph"; ch: string; x: number; y: number; size: number; tok?: string } | { k: "line"; pts: number[]; size: number };
interface Box { w: number; asc: number; desc: number; items: Item[] }

const inkCache = new Map<string, [number, number]>();
/** Ink extent above and below the baseline, in em; at least the x-height so rows line up. */
function inkOf(ch: string): [number, number] {
  let v = inkCache.get(ch);
  if (!v) {
    const ys = glyphOf(ch)[1].flatMap((s) => s.filter((_, i) => i % 2 === 1));
    v = [Math.max(0.46, -Math.min(0, ...ys) / 1000), Math.max(0, ...ys) / 1000];
    inkCache.set(ch, v);
  }
  return v;
}

const shift = (items: Item[], dx: number, dy: number): Item[] =>
  items.map((it) => (it.k === "glyph" ? { ...it, x: it.x + dx, y: it.y + dy } : { ...it, pts: it.pts.map((v, i) => v + (i % 2 ? dy : dx)) }));

function layout(n: Node, s: number): Box {
  switch (n.t) {
    case "space":
      return { w: n.em * s, asc: 0, desc: 0, items: [] };
    case "ch": {
      const [asc, desc] = inkOf(n.ch);
      return { w: (glyphOf(n.ch)[0] / 1000) * s, asc: asc * s, desc: desc * s, items: [{ k: "glyph", ch: n.ch, x: 0, y: 0, size: s, tok: n.tok }] };
    }
    case "row": {
      const box: Box = { w: 0, asc: 0, desc: 0, items: [] };
      n.items.forEach((c, idx) => {
        const ch = c.t === "ch" && !c.text ? c.ch : "";
        // A leading sign, or one right after an operator or "(", is unary: no space around it.
        const prev = n.items[idx - 1];
        const prevCh = prev?.t === "ch" ? prev.ch : "";
        const unary = !prev || REL.has(prevCh) || BIN.has(prevCh) || prevCh === "(";
        const pad = REL.has(ch) ? 0.25 * s : BIN.has(ch) && !unary ? 0.2 * s : 0;
        const b = layout(c, s);
        box.items.push(...shift(b.items, box.w + pad, 0));
        box.w += b.w + 2 * pad;
        box.asc = Math.max(box.asc, b.asc);
        box.desc = Math.max(box.desc, b.desc);
      });
      return box;
    }
    case "scripts": {
      const base = layout(n.base, s), ss = s * 0.6;
      const sup = n.sup ? layout(n.sup, ss) : null, sub = n.sub ? layout(n.sub, ss) : null;
      const x = base.w + 0.04 * s;
      const raise = Math.max(0.38 * s, base.asc - 0.25 * s), drop = Math.max(0.2 * s, base.desc * 0.6);
      const items = [...base.items, ...(sup ? shift(sup.items, x, -raise) : []), ...(sub ? shift(sub.items, x, drop) : [])];
      return {
        w: x + Math.max(sup?.w ?? 0, sub?.w ?? 0) + 0.04 * s,
        asc: Math.max(base.asc, sup ? raise + sup.asc : 0),
        desc: Math.max(base.desc, sub ? drop + sub.desc : 0),
        items,
      };
    }
    case "frac": {
      const fs = s * 0.85, num = layout(n.num, fs), den = layout(n.den, fs);
      const axis = -0.27 * s, gap = 0.14 * s, side = 0.08 * s;
      const barW = Math.max(num.w, den.w) + 0.2 * s;
      const numY = axis - gap - num.desc, denY = axis + gap + den.asc;
      const bar: Item = { k: "line", pts: [side, axis + 0.01 * s, side + barW, axis - 0.01 * s], size: s };
      return {
        w: barW + 2 * side,
        asc: -(numY - num.asc),
        desc: denY + den.desc,
        items: [...shift(num.items, side + (barW - num.w) / 2, numY), bar, ...shift(den.items, side + (barW - den.w) / 2, denY)],
      };
    }
    case "sqrt": {
      const body = layout(n.body, s);
      const top = -(body.asc + 0.14 * s), bottom = body.desc + 0.04 * s, h = bottom - top;
      const x0 = 0.48 * s;
      const radical: Item = { k: "line", pts: [0, top + 0.6 * h, 0.09 * s, top + 0.55 * h, 0.22 * s, bottom, 0.4 * s, top, x0 + body.w + 0.1 * s, top], size: s };
      return { w: x0 + body.w + 0.14 * s, asc: -top, desc: bottom, items: [radical, ...shift(body.items, x0, 0)] };
    }
  }
}

export interface HandTex {
  width: number;
  height: number;
  /** Centre x (px) of the first standalone occurrence of each symbol, as MathJax's varX. */
  varX: Record<string, number>;
  /** Formula strokes as markup: boil variants by default, `1` for the static export. */
  markup: (variants?: number) => string;
}

/** Hand layout for simple TeX at fontPx, or null when the TeX is outside the supported subset. */
export function handTex(tex: string, symbols: string[], fontPx: number): HandTex | null {
  let root: Node;
  try {
    root = parse(tex);
  } catch {
    return null;
  }
  const box = layout(root, fontPx);
  if (!box.items.length) return null;
  const pad = 0.15 * fontPx;
  const items = shift(box.items, pad, pad + box.asc);
  const varX: Record<string, number> = {};
  const used = new Set<number>();
  for (const it of items) {
    if (it.k !== "glyph") continue;
    const k = symbols.findIndex((sym, n) => !used.has(n) && sym === it.tok);
    if (k < 0) continue;
    used.add(k);
    varX[symbols[k]] = it.x + ((glyphOf(it.ch)[0] / 1000) * it.size) / 2;
  }
  const strokes = (variant: number): HandStroke[] => {
    const lay = prng(tex), pen = prng(`${variantSeed(tex, variant)}:pen`);
    const shear = Math.tan(((2 + lay() * 3) * Math.PI) / 180);
    return items.flatMap((it) => {
      const jitterPx = HAND.jitter * it.size;
      if (it.k === "glyph") {
        // Dots (i, j, full stop) after the rest of their letter.
        const st = writeGlyph(it.ch, it.x, it.y, it.size, shear, glyphLook(lay), pen, jitterPx), dot = HAND.dot * it.size;
        return [...st.filter((s) => s.len >= dot), ...st.filter((s) => s.len < dot)];
      }
      const pts = it.pts.map((v) => v + (pen() - 0.5) * 2 * jitterPx);
      let len = 0;
      for (let i = 2; i < pts.length; i += 2) len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
      return [{ pts, len }];
    });
  };
  return {
    width: box.w + 2 * pad,
    height: box.asc + box.desc + 2 * pad,
    varX,
    markup: (variants = MOTION.boilVariants) => penGroup(strokeWidthFor(fontPx), variantsMarkup((v) => strokePaths(strokes(v)), variants)),
  };
}

/** A TeX symbol as plain text for the meaning cards: `\theta` -> θ, `v_0` -> v0. */
export const texToText = (s: string) => s.replace(/\\([a-zA-Z]+|.)/g, (m, name: string) => symbolOf(name) ?? (spaceOf(name) !== undefined ? " " : m.slice(1))).replace(/[{}^_]/g, "");
