// The AI's own drawings ("draw_sketch"): when no doodle, library drawing or icon shows the thing (a rocket, a guitar,
// a particular machine), the model draws it as a simple line drawing in named parts, and the board renders it with
// the doodle engine, so it gets the house strokes, crayon fills, labels, stop-motion draw-on and boil like any doodle.
// The model writes each part as a few primitives in a tiny language on a 400 x 400 canvas:
//   circle cx cy r | ellipse cx cy rx ry | rect x y w h | line x1 y1 x2 y2 | path <SVG d with M L Q C Z only>
// separated by ";", each optionally ending in "bold" or "thin". Anything off-spec is dropped primitive by primitive,
// a part with nothing left is dropped, and a sketch with nothing left is no drawing (a wrong picture is worse than none).
import type { Accent, Doodle, DoodlePart, Prim, Style } from "./doodles/engine";
import { ACCENT, pathPoints } from "./doodles/engine";

export const SKETCH = {
  canvas: 400,
  /** How far outside the canvas a point may go before the primitive is dropped (the model's slight overshoot). */
  slack: 40,
  maxParts: 8,
  maxPrims: 12,
  maxTotal: 48,
  maxPath: 800,
  maxLabel: 40,
  /** The drawing is scaled so its longer side is this (doodles are drawn about 400 to 500 wide). */
  size: 360,
  pad: 12,
} as const;

export const SKETCH_FILLS = Object.keys(ACCENT) as Accent[];

/** A drawn primitive (the sketch language has no text). */
type Ink = Exclude<Prim, ["t", ...unknown[]]>;

export interface SketchPartInput { id: string; label: string; draw: string; fill?: string }

const r1 = (v: number) => Math.round(v * 10) / 10;
const NUM = /^-?\d+(?:\.\d+)?$/;
const lo = -SKETCH.slack, hi = SKETCH.canvas + SKETCH.slack;
const inRange = (v: number) => v >= lo && v <= hi;

/** A path's commands, absolute M L Q C Z only, every number in range; null when anything else is in it. */
function cleanPath(d: string): string | null {
  const t = d.trim().replace(/,/g, " ");
  if (!t || t.length > SKETCH.maxPath || !/^M/.test(t) || /[^MLQCZ\d\s.-]/.test(t)) return null;
  const ARITY: Record<string, number> = { M: 2, L: 2, Q: 4, C: 6, Z: 0 };
  const out: string[] = [];
  for (const [, cmd, args] of t.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const nums = args!.trim().split(/\s+/).filter(Boolean);
    const k = ARITY[cmd!]!;
    if (!nums.every((n) => NUM.test(n))) return null;
    const v = nums.map(Number);
    if (k === 0 ? v.length : !v.length || v.length % k) return null;
    if (!v.every(inRange)) return null;
    out.push(`${cmd}${v.length ? v.join(" ") : ""}`);
  }
  return out.length ? out.join(" ") : null;
}

