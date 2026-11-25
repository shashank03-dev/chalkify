// Plain shapes on request ("draw a circle", "draw a square with the word input"): the exact shape asked for, in the
// house hand (rough.js strokes through svg.ts), never a rounded box. A label, when given, is written under it.
import { HAND, handStrokes } from "../canvas/handwriting/handwriting";
import { boiled, DIAGRAM } from "./design";
import { arrow, circle, ellipse, esc, line, path, rect, text } from "./svg";

export const SHAPE_KINDS = ["circle", "square", "rectangle", "ellipse", "triangle", "diamond", "hexagon", "star", "line", "arrow"] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

/** Words the model or speaker use for a shape; anything else is not a shape. */
const SYNONYMS: Record<string, ShapeKind> = {
  round: "circle", ring: "circle", dot: "circle", box: "rectangle", rect: "rectangle", oblong: "rectangle",
  oval: "ellipse", rhombus: "diamond", hexagram: "star", "straight line": "line", pointer: "arrow",
};

/** The shape kind for a word ("Circle", " oval "), or null when it is not one. */
export function shapeKind(word: unknown): ShapeKind | null {
  if (typeof word !== "string") return null;
  const w = word.trim().toLowerCase();
  return (SHAPE_KINDS as readonly string[]).includes(w) ? (w as ShapeKind) : Object.hasOwn(SYNONYMS, w) ? SYNONYMS[w]! : null;
}

/** Size of each shape's art (before the label), padding around it, and the label line. */
export const SHAPE = { pad: 16, label: 26, labelGap: 14 } as const;
const ART: Record<ShapeKind, { w: number; h: number }> = {
  circle: { w: 240, h: 240 }, square: { w: 240, h: 240 }, rectangle: { w: 340, h: 210 }, ellipse: { w: 340, h: 210 },
  triangle: { w: 260, h: 226 }, diamond: { w: 240, h: 240 }, hexagon: { w: 260, h: 226 }, star: { w: 250, h: 240 },
  line: { w: 340, h: 24 }, arrow: { w: 340, h: 48 },
};

const f = (v: number) => (Math.round(v * 10) / 10).toString();
const poly = (pts: [number, number][]) => `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join(" L")} Z`;

function art(kind: ShapeKind, x: number, y: number, w: number, h: number): string {
  const cx = x + w / 2, cy = y + h / 2, sw = DIAGRAM.stroke.normal;
  switch (kind) {
    case "circle": return circle(cx, cy, w / 2, "none", sw);
    case "square":
    case "rectangle": return rect(x, y, w, h, "none", sw);
    case "ellipse": return ellipse(cx, cy, w / 2, h / 2, "none", sw);
    case "triangle": return path(poly([[cx, y], [x + w, y + h], [x, y + h]]), "none", sw);
    case "diamond": return path(poly([[cx, y], [x + w, cy], [cx, y + h], [x, cy]]), "none", sw);
    case "hexagon": return path(poly([[x + w / 4, y], [x + (3 * w) / 4, y], [x + w, cy], [x + (3 * w) / 4, y + h], [x + w / 4, y + h], [x, cy]]), "none", sw);
    case "star": {
      const pts: [number, number][] = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.4 : 1;
        pts.push([cx + Math.cos(a) * (w / 2) * r, y + h * 0.54 + Math.sin(a) * (h * 0.54) * r]);
      }
      return path(poly(pts), "none", sw);
    }
    case "line": return line(x, cy, x + w, cy, sw);
    case "arrow": return arrow(x, cy, x + w, cy, DIAGRAM.stroke.vector);
  }
}

/** A full standalone <svg> (boil variants inside) for the shape, and its size. Deterministic. */
export function renderShape(kind: ShapeKind, label?: string): { svg: string; w: number; h: number } {
  const a = ART[kind], p = SHAPE.pad;
  const words = label?.trim() ?? "";
  // Measured in the real lettering (+ a little for the pen's wobble): a guess per letter clipped wide words ("WWW").
  const labelW = words ? handStrokes(words, { fontPx: SHAPE.label, seed: words }).width + 2 * HAND.padLeft * SHAPE.label + 8 + 2 * p : 0;
  const w = Math.ceil(Math.max(a.w + 2 * p, labelW)), h = Math.ceil(a.h + 2 * p + (words ? SHAPE.labelGap + SHAPE.label : 0));
  const x = (w - a.w) / 2;
  const body = () => art(kind, x, p, a.w, a.h) + (words ? text(w / 2, p + a.h + SHAPE.labelGap + SHAPE.label - 4, words, SHAPE.label) : "");
  const name = esc(words ? `${kind}: ${words}` : kind);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="${name}">${boiled(body)}</svg>`, w, h };
}
