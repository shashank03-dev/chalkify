// Generates the hand-drawn-style sticker SVGs in public/stickers/ (spec 4.6).
// Deterministic: each sticker uses a PRNG seeded by its id, so re-running gives identical files.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "stickers");
const INK = "#1C1D22";
const C = { amber: "#FFD27A", indigo: "#C9CBF7", green: "#A8E6C8", red: "#F7B2B4", brown: "#D9B38C", gray: "#E3E3E8", blue: "#BFE3F7", white: "#FFFFFF", dark: "#55565E", yellow: "#FFF0A8", orange: "#FFB98A", pink: "#F9C6DE" };

function rng(seed) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
}
const f = (v) => (Math.round(v * 10) / 10).toString();

function draw(prims, rand) {
  const j = (a) => (rand() - 0.5) * a;
  const out = [];
  const stroke = (d, fill = "none", w = 3) => {
    out.push(`<path d="${d}" fill="${fill}" stroke="${INK}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`);
  };
  const loop = (pts, fill) => {
    // Hand-drawn closed shape: jittered points and a small overshoot past the start.
    const p = pts.map(([x, y]) => [x + j(1.6), y + j(1.6)]);
    const d = `M${f(p[0][0])} ${f(p[0][1])} ` + p.slice(1).map(([x, y]) => `L${f(x)} ${f(y)}`).join(" ") + ` L${f(p[0][0] + j(2))} ${f(p[0][1] + j(2))}`;
    stroke(d, fill);
  };
  const ell = (cx, cy, rx, ry, fill) => {
    const n = 20, pts = [];
    for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
    loop(pts, fill);
  };
  for (const [k, ...a] of prims) {
    if (k === "c") ell(a[0], a[1], a[2], a[2], a[3] ?? "none");
    else if (k === "e") ell(a[0], a[1], a[2], a[3], a[4] ?? "none");
    else if (k === "r") { const [x, y, w, h, fl] = a; loop([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], fl ?? "none"); }
    else if (k === "poly") loop(a[0], a[1] ?? "none");
    else if (k === "l") { const [x1, y1, x2, y2] = a; stroke(`M${f(x1 + j(1))} ${f(y1 + j(1))} Q${f((x1 + x2) / 2 + j(3))} ${f((y1 + y2) / 2 + j(3))} ${f(x2 + j(1))} ${f(y2 + j(1))}`); }
    else if (k === "p") stroke(a[0], a[1] ?? "none", a[2] ?? 3);
    else if (k === "dot") out.push(`<circle cx="${a[0]}" cy="${a[1]}" r="${a[2] ?? 2.5}" fill="${INK}"/>`);
  }
  return out.join("");
}