/** One primitive of the sketch language, or null when it does not check out. */
export function parsePrim(src: string, fill?: Accent): Ink | null {
  const words = src.trim().split(/\s+/);
  // Trailing flags in any order: a weight, "fill" (the part's fill), or a crayon colour for this primitive alone.
  // Seen live (2026-11-27): "rect 180 160 40 200 fill" dropped a windmill's tower when only weights were read.
  let weight: "bold" | "thin" | undefined;
  for (let w = words[words.length - 1]?.toLowerCase(); words.length > 1 && w && !NUM.test(w); w = words[words.length - 1]?.toLowerCase()) {
    if (w === "bold" || w === "thin") weight = w;
    else if (SKETCH_FILLS.includes(w as Accent)) fill = w as Accent;
    else if (w !== "fill" && w !== "filled") break;
    words.pop();
  }
  const [op, ...named] = words;
  const kind = op?.toLowerCase();
  // Numbers named the SVG way ("circle cx 120 cy 280 r 60", "r=60"): the names go, the numbers stay in order.
  // Seen live (2026-12-01): a bicycle's two wheels written like this were dropped, leaving a bike with no wheels.
  const rest = kind === "path" || kind === "p" ? named : named.flatMap((x) => {
    const m = /^(?:width|height|cx|cy|rx|ry|x1|y1|x2|y2|r|x|y|w|h)(?:[=:]?(-?[\d.]+))?$/i.exec(x);
    return m ? (m[1] ? [m[1]] : []) : [x];
  });
  const nums = (n: number): number[] | null => {
    if (rest.length !== n || !rest.every((x) => NUM.test(x))) return null;
    const v = rest.map(Number);
    return v.every(inRange) ? v : null;
  };
  const style = (closed: boolean): Style | undefined => {
    const s: Style = { ...(weight ? { w: weight } : {}), ...(closed && fill ? { f: fill } : {}) };
    return Object.keys(s).length ? s : undefined;
  };
  const withStyle = <T extends unknown[]>(p: T, closed: boolean): Ink => {
    const s = style(closed);
    return (s ? [...p, s] : p) as unknown as Ink;
  };
  switch (kind) {
    case "circle": case "c": {
      const v = nums(3);
      return v && v[2]! > 0 ? withStyle(["c", v[0], v[1], v[2]], true) : null;
    }
    case "ellipse": case "e": {
      const v = nums(4);
      return v && v[2]! > 0 && v[3]! > 0 ? withStyle(["e", v[0], v[1], v[2], v[3]], true) : null;
    }
    case "rect": case "r": {
      const v = nums(4);
      return v && v[2]! > 0 && v[3]! > 0 && inRange(v[0]! + v[2]!) && inRange(v[1]! + v[3]!) ? withStyle(["r", v[0], v[1], v[2], v[3]], true) : null;
    }
    case "line": case "l": {
      const v = nums(4);
      return v && (v[0] !== v[2] || v[1] !== v[3]) ? withStyle(["l", v[0], v[1], v[2], v[3]], false) : null;
    }
    case "path": case "p": {
      const d = cleanPath(rest.join(" "));
      return d ? withStyle(["p", d], /Z\s*$/.test(d)) : null;
    }
    default: return null;
  }
}

/** Every point a primitive's ink reaches (for the drawing's box). */
function primPoints(p: Ink): { x: number; y: number }[] {
  switch (p[0]) {
    case "c": return [{ x: p[1] - p[3], y: p[2] - p[3] }, { x: p[1] + p[3], y: p[2] + p[3] }];
    case "e": return [{ x: p[1] - p[3], y: p[2] - p[4] }, { x: p[1] + p[3], y: p[2] + p[4] }];
    case "r": return [{ x: p[1], y: p[2] }, { x: p[1] + p[3], y: p[2] + p[4] }];
    case "l": return [{ x: p[1], y: p[2] }, { x: p[3], y: p[4] }];
    case "p": return pathPoints(p[1]);
  }
}

/** The primitive moved by (dx, dy) then scaled by k about the origin. */
function placePrim(p: Ink, dx: number, dy: number, k: number): Ink {
  const X = (v: number) => r1((v + dx) * k), Y = (v: number) => r1((v + dy) * k), L = (v: number) => r1(v * k);
  const tail = (n: number) => (p.length > n ? [p[n]] : []);
  switch (p[0]) {
    case "c": return ["c", X(p[1]), Y(p[2]), L(p[3]), ...tail(4)] as Ink;
    case "e": return ["e", X(p[1]), Y(p[2]), L(p[3]), L(p[4]), ...tail(5)] as Ink;
    case "r": return ["r", X(p[1]), Y(p[2]), L(p[3]), L(p[4]), ...tail(5)] as Ink;
    case "l": return ["l", X(p[1]), Y(p[2]), X(p[3]), Y(p[4]), ...tail(5)] as Ink;
    case "p": {
      let i = 0;
      const d = p[1].replace(/-?\d+(?:\.\d+)?/g, (n) => String(i++ % 2 === 0 ? X(Number(n)) : Y(Number(n))));
      return ["p", d, ...tail(2)] as Ink;
    }
  }
}

const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24);

