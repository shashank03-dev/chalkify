import { z } from "zod";
import { defineComponent } from "../schema";
import { arrow, circle, line, path, text } from "../svg";

const W = 640;
/** Marked points drawn at most on a number line (the model may send any number). */
const MAX_MARKS = 20;

/** v1 used `marks`; v2 renamed it to `points` (breaking, hence the major bump and a migration). */
export const numberLineV1 = defineComponent({
  id: "cmp_number_line", version: "1.0.0", title: "Number line", subject: ["maths"], grade: [5, 6, 7, 8],
  tags: ["number line", "integers", "negative", "fractions", "plot", "point"],
  params: z.object({ min: z.number().int().default(-5), max: z.number().int().default(5), marks: z.array(z.number()).default([]) }),
  steps: [
    { id: "s1", reveal: ["axis"], say: ["number line", "line", "zero"] },
    { id: "s2", reveal: ["points"], say: ["mark", "point", "plot"], frames: 8 },
  ],
  bbox: { w: W, h: 140 },
  embedding_text: "number line with integer ticks and marked points",
  render: ({ min, max, marks }) => numberLineParts(min, max, marks),
});

export const numberLineV2 = defineComponent({
  ...{ id: "cmp_number_line", title: "Number line", subject: ["maths" as const], grade: [5, 6, 7, 8] },
  version: "2.0.0",
  tags: ["number line", "integers", "negative", "fractions", "plot", "point"],
  params: z.object({ min: z.number().int().default(-5), max: z.number().int().default(5), points: z.array(z.object({ value: z.number(), label: z.string().optional() })).default([]) }),
  steps: [
    { id: "s1", reveal: ["axis"], say: ["number line", "line", "zero"] },
    { id: "s2", reveal: ["points"], say: ["mark", "point", "plot"], frames: 8 },
  ],
  bbox: { w: W, h: 140 },
  embedding_text: "number line with integer ticks and labelled points",
  render: ({ min, max, points }) => numberLineParts(min, max, points.map((p) => p.value), points.map((p) => p.label)),
});

/** Tick spacing: 1, 2, 5, 10, 20, 50, ... units, so a line shows at most ~10 labelled ticks whatever its range. */
export function tickStep(span: number): number {
  if (span <= 10) return 1;
  const p = 10 ** Math.floor(Math.log10(span / 10));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= span / 10)!;
}

function numberLineParts(min: number, max: number, marks: number[], labels: (string | undefined)[] = []) {
  const lo = Math.min(min, max - 1), hi = Math.max(max, min + 1);
  const x = (v: number) => 40 + ((v - lo) / (hi - lo)) * (W - 80);
  const step = tickStep(hi - lo);
  let ticks = "";
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks += line(x(v), 62, x(v), 78, 2) + text(x(v), 104, String(v), 18);
  const pts = marks.slice(0, MAX_MARKS).map((m, i) => circle(x(m), 70, 7, "currentColor") + (labels[i] ? text(x(m), 44, labels[i]!, 18) : "")).join("");
  return [
    { id: "axis", svg: arrow(30, 70, W - 14, 70) + arrow(W - 30, 70, 14, 70) + ticks },
    { id: "points", svg: pts },
  ];
}

export const coordinatePlane = defineComponent({
  id: "cmp_coordinate_plane", version: "1.0.0", title: "Coordinate plane and graph", subject: ["maths", "physics"], grade: [8, 9, 10, 11, 12],
  tags: ["graph", "axes", "x axis", "y axis", "slope", "line", "parabola", "quadratic", "linear", "function"],
  params: z.object({
    fn: z.enum(["linear", "quadratic", "none"]).default("linear"),
    a: z.number().default(1), b: z.number().default(0), c: z.number().default(0),
    xLabel: z.string().default("x"), yLabel: z.string().default("y"),
  }),
  steps: [
    { id: "s1", reveal: ["axes"], say: ["axes", "axis", "graph", "plot"] },
    { id: "s2", reveal: ["curve"], say: ["line", "curve", "slope", "parabola"], frames: 12 },
  ],
  bbox: { w: 480, h: 480 },
  embedding_text: "cartesian coordinate plane with x and y axes and a plotted function",
  render: ({ fn, a, b, c, xLabel, yLabel }) => {
    const S = 480, m = S / 2, k = 20; // 20 px per unit, -10..10
    let grid = "";
    for (let i = -10; i <= 10; i += 2) grid += line(m + i * k, m - 4, m + i * k, m + 4, 1.5) + line(m - 4, m - i * k, m + 4, m - i * k, 1.5);
    // The curve inside the grid, as separate pieces wherever it leaves the grid and comes back (a parabola whose
    // bottom is below the grid is two branches, never joined by a straight line across).
    const pieces: string[][] = [[]];
    if (fn !== "none") {
      for (let x = -10; x <= 10; x += 0.25) {
        const y = fn === "linear" ? a * x + b : a * x * x + b * x + c;
        const piece = pieces[pieces.length - 1]!;
        if (Math.abs(y) <= 11) piece.push(`${piece.length ? "L" : "M"}${(m + x * k).toFixed(1)} ${(m - y * k).toFixed(1)}`);
        else if (piece.length) pieces.push([]);
      }
    }
    return [
      { id: "axes", svg: arrow(10, m, S - 6, m) + arrow(m, S - 10, m, 6) + grid + text(S - 16, m + 28, xLabel, 20) + text(m + 20, 22, yLabel, 20) },
      { id: "curve", svg: pieces.filter((p) => p.length > 1).map((p) => `<g data-curve-piece="">${path(p.join(" "))}</g>`).join("") },
    ];
  },
});