// 100x100 drawings. Keep each recognisable at 48 px.
const S = {
  cat: [["e", 50, 66, 26, 20, C.amber], ["c", 50, 38, 17, C.amber], ["poly", [[37, 28], [35, 12], [46, 23]], C.amber], ["poly", [[54, 23], [65, 12], [63, 28]], C.amber], ["dot", 44, 37], ["dot", 56, 37], ["p", "M47 44 Q50 47 53 44"], ["l", 30, 42, 42, 43], ["l", 58, 43, 70, 42], ["p", "M76 70 Q92 60 86 42"]],
  dog: [["e", 50, 66, 26, 18, C.brown], ["c", 50, 38, 16, C.brown], ["e", 33, 38, 6, 13, C.dark], ["e", 67, 38, 6, 13, C.dark], ["dot", 44, 36], ["dot", 56, 36], ["e", 50, 45, 4, 3, INK], ["p", "M76 62 Q88 56 86 48"], ["l", 34, 82, 34, 92], ["l", 66, 82, 66, 92]],
  bicycle: [["c", 25, 66, 17], ["c", 75, 66, 17], ["p", "M25 66 L42 40 L66 40 L75 66 M42 40 L50 66 L66 40 M50 66 L25 66"], ["l", 38, 34, 48, 34], ["p", "M66 40 L64 30 L72 28"]],
  car: [["p", "M12 64 L12 52 Q14 46 22 46 L30 32 Q33 28 40 28 L62 28 Q68 28 72 34 L80 46 Q90 47 90 54 L90 64 Z", C.red], ["p", "M34 34 L40 34 L40 46 L28 46 Z M46 34 L62 34 L70 46 L46 46 Z", C.blue, 2], ["c", 28, 66, 9, C.dark], ["c", 72, 66, 9, C.dark]],
  ball: [["c", 50, 50, 32, C.white], ["poly", [[50, 38], [61, 46], [57, 59], [43, 59], [39, 46]], C.dark], ["l", 50, 38, 50, 19], ["l", 61, 46, 79, 40], ["l", 57, 59, 68, 75], ["l", 43, 59, 32, 75], ["l", 39, 46, 21, 40]],
  apple: [["p", "M50 30 Q30 18 20 40 Q14 70 36 84 Q44 88 50 84 Q56 88 64 84 Q86 70 80 40 Q70 18 50 30 Z", C.red], ["p", "M50 30 Q50 18 56 12"], ["p", "M54 20 Q66 12 72 20 Q62 26 54 20 Z", C.green]],
  "pizza-slice": [["poly", [[50, 90], [16, 18], [84, 18]], C.amber], ["p", "M14 18 Q50 6 86 18 L84 24 Q50 12 16 24 Z", C.brown], ["c", 44, 36, 6, C.red], ["c", 60, 44, 5, C.red], ["c", 50, 60, 5, C.red]],
  phone: [["r", 30, 10, 40, 80, C.gray], ["r", 35, 20, 30, 56, C.blue], ["c", 50, 83, 3]],
  laptop: [["r", 22, 22, 56, 40, C.gray], ["r", 27, 27, 46, 30, C.blue], ["poly", [[12, 66], [88, 66], [94, 78], [6, 78]], C.gray]],
  beaker: [["p", "M28 14 L72 14 M32 14 L32 82 Q32 88 38 88 L62 88 Q68 88 68 82 L68 14"], ["p", "M33 52 L67 52 L67 82 Q67 87 62 87 L38 87 Q33 87 33 82 Z", C.indigo, 2], ["l", 40, 30, 48, 30], ["l", 40, 42, 48, 42]],
  magnet: [["p", "M22 70 L22 40 Q22 14 50 14 Q78 14 78 40 L78 70 L62 70 L62 40 Q62 30 50 30 Q38 30 38 40 L38 70 Z", C.red], ["r", 22, 70, 16, 14, C.gray], ["r", 62, 70, 16, 14, C.gray]],
  battery: [["r", 16, 32, 64, 36, C.green], ["r", 80, 42, 8, 16, C.gray], ["l", 30, 50, 42, 50], ["l", 36, 44, 36, 56], ["l", 58, 50, 70, 50]],
  sun: [["c", 50, 50, 20, C.amber], ["l", 50, 8, 50, 22], ["l", 50, 78, 50, 92], ["l", 8, 50, 22, 50], ["l", 78, 50, 92, 50], ["l", 20, 20, 30, 30], ["l", 70, 70, 80, 80], ["l", 80, 20, 70, 30], ["l", 30, 70, 20, 80]],
  tree: [["r", 44, 60, 12, 30, C.brown], ["c", 50, 40, 26, C.green], ["c", 34, 50, 14, C.green], ["c", 66, 50, 14, C.green]],
  bricks: [["r", 10, 56, 38, 18, C.orange], ["r", 52, 56, 38, 18, C.orange], ["r", 30, 36, 38, 18, C.orange], ["r", 10, 76, 38, 14, C.orange], ["r", 52, 76, 38, 14, C.orange]],
  "cricket-ball": [["c", 50, 50, 30, C.red], ["p", "M30 28 Q50 50 30 72", "none", 2], ["p", "M36 24 Q56 50 36 76", "none", 2]],
  "water-tank": [["e", 50, 24, 28, 8, C.blue], ["p", "M22 24 L22 70 Q50 82 78 70 L78 24", C.blue], ["l", 78, 62, 92, 62], ["p", "M92 62 L92 70 M90 76 Q92 80 94 76"]],
  table: [["r", 10, 40, 80, 10, C.brown], ["l", 18, 50, 18, 88], ["l", 82, 50, 82, 88]],
  book: [["p", "M50 24 Q32 16 12 22 L12 80 Q32 74 50 82 Q68 74 88 80 L88 22 Q68 16 50 24 Z", C.indigo], ["l", 50, 24, 50, 82]],
  clock: [["c", 50, 50, 34, C.white], ["l", 50, 50, 50, 28], ["l", 50, 50, 66, 58], ["dot", 50, 20], ["dot", 80, 50], ["dot", 50, 80], ["dot", 20, 50]],
  rocket: [["p", "M50 8 Q70 26 66 64 L34 64 Q30 26 50 8 Z", C.gray], ["c", 50, 34, 7, C.blue], ["poly", [[34, 50], [20, 72], [34, 66]], C.red], ["poly", [[66, 50], [80, 72], [66, 66]], C.red], ["p", "M40 66 Q50 92 60 66", C.amber]],
  feather: [["p", "M24 86 Q30 40 76 12 Q76 50 34 74 Z", C.indigo], ["l", 20, 92, 64, 26]],
  rock: [["poly", [[14, 76], [22, 46], [44, 32], [70, 38], [86, 60], [80, 78]], C.gray], ["l", 40, 50, 50, 58]],
  spring: [["p", "M50 8 L50 16 L30 22 L70 32 L30 42 L70 52 L30 62 L70 72 L50 78 L50 92"], ["r", 34, 86, 32, 8, C.gray]],
  pulley: [["l", 50, 6, 50, 28], ["c", 50, 40, 14, C.gray], ["dot", 50, 40, 3], ["l", 36, 40, 36, 76], ["l", 64, 40, 64, 62], ["r", 26, 76, 20, 16, C.brown], ["p", "M58 62 L70 62 L70 70 L58 70 Z", C.dark]],
  "light-bulb": [["p", "M50 12 Q76 12 76 40 Q76 54 62 64 L62 72 L38 72 L38 64 Q24 54 24 40 Q24 12 50 12 Z", C.yellow], ["r", 38, 72, 24, 14, C.gray], ["p", "M44 64 L44 50 L50 44 L56 50 L56 64", "none", 2]],
  flask: [["p", "M42 12 L58 12 M44 12 L44 40 L20 84 Q18 90 26 90 L74 90 Q82 90 80 84 L56 40 L56 12"], ["p", "M30 66 L70 66 L79 84 Q80 88 74 88 L26 88 Q20 88 21 84 Z", C.green, 2]],
  "test-tube": [["p", "M38 10 L38 80 Q38 92 50 92 Q62 92 62 80 L62 10"], ["p", "M39 50 L61 50 L61 80 Q61 90 50 90 Q39 90 39 80 Z", C.red, 2], ["l", 32, 10, 68, 10]],
  atom: [["e", 50, 50, 40, 14], ["e", 50, 50, 14, 40], ["c", 50, 50, 7, C.amber], ["dot", 90, 50, 4], ["dot", 50, 10, 4]],
  dna: [["p", "M30 8 C30 30 70 30 70 50 C70 70 30 70 30 92"], ["p", "M70 8 C70 30 30 30 30 50 C30 70 70 70 70 92"], ["l", 32, 18, 68, 18], ["l", 34, 82, 66, 82], ["l", 36, 36, 64, 36], ["l", 36, 64, 64, 64]],
  leaf: [["p", "M14 86 Q14 20 86 14 Q84 84 14 86 Z", C.green], ["l", 14, 86, 70, 30], ["l", 40, 60, 40, 40], ["l", 54, 46, 66, 50]],
  flower: [["l", 50, 50, 50, 92], ["c", 50, 26, 11, C.pink], ["c", 30, 40, 11, C.pink], ["c", 70, 40, 11, C.pink], ["c", 38, 60, 11, C.pink], ["c", 62, 60, 11, C.pink], ["c", 50, 46, 9, C.amber], ["p", "M50 78 Q64 68 72 74 Q62 84 50 78 Z", C.green]],
  cloud: [["p", "M22 70 Q8 70 10 56 Q12 44 26 46 Q28 26 48 28 Q62 18 72 34 Q90 34 90 52 Q92 70 74 70 Z", C.white]],
  raindrop: [["p", "M50 10 Q28 44 28 62 Q28 86 50 86 Q72 86 72 62 Q72 44 50 10 Z", C.blue]],
  fish: [["e", 44, 50, 30, 18, C.orange], ["poly", [[72, 50], [92, 34], [92, 66]], C.orange], ["dot", 28, 46, 3], ["p", "M44 36 Q50 50 44 64", "none", 2]],
  bird: [["e", 48, 56, 26, 16, C.blue], ["c", 74, 42, 10, C.blue], ["poly", [[82, 40], [94, 44], [82, 46]], C.amber], ["dot", 76, 40, 2], ["p", "M40 52 Q50 36 62 50", "none", 2], ["l", 44, 72, 42, 84], ["l", 54, 72, 56, 84]],
  house: [["r", 22, 46, 56, 42, C.yellow], ["poly", [[14, 48], [50, 16], [86, 48]], C.red], ["r", 42, 64, 16, 24, C.brown], ["r", 28, 54, 10, 10, C.blue]],
  coin: [["c", 50, 50, 32, C.amber], ["c", 50, 50, 24], ["p", "M45 40 L52 34 L52 66 M45 66 L59 66", "none", 3]],
  cake: [["r", 18, 50, 64, 34, C.pink], ["p", "M18 60 Q34 68 50 60 Q66 52 82 60", "none", 2], ["r", 46, 30, 8, 20, C.indigo], ["p", "M50 28 Q46 22 50 16 Q54 22 50 28 Z", C.amber]],
  "balance-scale": [["l", 50, 14, 50, 84], ["l", 30, 88, 70, 88], ["l", 14, 26, 86, 26], ["p", "M14 26 L6 50 L22 50 Z M86 26 L78 50 L94 50 Z"], ["e", 14, 52, 10, 3, C.amber], ["e", 86, 52, 10, 3, C.amber]],
  ruler: [["r", 8, 36, 84, 26, C.yellow], ["l", 18, 36, 18, 48], ["l", 28, 36, 28, 44], ["l", 38, 36, 38, 48], ["l", 48, 36, 48, 44], ["l", 58, 36, 58, 48], ["l", 68, 36, 68, 44], ["l", 78, 36, 78, 48]],
  pencil: [["poly", [[18, 76], [70, 24], [80, 34], [28, 86]], C.amber], ["poly", [[18, 76], [28, 86], [12, 92]], C.brown], ["poly", [[70, 24], [78, 16], [88, 26], [80, 34]], C.pink]],
  globe: [["c", 50, 50, 34, C.blue], ["e", 50, 50, 14, 34], ["l", 16, 50, 84, 50], ["p", "M30 30 Q40 26 44 36 Q36 44 30 30 Z M56 58 Q70 54 70 68 Q60 74 56 58 Z", C.green, 2]],
  thermometer: [["p", "M44 70 L44 16 Q44 8 50 8 Q56 8 56 16 L56 70"], ["c", 50, 78, 12, C.red], ["l", 50, 72, 50, 34], ["l", 60, 24, 66, 24], ["l", 60, 36, 66, 36], ["l", 60, 48, 66, 48]],
  "ice-cube": [["poly", [[22, 40], [56, 28], [80, 40], [46, 52]], C.blue], ["poly", [[22, 40], [46, 52], [46, 86], [22, 74]], C.blue], ["poly", [[46, 52], [80, 40], [80, 74], [46, 86]], C.white], ["l", 56, 60, 66, 56]],
  fire: [["p", "M50 90 Q20 86 22 60 Q24 40 40 28 Q40 44 50 46 Q46 26 60 10 Q62 30 74 42 Q84 56 78 72 Q72 88 50 90 Z", C.orange], ["p", "M50 86 Q36 82 40 68 Q44 58 50 54 Q52 64 60 68 Q64 82 50 86 Z", C.amber, 2]],
  robot: [["r", 26, 30, 48, 36, C.gray], ["c", 40, 46, 5, C.blue], ["c", 60, 46, 5, C.blue], ["l", 40, 58, 60, 58], ["l", 50, 30, 50, 18], ["dot", 50, 15, 4], ["r", 34, 66, 32, 22, C.gray], ["l", 34, 72, 20, 82], ["l", 66, 72, 80, 82]],
  key: [["c", 28, 50, 16, C.amber], ["c", 28, 50, 5], ["l", 44, 50, 90, 50], ["l", 76, 50, 76, 62], ["l", 86, 50, 86, 60]],
  box: [["poly", [[14, 36], [50, 22], [86, 36], [50, 50]], C.brown], ["poly", [[14, 36], [50, 50], [50, 90], [14, 76]], C.brown], ["poly", [[50, 50], [86, 36], [86, 76], [50, 90]], C.orange]],
  ladder: [["l", 30, 8, 26, 92], ["l", 70, 8, 74, 92], ["l", 29, 24, 71, 24], ["l", 28, 44, 72, 44], ["l", 27, 64, 73, 64], ["l", 26, 84, 74, 84]],
};
// Extra everyday objects used for fractions, motion and energy examples.
Object.assign(S, {
  "water-glass": [["p", "M28 14 L34 88 L66 88 L72 14 Z", C.white], ["p", "M30 40 L33 86 L67 86 L70 40 Z", C.blue, 2]],
  skateboard: [["p", "M10 50 Q12 60 22 60 L78 60 Q88 60 90 50", C.indigo], ["c", 28, 70, 7, C.dark], ["c", 72, 70, 7, C.dark]],
  "boy-running": [["c", 54, 18, 9, C.amber], ["l", 52, 28, 46, 56], ["l", 46, 56, 34, 82], ["l", 46, 56, 62, 74], ["l", 62, 74, 58, 90], ["l", 50, 36, 66, 46], ["l", 50, 36, 32, 40]],
  bowl: [["p", "M12 46 L88 46 Q86 82 50 84 Q14 82 12 46 Z", C.amber], ["c", 34, 40, 6, C.red], ["c", 50, 38, 7, C.green], ["c", 66, 40, 6, C.orange]],
});

mkdirSync(OUT, { recursive: true });
let count = 0;
for (const [id, prims] of Object.entries(S)) {
  const body = draw(prims, rng(id));
  writeFileSync(join(OUT, `${id}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100" role="img" aria-label="${id.replace(/-/g, " ")}">${body}</svg>\n`);
  count++;
}
process.stdout.write(`wrote ${count} stickers\n`);
