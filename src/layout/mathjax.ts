// MathJax tex-svg for the canvas (spec 3, 4.7). Each variable is wrapped with \cssId so its
// x position can be read back for meaning-card arrows.
import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor, type LiteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { AllPackages } from "mathjax-full/js/input/tex/AllPackages.js";
import type { LiteElement } from "mathjax-full/js/adaptors/lite/Element.js";

export interface RenderedTex {
  svg: string; // standalone <svg>, fontCache none (self-contained paths, safe for PDF)
  width: number; // px at fontPx
  height: number;
  /** Centre x (px from the left edge) of each variable that was found, keyed by symbol. */
  varX: Record<string, number>;
}

let engine: { adaptor: LiteAdaptor; doc: ReturnType<typeof mathjax.document> } | null = null;
function getEngine() {
  if (!engine) {
    const adaptor = liteAdaptor();
    RegisterHTMLHandler(adaptor);
    const doc = mathjax.document("", { InputJax: new TeX({ packages: AllPackages }), OutputJax: new SVG({ fontCache: "none" }) });
    engine = { adaptor, doc };
  }
  return engine;
}

/** TeX tokens: control words, or single characters. */
function texTokens(tex: string): string[] {
  return tex.match(/\\[a-zA-Z]+|\\.|[\s\S]/g) ?? [];
}

export const varCssId = (i: number) => `chalk-var-${i}`;

/** Wraps the first standalone occurrence of each variable symbol with \cssId. Subscripted symbols like v_0 are left whole. */
export function wrapVariables(tex: string, symbols: string[]): string {
  const toks = texTokens(tex);
  const done = new Set<number>();
  return toks
    .map((t) => {
      const i = symbols.findIndex((s, k) => !done.has(k) && s === t);
      if (i < 0) return t;
      done.add(i);
      return `\\cssId{${varCssId(i)}}{${t}}`;
    })
    .join("");
}

const TRANSLATE = /translate\(\s*(-?[\d.]+)(?:[ ,]+(-?[\d.]+))?\s*\)/;
const SCALE = /scale\(\s*(-?[\d.]+)(?:[ ,]+(-?[\d.]+))?\s*\)/;

/** MathJax never throws on bad TeX: it renders an error box (merror) or unknown macros in red. */
export function texHasError(svg: string): boolean {
  return /data-mml-node="merror"|fill="red"/.test(svg);
}

export function renderTex(tex: string, symbols: string[] = [], fontPx = 48): RenderedTex {
  const { adaptor, doc } = getEngine();
  const node = doc.convert(wrapVariables(tex, symbols), { display: true }) as LiteElement;
  const svgEl = adaptor.firstChild(node) as LiteElement;
  const vb = (adaptor.getAttribute(svgEl, "viewBox") ?? "0 0 1000 1000").split(/\s+/).map(Number);
  const unit = fontPx / 1000; // viewBox units are 1/1000 em
  const width = vb[2] * unit, height = vb[3] * unit;
  const varX: Record<string, number> = {};
  const walk = (el: LiteElement, x: number, sx: number) => {
    const tf = adaptor.getAttribute(el, "transform") ?? "";
    const tm = TRANSLATE.exec(tf), sm = SCALE.exec(tf);
    // In SVG `translate(...) scale(...)` the translate is applied in the parent's frame.
    const nx = x + (tm ? sx * Number(tm[1]) : 0);
    const nsx = sx * (sm ? Number(sm[1]) : 1);
    const id = adaptor.getAttribute(el, "id");
    const m = id ? /^chalk-var-(\d+)$/.exec(id) : null;
    if (m && symbols[Number(m[1])] !== undefined) varX[symbols[Number(m[1])]] = (nx - vb[0] + 250 * nsx) * unit; // + ~quarter em to centre a glyph
    for (const c of adaptor.childNodes(el)) if (adaptor.kind(c as LiteElement) !== "#text") walk(c as LiteElement, nx, nsx);
  };
  walk(svgEl, 0, 1);
  adaptor.setAttribute(svgEl, "width", `${width.toFixed(1)}`);
  adaptor.setAttribute(svgEl, "height", `${height.toFixed(1)}`);
  adaptor.removeAttribute(svgEl, "style");
  return { svg: adaptor.outerHTML(svgEl), width, height, varX };
}