export const triangleAngles = defineComponent({
  id: "cmp_triangle_angles", version: "1.0.0", title: "Triangle with labelled angles", subject: ["maths"], grade: [6, 7, 8, 9],
  tags: ["triangle", "angle", "angles", "sum", "180", "geometry", "vertex"],
  params: z.object({ A: z.number().positive().default(60), B: z.number().positive().default(60), labels: z.tuple([z.string(), z.string(), z.string()]).default(["A", "B", "C"]) }),
  steps: [
    { id: "s1", reveal: ["sides"], say: ["triangle", "sides", "vertex"] },
    { id: "s2", reveal: ["angles"], say: ["angle", "angles", "degrees"], frames: 8 },
    { id: "s3", reveal: ["sum"], say: ["sum", "180", "add up"] },
  ],
  bbox: { w: 520, h: 380 },
  embedding_text: "triangle with three labelled interior angles that sum to 180 degrees",
  render: ({ A, B, labels }) => {
    const C = Math.max(1, 180 - A - B);
    const base = 400, ra = (A * Math.PI) / 180, rb = (B * Math.PI) / 180;
    // Apex from the law of sines, scaled into the box.
    const side = (base * Math.sin(rb)) / Math.sin((C * Math.PI) / 180);
    const p1 = [60, 320], p2 = [60 + base, 320], p3 = [60 + side * Math.cos(ra), 320 - Math.min(side * Math.sin(ra), 280)];
    const lab = (p: number[], s: string, dx: number, dy: number) => text(p[0] + dx, p[1] + dy, s, 22);
    return [
      { id: "sides", svg: path(`M${p1} L${p2} L${p3.map((v) => v.toFixed(1))} Z`) + lab(p1, labels[0], -18, 20) + lab(p2, labels[1], 18, 20) + lab(p3, labels[2], 0, -12) },
      { id: "angles", svg: text(p1[0] + 48, p1[1] - 10, `${Math.round(A)}°`, 18) + text(p2[0] - 48, p2[1] - 10, `${Math.round(B)}°`, 18) + text(p3[0], p3[1] + 40, `${Math.round(C)}°`, 18) },
      { id: "sum", svg: text(260, 366, `${Math.round(A)}° + ${Math.round(B)}° + ${Math.round(C)}° = 180°`, 20) },
    ];
  },
});

export const truthTable = defineComponent({
  id: "cmp_truth_table", version: "1.0.0", title: "Truth table", subject: ["computer_science", "maths"], grade: [8, 9, 10, 11, 12],
  tags: ["truth table", "logic", "and", "or", "xor", "not", "nand", "boolean", "gate"],
  params: z.object({ op: z.enum(["AND", "OR", "XOR", "NAND", "NOT"]).default("AND") }),
  steps: [
    { id: "s1", reveal: ["header"], say: ["truth table", "inputs", "output"] },
    { id: "s2", reveal: ["rows"], say: ["true", "false", "one", "zero", "row"], frames: 8 },
  ],
  bbox: { w: 360, h: 300 },
  embedding_text: "boolean logic truth table for a gate with inputs A B and output",
  render: ({ op }) => {
    const f: Record<string, (a: number, b: number) => number> = { AND: (a, b) => a & b, OR: (a, b) => a | b, XOR: (a, b) => a ^ b, NAND: (a, b) => 1 - (a & b), NOT: (a) => 1 - a };
    const rows = op === "NOT" ? [[0], [1]] : [[0, 0], [0, 1], [1, 0], [1, 1]];
    const cols = op === "NOT" ? ["A", "NOT A"] : ["A", "B", `A ${op} B`];
    const cw = 340 / cols.length;
    const head = cols.map((c, i) => text(10 + cw * i + cw / 2, 40, c, 20)).join("") + line(10, 54, 350, 54);
    const body = rows.map((r, j) => [...r, f[op](r[0], r[1] ?? 0)].map((v, i) => text(10 + cw * i + cw / 2, 92 + j * 50, String(v), 22)).join("")).join("");
    return [{ id: "header", svg: head }, { id: "rows", svg: body }];
  },
});