/** A part's plain name: a count or an article in front goes ("four sails" -> "sails"), the picture shows how many. */
export function partName(label: string): string {
  const COUNT = /^(?:a|an|the|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?=\S)/i;
  let s = label.trim();
  while (COUNT.test(s)) s = s.replace(COUNT, "");
  return s;
}

/** The box of some primitives. */
function boxOf(ps: Ink[]) {
  const pts = ps.flatMap(primPoints);
  const x = Math.min(...pts.map((p) => p.x)), y = Math.min(...pts.map((p) => p.y));
  return { x, y, w: Math.max(...pts.map((p) => p.x)) - x, h: Math.max(...pts.map((p) => p.y)) - y };
}

/** How much of `b` the box `a` covers, 0 to 1. */
function covers(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / Math.max(1, b.w * b.h) : 0;
}

/** A crayon fill that covers this much of a part drawn before it is left off: the part must stay visible. */
export const HIDES = 0.5;

/**
 * The model's sketch as doodle data, trimmed to its ink and scaled to SKETCH.size, or null when no part has a
 * primitive that checks out. Part ids are made unique and safe; labels are cut to SKETCH.maxLabel.
 */
export function buildSketch(title: string, input: SketchPartInput[]): Doodle | null {
  const parts: (Omit<DoodlePart, "draw"> & { draw: Ink[] })[] = [];
  const ids = new Set<string>();
  let total = 0;
  for (const raw of input.slice(0, SKETCH.maxParts)) {
    const fill = SKETCH_FILLS.includes(raw.fill as Accent) ? (raw.fill as Accent) : undefined;
    const draw = String(raw.draw ?? "").split(";").map((s) => s.trim()).filter(Boolean).slice(0, SKETCH.maxPrims)
      .map((s) => parsePrim(s, fill)).filter((p): p is Ink => !!p).slice(0, SKETCH.maxTotal - total);
    if (!draw.length) continue;
    total += draw.length;
    const label = partName(String(raw.label ?? "").slice(0, SKETCH.maxLabel));
    // Parts with the same name are one part with one label ("wheel" twice, four "propellers"), not the word repeated.
    const twin = label && parts.find((p) => p.label.toLowerCase() === label.toLowerCase());
    if (twin) { twin.draw.push(...draw); continue; }
    let id = slug(raw.id) || "part";
    for (let n = 2; ids.has(id); n++) id = `${slug(raw.id) || "part"}_${n}`;
    ids.add(id);
    parts.push({ id, label: label || id.replace(/_/g, " "), draw });
  }
  if (!parts.length) return null;
  // A later part's fill never hides an earlier part (seen live: Saturn's filled ring covered the planet): that
  // shape is drawn as an outline.
  parts.forEach((p, j) => {
    const before = parts.slice(0, j).map((q) => boxOf(q.draw));
    p.draw = p.draw.map((q) => {
      const st = q[q.length - 1];
      if (typeof st !== "object" || !st.f || !before.some((b) => covers(boxOf([q]), b) >= HIDES)) return q;
      const { f: _f, ...rest } = st;
      return (Object.keys(rest).length ? [...q.slice(0, -1), rest] : q.slice(0, -1)) as Ink;
    });
  });
  const pts = parts.flatMap((p) => p.draw.flatMap(primPoints));
  const x0 = Math.min(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y));
  const bw = Math.max(...pts.map((p) => p.x)) - x0, bh = Math.max(...pts.map((p) => p.y)) - y0;
  // A dot or a straight line still gets a sane size: never scaled more than 3x or less than half.
  const k = Math.min(3, Math.max(0.5, SKETCH.size / Math.max(bw, bh, 1)));
  const off = SKETCH.pad / k;
  const placed = parts.map((p) => ({ ...p, draw: p.draw.map((q) => placePrim(q, off - x0, off - y0, k)) }));
  return { id: `sketch-${slug(title) || "drawing"}`, title, tags: [], w: Math.ceil(bw * k + 2 * SKETCH.pad), h: Math.ceil(bh * k + 2 * SKETCH.pad), parts: placed };
}
