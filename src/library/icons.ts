// Picture icons for diagram nodes: a diagram draws a sea, a cloud and rain with arrows between them, not boxes.
// The art is 100x100 in the sticker format (absolute paths, a crayon fill, ink strokes) and is redrawn in the house
// style by restyle() (svg.ts), so icons wobble, fill and boil like every other drawing. Strokes are always the
// shape's ink (currentColor); fills use the sticker crayon palette. Many are the sticker art (public/stickers) itself.
import { restyle } from "./svg";

/** A path [d, fill ("ink" = solid ink), stroke width (default 3)] or a dot ["o", cx, cy, r, fill]. */
type Mark = [d: string, fill?: string, w?: number] | ["o", number, number, number, string?];

/** Sticker crayon colours: yellow, blue, green, rose, steel, white, brown, dark, peach, lemon, pink, violet. */
const Y = "#FFD27A", B = "#BFE3F7", G = "#A8E6C8", R = "#F7B2B4", S = "#E3E3E8", W = "#FFFFFF", N = "#D9B38C", D = "#55565E", P = "#FFB98A", L = "#FFF0A8", K = "#F9C6DE", V = "#C9CBF7";

const r1 = (v: number) => Math.round(v * 10) / 10;
/** A circle as a path (so it is drawn as an ink stroke and can take a crayon fill). */
const ring = (cx: number, cy: number, r: number): string => {
  const k = r1(r * 0.5523);
  return `M${cx + r} ${cy} C${cx + r} ${cy + k} ${cx + k} ${cy + r} ${cx} ${cy + r} C${cx - k} ${cy + r} ${cx - r} ${cy + k} ${cx - r} ${cy} ` +
    `C${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r} C${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy} Z`;
};
/** Points on a circle, as "x y" pairs, starting at the top. */
const around = (n: number, r: number, cx = 50, cy = 50, turn = 0) =>
  Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + ((i + turn) * 2 * Math.PI) / n;
    return [r1(cx + r * Math.cos(a)), r1(cy + r * Math.sin(a))] as const;
  });
const gearTeeth = (): string => {
  const pts: (readonly [number, number])[] = [];
  const outer = around(32, 40), inner = around(32, 31);
  for (let i = 0; i < 32; i++) pts.push(Math.floor(i / 2) % 2 ? inner[i]! : outer[i]!);
  return `M${pts.map((p) => p.join(" ")).join(" L")} Z`;
};

const ART: Record<string, Mark[]> = {
  // Nature, water and weather.
  sun: [["M70 50.5 L69 56.2 L66 62 L61.6 65.8 L55.7 69.1 L49.6 70.4 L43.8 69.7 L38.9 66 L33.8 62.2 L30.3 56.7 L29.7 49.4 L31.6 43.6 L34.6 38.2 L37.9 34.6 L43.1 30.5 L50.4 29.7 L56.6 30.5 L62.3 34.5 L66 37.8 L68.3 43.8 L70.3 49.8", Y], ["M50.2 8.3 Q48.7 15.6 50.4 22.4"], ["M49.7 77.7 Q50.8 85.7 50.2 92"], ["M8 49.5 Q16.3 49.1 22.1 50.4"], ["M78.4 50.2 Q83.8 49 92 49.7"], ["M20 19.8 Q24.2 23.9 29.8 30"], ["M69.8 70.5 Q75.6 75.2 79.5 79.7"], ["M80.4 19.6 Q75.3 25.2 70.4 30.3"], ["M29.8 70.5 Q24 74 20.4 80.5"]],
  cloud: [["M22 70 Q8 70 10 56 Q12 44 26 46 Q28 26 48 28 Q62 18 72 34 Q90 34 90 52 Q92 70 74 70 Z", W]],
  rain: [["M20 46 Q8 46 10 34 Q12 24 24 26 Q26 10 44 12 Q56 4 66 18 Q82 18 82 32 Q84 46 68 46 Z", B], ["M30 58 L24 74"], ["M50 58 L44 74"], ["M70 58 L64 74"], ["M40 80 L36 92"], ["M60 80 L56 92"]],
  sea: [["M8 44 Q20 34 32 44 Q44 54 56 44 Q68 34 80 44 Q86 49 92 44 L92 84 L8 84 Z", B], ["M18 62 Q28 56 38 62 Q48 68 58 62 Q68 56 78 62", "none", 2]],
  mountain: [["M6 86 L38 30 L52 52 L64 36 L94 86 Z", N], ["M38 30 L30 44 Q35 40 38 45 Q42 40 47 44 Z", W]],
  wind: [["M10 36 L60 36 Q74 36 74 26 Q74 16 64 18"], ["M10 52 L76 52 Q90 52 90 62 Q90 72 80 70"], ["M16 68 L48 68 Q58 68 58 78 Q58 86 50 84"]],
  lightning: [["M56 6 L24 54 L46 54 L38 94 L76 40 L54 40 L64 6 Z", Y]],
  seedling: [["M14 86 Q50 74 86 86 L86 94 L14 94 Z", N], ["M50 82 L50 40"], ["M50 58 Q30 58 24 40 Q44 38 50 58 Z", G], ["M50 46 Q70 46 76 28 Q56 26 50 46 Z", G]],
  wheat: [["M50 94 L50 30"], ["M50 30 Q42 22 46 10 Q54 20 50 30 Z", Y], ["M50 46 Q38 42 36 30 Q48 32 50 46 Z", Y], ["M50 46 Q62 42 64 30 Q52 32 50 46 Z", Y], ["M50 62 Q38 58 36 46 Q48 48 50 62 Z", Y], ["M50 62 Q62 58 64 46 Q52 48 50 62 Z", Y]],
  germ: [[ring(50, 50, 24), G], ...around(8, 24).map(([x, y], i) => [`M${x} ${y} L${around(8, 36)[i]!.join(" ")}`] as Mark), ...around(8, 38).map(([x, y]) => ["o", x, y, 3.5, "ink"] as Mark), ["o", 42, 44, 4, "ink"], ["o", 58, 56, 3, "ink"]],
  heart: [["M50 86 Q14 60 14 36 Q14 16 32 16 Q44 16 50 30 Q56 16 68 16 Q86 16 86 36 Q86 60 50 86 Z", R]],
  // People, power and history.
  person: [[ring(50, 25, 12), P], ["M28 90 L30 58 Q32 42 50 42 Q68 42 70 58 L72 90 Z", B]],
  people: [[ring(32, 30, 11), P], ["M12 90 L14 64 Q16 48 32 48 Q48 48 50 64 L52 90 Z", G], [ring(68, 30, 11), P], ["M48 90 L50 64 Q52 48 68 48 Q84 48 86 64 L88 90 Z", Y]],
  crown: [["M16 70 L12 30 L32 48 L50 20 L68 48 L88 30 L84 70 Z", Y], ["M16 70 L84 70 L84 82 L16 82 Z", Y], ["o", 50, 58, 5, R], ["o", 30, 60, 4, R], ["o", 70, 60, 4, R]],
  soldier: [[ring(44, 32, 10), P], ["M33 30 Q34 16 44 16 Q54 16 55 30 Z", S], ["M26 92 L28 62 Q30 46 44 46 Q58 46 60 62 L62 92 Z", R], ["M76 12 L76 94"], ["M76 4 L70 16 L82 16 Z", S]],
  swords: [["M18 14 L26 12 L72 64 L66 70 Z", S], ["M58 72 L74 56", "none", 4], ["M70 68 L84 84", "none", 6], ["M82 14 L74 12 L28 64 L34 70 Z", S], ["M42 72 L26 56", "none", 4], ["M30 68 L16 84", "none", 6]],
  dagger: [["M50 6 L58 20 L56 62 L44 62 L42 20 Z", S], ["M30 62 L70 62 L70 70 L30 70 Z", N], ["M46 70 L54 70 L54 88 L46 88 Z", N], ["o", 50, 92, 4, "ink"]],
  cannon: [["M16 50 L74 30 L79 44 L21 64 Z", D], [ring(36, 68, 16), N], ["o", 36, 68, 4, "ink"], ["o", 88, 30, 5, "ink"]],
  flag: [["M24 8 L24 94", "none", 4], ["M24 12 Q40 6 56 12 Q70 18 84 12 L84 46 Q70 52 56 46 Q40 40 24 46 Z", R]],
  fort: [["M14 90 L14 40 L24 40 L24 48 L34 48 L34 40 L44 40 L44 48 L56 48 L56 40 L66 40 L66 48 L76 48 L76 40 L86 40 L86 90 Z", S], ["M40 90 L40 72 Q50 60 60 72 L60 90 Z", D]],
  ship: [["M10 60 L90 60 L78 80 L22 80 Z", N], ["M50 60 L50 8"], ["M53 12 L84 54 L53 54 Z", W], ["M47 20 L20 54 L47 54 Z", W], ["M6 88 Q18 84 30 88 Q42 92 54 88 Q66 84 78 88 Q88 92 94 88", "none", 2]],
  scroll: [["M22 18 L74 18 Q82 18 82 26 L82 84 L30 84 Q22 84 22 76 Z", L], ["M22 18 Q14 18 14 26 Q14 32 22 32"], ["M34 38 L70 38 M34 50 L70 50 M34 62 L62 62", "none", 2]],
  pyramid: [["M8 86 L50 18 L92 86 Z", Y], ["M50 18 L62 86", "none", 2]],
  factory: [["M10 90 L10 52 L28 40 L28 52 L46 40 L46 52 L64 40 L64 90 Z", S], ["M70 90 L70 22 L84 22 L84 90 Z", R], ["M77 16 Q70 10 78 4 M86 14 Q94 8 88 2", "none", 2], ["M20 66 L30 66 L30 76 L20 76 Z M40 66 L50 66 L50 76 L40 76 Z", L]],
  train: [["M14 46 L52 46 L52 76 L14 76 Z", R], ["M52 26 L82 26 L82 76 L52 76 Z", R], ["M58 32 L76 32 L76 46 L58 46 Z", W], ["M20 46 L20 32 L30 32 L30 46", S], [ring(26, 80, 8), S], [ring(46, 80, 8), S], [ring(70, 80, 8), S], ["M4 92 L96 92", "none", 2]],
  gear: [[gearTeeth(), S], [ring(50, 50, 10), W]],
  drop: [["M50 10 Q28 44 28 62 Q28 86 50 86 Q72 86 72 62 Q72 44 50 10 Z", B]],
  fire: [["M50 90 Q20 86 22 60 Q24 40 40 28 Q40 44 50 46 Q46 26 60 10 Q62 30 74 42 Q84 56 78 72 Q72 88 50 90 Z", P], ["M50 86 Q36 82 40 68 Q44 58 50 54 Q52 64 60 68 Q64 82 50 86 Z", Y, 2]],
  tree: [["M44.2 60.4 L55.7 60.2 L56.8 90.8 L44.8 89.7 L43.4 61.2", N], ["M75.6 40.7 L74.8 48.2 L70.6 55.4 L64.5 61.6 L58.3 65.4 L49.8 65.5 L41.9 64.5 L35.4 61.3 L28.9 55.1 L25.4 48.5 L24.6 40.6 L25.5 32 L28.2 24.6 L34.6 18.3 L42.2 15.1 L49.9 13.9 L57.6 15.2 L64.9 18.5 L70.4 25.1 L74.6 32.4 L76 40.9", G], ["M47.4 50.2 L46.7 54.2 L45.9 58.8 L42.2 62 L37.7 62.9 L33.5 63.5 L29.2 63.1 L26.4 60.7 L22.9 57.9 L20.7 54.2 L20.8 49.8 L21 45 L23.4 42.4 L25.8 38 L29.5 36 L34.1 35.7 L38.2 36.6 L41.6 39.2 L44.5 41.4 L47.7 46.4 L47.5 50.9", G], ["M80.4 50.2 L79.3 54.7 L77.1 58.8 L74.7 61.2 L70.2 63.3 L66.3 63.7 L62.2 62.6 L58.5 61.3 L54.1 57.5 L53.2 53.8 L52.6 50.2 L52.9 45.7 L54.3 41.1 L57 39 L62 36.8 L66 36.2 L70.3 36.4 L74.5 39.1 L78 41.8 L78.6 45.6 L80.1 49.8", G]],
  leaf: [["M14 86 Q14 20 86 14 Q84 84 14 86 Z", G], ["M14.3 86.4 Q42.5 58.1 69.7 30.3"], ["M40.3 60.4 Q40.3 49.9 40.4 39.5"], ["M54.4 46.2 Q60.9 48.3 66.3 50.3"]],
  flower: [["M49.7 50.2 Q50.8 70.8 50.1 92"], ["M60.4 25.3 L60.4 28.8 L58.2 31.9 L57.3 34.1 L54 37.2 L49.8 37.3 L46.2 36.2 L43.2 34.5 L41 32.4 L39.3 29.5 L39.6 25.4 L39.8 22 L40.6 19.9 L44.2 17 L47.2 15.3 L49.3 15.6 L54 16 L56.2 17.2 L59.7 19.4 L60 21.8 L60.9 24.8", K], ["M41.4 39.5 L39.7 43.5 L38.8 46.5 L36.8 49.1 L32.7 49.8 L30.7 51.5 L26.8 51.1 L22.9 48.5 L20.5 46.1 L19.1 42.9 L18.4 39.9 L18.9 36.6 L21 33.8 L23.8 31 L27 30.3 L29.4 29 L32.9 30 L36.3 31.6 L39.6 33.9 L39.9 36.3 L41.3 38.7", K], ["M80.9 40.6 L80.9 42.9 L78.2 45.8 L76.3 48.3 L73.2 51.1 L70.1 51.8 L66 50.9 L63.3 49.6 L60.5 46 L59.8 43.5 L58.4 39.9 L58.8 36.9 L61.5 32.8 L63.8 31 L66.4 29.4 L69.3 28.2 L72.7 30.3 L76.8 30.7 L78.4 32.8 L80.9 36 L81.1 40.2", K], ["M49 59.9 L47.7 63.6 L46.5 66 L44.3 68.8 L41.6 70.2 L37.4 71.6 L35.1 71 L31.7 69.6 L28.4 66.3 L27.6 63.3 L26.8 59.7 L27.6 56.4 L28.9 52.8 L31.5 50.4 L35.1 50 L37.5 49.7 L40.9 49.5 L43.9 51.9 L47.4 54.3 L48.1 56.3 L48 59.5", K], ["M73.3 60 L72.1 63 L70.2 66 L68 69.5 L65.6 71.2 L62.4 70.7 L58.4 70.5 L55.6 69.4 L53.6 66.1 L50.9 64.1 L51.6 59.6 L52.1 57.1 L53.6 54.2 L55.8 51.1 L58.8 49.5 L61.5 49.6 L65.3 48.9 L67.9 50.9 L70.8 53.1 L71.7 57.2 L73.2 60", K], ["M58.2 46.6 L58.3 49 L57.8 50.6 L55.6 53.7 L53.3 54 L50.1 55 L47.7 54.1 L44.8 52.9 L43 52 L41.4 49 L41.2 45.5 L40.9 43.3 L43.1 40.6 L44.6 39.1 L47.5 36.7 L50.2 36.2 L53.4 36.7 L55.5 38.3 L57 40.3 L59.1 43.3 L58.7 47.1", Y], ["M50 78 Q64 68 72 74 Q62 84 50 78 Z", G]],
  fish: [["M74.5 49.3 L72.1 55.9 L68.6 60.2 L61.8 64.1 L52.6 67.4 L43.5 68.1 L35.3 67.1 L26 65 L19.1 60.1 L16 55.2 L13.6 50 L15.3 44.9 L19.5 38.8 L25.7 35.2 L35 33.5 L43.3 31.8 L53.5 32.2 L62.3 35.3 L68.4 39.6 L72.4 43.9 L74.8 49.8", P], ["M72.3 50.2 L91.9 33.6 L92.6 65.5 L73 50.3", P], ["o", 28, 46, 3, "ink"], ["M44 36 Q50 50 44 64", "none", 2]],
  bird: [["M73.7 56.3 L72.3 61.5 L68.5 64.7 L63.8 69.1 L55.6 70.6 L48 72 L40.1 71.8 L33.4 69.4 L27.2 65.7 L22.9 60.5 L21.4 55.4 L23.1 51.3 L26.5 46.7 L32.3 43.5 L40.4 40.7 L47.9 40.4 L55.8 41 L62.6 42.7 L68.3 46.8 L73.2 51.4 L74 56.7", B], ["M83.3 41.6 L83.6 45.4 L82.8 47.1 L80.1 50 L77.3 51.9 L73.7 51.2 L70.2 52 L67.5 49.7 L65.6 47.8 L64.3 45.6 L64.7 41.5 L64.1 38.3 L66.7 35.8 L67.9 33.9 L70.8 31.9 L74 32.6 L77.1 33.2 L80.2 33.5 L82.4 36.3 L83.1 38.7 L83.5 42.6", B], ["M82.6 39.7 L93.9 44.2 L81.8 46.5 L82.3 39.7", Y], ["o", 76, 40, 2, "ink"], ["M40 52 Q50 36 62 50", "none", 2], ["M44.1 72.3 Q41.8 79.2 42.2 84.5"], ["M54 71.9 Q54.1 77.2 56.3 83.5"]],
  house: [["M22.1 46.3 L78.3 45.9 L77.5 88 L22.6 87.4 L21.6 46.9", L], ["M14.2 48.5 L49.2 15.3 L85.7 48.4 L14.9 48.7", R], ["M41.5 63.8 L58.7 63.2 L58.6 87.9 L42.6 88.8 L41.9 63.6", N], ["M28.7 54.7 L38.6 53.8 L38.5 64.3 L28.8 64.4 L29.3 53.9", B]],
  coin: [["M81.7 49.9 L81 60.3 L76.1 68.8 L69.6 75.4 L59.8 79.8 L50.3 82 L40.4 81.1 L31.2 76.3 L24.4 68.8 L18.8 60.5 L17.5 50.1 L19.8 39.8 L23.7 31.5 L31 24.8 L39.5 20.3 L49.9 17.4 L60.7 20.2 L68.6 24.8 L75.3 31 L80.1 39.7 L81.9 49.1", Y], ["M73.9 50.1 L72.5 57.5 L68.8 63.6 L64.5 69.8 L57.5 72.8 L50.1 74.4 L42.3 72 L36.7 69.2 L31 64 L26.5 57.6 L25.8 50.2 L27.4 43.2 L30.7 35.4 L35.9 30.9 L43.1 27 L50.4 25.6 L56.8 26.8 L64.8 30 L69.8 36.3 L72.1 42.9 L73.9 50.8"], ["M45 40 L52 34 L52 66 M45 66 L59 66"]],
  book: [["M50 24 Q32 16 12 22 L12 80 Q32 74 50 82 Q68 74 88 80 L88 22 Q68 16 50 24 Z", V], ["M50.3 24.2 Q48.8 54.1 50.3 81.7"]],
  clock: [["M84.1 50.2 L82.9 60.6 L77.2 69.9 L70.2 77.5 L60.7 82.9 L50 84.5 L39.3 82.8 L30.7 77.4 L22.5 70.2 L17.1 60.6 L16.6 49.3 L17.1 39 L23.1 30.7 L30.3 22.2 L39.1 18 L49.7 16.4 L61.3 17.5 L70.6 22.6 L77.6 30.4 L82.5 40.1 L85 50.5", W], ["M49.9 50.1 Q51 39.3 50.2 28.4"], ["M49.8 50.1 Q56.6 53 65.7 58.1"], ["o", 50, 20, 2.5, "ink"], ["o", 80, 50, 2.5, "ink"], ["o", 50, 80, 2.5, "ink"], ["o", 20, 50, 2.5, "ink"]],
  globe: [["M84.1 49.8 L82.5 61.2 L77.2 69.8 L70.3 77.6 L59.8 81.7 L49.4 84.6 L39.2 82.8 L30.4 77 L23 70.3 L17.7 60.4 L16.7 49.4 L17 38.7 L22.1 29.6 L29.9 22.5 L39.1 18.4 L49.4 16.7 L60.8 18.3 L70.5 22.3 L77.1 30.4 L82.2 39.4 L83.9 50.4", B], ["M63.8 49.9 L63.1 60.5 L61.6 70.7 L58 78.1 L54.6 81.8 L50.4 84 L45.4 83 L41.7 77.8 L38.6 69.4 L36.2 60.7 L35.6 49.9 L36.6 39.2 L38.5 29.2 L42.4 22.7 L45.4 18.3 L49.3 16.1 L54.8 18.5 L58.4 23.2 L62 29.8 L62.6 38.8 L62.9 50.4"], ["M16.3 50 Q49.1 51.5 83.9 50"], ["M30 30 Q40 26 44 36 Q36 44 30 30 Z M56 58 Q70 54 70 68 Q60 74 56 58 Z", G, 2]],
  atom: [["M90.3 50.5 L87.9 53.6 L81.8 57.5 L73.8 62 L61.6 63 L50.1 64.3 L37.1 63.4 L26 61.5 L17.2 58.6 L12.1 53.9 L10.4 49.9 L11.7 45.3 L18.4 41.2 L25.8 39.2 L38.3 37.2 L49.9 35.4 L62.7 36.5 L73.6 37.9 L82.6 41.9 L87.5 45.9 L90 50.7"], ["M64.6 50 L62.8 61.6 L62.1 73.4 L58.6 82.5 L54.7 88.1 L50.2 90.5 L46.3 88.4 L42.2 82.3 L38.5 72.8 L36.6 61.8 L36.3 50.4 L36.9 38.2 L38.1 26.1 L41.8 16.9 L45.4 11.7 L50.5 10.2 L54.3 12.1 L57.8 17.4 L61.3 26.4 L63.6 37.8 L65.2 49.1"], ["M57.7 50.4 L57.2 52.3 L55.3 53.4 L54.2 55.9 L52 55.9 L50.2 57.3 L48 57.4 L46 56.3 L44.3 54.7 L43.4 52.4 L42.9 50.6 L42.7 47.5 L44.6 46.4 L46.6 44.3 L47.5 42.6 L50.2 43.5 L51.9 42.8 L54 44.5 L55.7 45.4 L56.4 48.5 L58.1 50.4", Y], ["o", 90, 50, 4, "ink"], ["o", 50, 10, 4, "ink"]],
  battery: [["M16.2 32.7 L80 32.3 L80.2 68.3 L16.3 67.7 L15.2 33.4", G], ["M79.4 41.3 L87.7 42.7 L88.6 57.8 L80.2 57.6 L78.6 42", S], ["M29.7 49.8 Q35.6 49.7 41.7 49.8"], ["M35.8 43.9 Q34.8 51 36 55.6"], ["M58 49.9 Q65.1 49.5 70.1 50.5"]],
  magnet: [["M22 70 L22 40 Q22 14 50 14 Q78 14 78 40 L78 70 L62 70 L62 40 Q62 30 50 30 Q38 30 38 40 L38 70 Z", R], ["M22.4 70.2 L38.7 70.7 L38.5 83.8 L21.9 84.3 L22.1 70.6", S], ["M61.7 70.5 L78.4 69.6 L78.3 83.8 L61.7 83.4 L62.1 71.2", S]],
  bulb: [["M50 12 Q76 12 76 40 Q76 54 62 64 L62 72 L38 72 L38 64 Q24 54 24 40 Q24 12 50 12 Z", L], ["M37.2 72.3 L61.2 71.4 L61.9 86.5 L38.8 86.6 L37 73", S], ["M44 64 L44 50 L50 44 L56 50 L56 64", "none", 2]],
  thermometer: [["M44 70 L44 16 Q44 8 50 8 Q56 8 56 16 L56 70"], ["M61.7 77.3 L61.5 82.2 L59.5 85.6 L57.8 87.5 L54.4 89.7 L49.9 89.6 L47 89.4 L42.3 88.1 L40.4 85.8 L38.8 82.1 L38 78.5 L38.5 74.5 L39.9 71.4 L42.9 67.9 L47 66.7 L49.5 66.5 L53.7 66.5 L56.7 68.5 L59.6 71.5 L60.7 74.7 L61.1 77.6", R], ["M50.3 72.2 Q49.7 54.1 50.1 34.5"], ["M60.3 23.8 Q63.3 24.4 65.9 24.2"], ["M59.7 35.6 Q62.8 36.6 66 36"], ["M59.8 48.2 Q63 49.3 66.3 48.4"]],
  ice: [["M21.6 39.9 L56.2 28.3 L79.5 39.3 L45.8 52.4 L22.2 39.2", B], ["M22 39.3 L46.4 51.4 L45.5 85.9 L22.5 73.6 L22.3 40.2", B], ["M45.4 51.5 L80.4 40.1 L79.2 74.2 L46.7 85.9 L45.4 51.4", W], ["M55.8 60.5 Q62 57.8 65.6 55.9"]],
  rock: [["M13.9 76.4 L22.1 45.4 L43.5 32.3 L69.7 37.3 L85.6 60.1 L80.7 77.8 L13.4 77", S], ["M40 49.6 Q43.7 53.4 49.9 58.3"]],
  apple: [["M50 30 Q30 18 20 40 Q14 70 36 84 Q44 88 50 84 Q56 88 64 84 Q86 70 80 40 Q70 18 50 30 Z", R], ["M50 30 Q50 18 56 12"], ["M54 20 Q66 12 72 20 Q62 26 54 20 Z", G]],
  car: [["M12 64 L12 52 Q14 46 22 46 L30 32 Q33 28 40 28 L62 28 Q68 28 72 34 L80 46 Q90 47 90 54 L90 64 Z", R], ["M34 34 L40 34 L40 46 L28 46 Z M46 34 L62 34 L70 46 L46 46 Z", B, 2], ["M36.8 65.5 L35.9 68.8 L34.5 71.5 L33.5 73.9 L30.6 75 L27.2 75.7 L25.8 75.2 L23.4 73.9 L20.2 70.5 L19.5 69.4 L19.4 65.5 L20.1 62.7 L20.5 60.3 L23.1 58.4 L25.9 57.4 L27.5 57.3 L31.4 57 L32.5 58.3 L34.9 60.1 L37.3 63.7 L36.9 65.5", D], ["M80.5 66.1 L80.1 69.2 L79.2 71.1 L76.7 72.7 L74.4 75.1 L72.2 75.1 L68.8 74.2 L66.2 72.6 L64.9 71.3 L63.7 69.1 L63.7 66.1 L63 63.3 L65.3 60.3 L66.3 59.5 L69.8 57.2 L72.1 57.4 L74.8 57 L76.8 59.1 L79.8 60.2 L80.5 63.9 L81.2 66.3", D]],
  rocket: [["M50 8 Q70 26 66 64 L34 64 Q30 26 50 8 Z", S], ["M57.5 33.3 L56.8 36.1 L56.4 37.7 L54.7 40.4 L51.9 41.2 L50.4 41.2 L47.2 41.2 L46 40.3 L44.5 38.2 L43.6 36.9 L43.3 33.9 L44 31.9 L44.7 29.7 L46.5 29.1 L47.6 27.5 L49.4 27 L51.4 27.3 L54.1 27.7 L55.7 29.9 L57.3 31.7 L57 32.3", B], ["M34.6 50.8 L19.6 72.3 L33.5 65.3 L34.7 50.7", R], ["M65.9 50.5 L80.3 72.4 L66 65.8 L65 50.3", R], ["M40 66 Q50 92 60 66", Y]],
  computer: [["M22 22.2 L78.5 22.5 L78.2 62.2 L21.3 62.6 L22.8 23", S], ["M27.1 27.4 L73.7 27.6 L73.5 56.4 L27 56.2 L26.9 26.9", B], ["M11.5 66.2 L87.4 65.2 L93.7 77.3 L5.7 77.2 L12.1 67.1", S]],
  scales: [["M50.2 14.5 Q50.8 49.6 49.7 83.9"], ["M30 87.8 Q49.1 89.1 70.4 88.2"], ["M13.7 25.6 Q50.8 25.2 86 26.4"], ["M14 26 L6 50 L22 50 Z M86 26 L78 50 L94 50 Z"], ["M23.5 51.8 L24.3 53.6 L21.6 53.8 L20.1 53.7 L16.9 54.2 L13.8 55.3 L10.5 54.1 L8.3 53.9 L5.5 54.5 L5.2 53.1 L3.6 51.6 L5.1 50.9 L6.7 50.8 L8.8 49.4 L10.5 48.8 L13.4 48.2 L16.9 49.3 L19.6 50.1 L22.5 50.9 L23.3 51.1 L23.2 51.6", Y], ["M95.7 51.4 L95.4 52.8 L93.7 53.1 L92.3 54.4 L88.6 54.8 L86.1 55.8 L83.5 55.3 L80.2 54.4 L77.8 53.8 L76.9 53.6 L75.4 51.5 L76.4 50.6 L77.2 50.7 L80 49.8 L82.7 49.7 L85.9 49.2 L89.4 49.4 L92.4 49 L94 50 L95.8 51.6 L94.9 52.1", Y]],
  beaker: [["M28 14 L72 14 M32 14 L32 82 Q32 88 38 88 L62 88 Q68 88 68 82 L68 14"], ["M33 52 L67 52 L67 82 Q67 87 62 87 L38 87 Q33 87 33 82 Z", V, 2], ["M40.5 30.4 Q42.8 30.7 48.3 29.6"], ["M39.5 41.9 Q44.2 40.5 47.5 42"]],
  key: [["M44.3 50.3 L43.5 54.2 L41 59.8 L37.5 63.3 L33.2 64.8 L28.6 65.6 L23.1 64.6 L18 62.3 L15.8 59.8 L12.7 54.4 L12.3 49.3 L12.1 44.3 L15.6 41 L18.6 36.7 L23.9 34.2 L28.7 34.3 L33.6 34.5 L37.4 36.9 L40.2 40.5 L42.9 44.4 L44.8 51.2", Y], ["M33.2 50.4 L32.1 52.1 L32.7 52.3 L31 53.7 L29.7 55 L28.3 54.7 L26.9 54.3 L24.6 53.3 L23.8 52.4 L23.2 52.1 L22.8 50.6 L23.9 48.2 L23.5 47.2 L25.6 46.1 L26 45.6 L28.8 44.5 L30.3 44.5 L30.8 46.7 L32.5 47.8 L33.2 48 L33.8 50.3"], ["M44 49.8 Q65.8 49.3 89.6 50.4"], ["M75.9 50 Q77.5 56.1 76.4 62"], ["M85.5 50.5 Q86.7 53.6 86 60.5"]],
  // Product demos: software and infrastructure (demo-visuals inventory).
  server: [["M20 12 L80 12 L80 34 L20 34 Z", S], ["M20 39 L80 39 L80 61 L20 61 Z", S], ["M20 66 L80 66 L80 88 L20 88 Z", S], ["o", 30, 23, 3.5, G], ["o", 30, 50, 3.5, G], ["o", 30, 77, 3.5, Y], ["M44 23 L70 23"], ["M44 50 L70 50"], ["M44 77 L70 77"]],
  database: [["M18 22 Q50 38 82 22 L82 78 Q50 94 18 78 Z", B], ["M18 22 C18 8 82 8 82 22 C82 36 18 36 18 22 Z", W], ["M18 42 Q50 58 82 42"], ["M18 61 Q50 77 82 61"]],
  browser: [["M10 16 L90 16 L90 84 L10 84 Z", W], ["M10 16 L90 16 L90 30 L10 30 Z", S], ["o", 18, 23, 2.5, R], ["o", 26, 23, 2.5, Y], ["o", 34, 23, 2.5, G], ["M44 23 L82 23", undefined, 2], ["M20 44 L54 44"], ["M20 56 L80 56"], ["M20 68 L64 68"], ["M62 38 L80 38 L80 50 L62 50 Z", B]],
  phone: [["M30 8 Q30 4 35 4 L65 4 Q70 4 70 8 L70 92 Q70 96 65 96 L35 96 Q30 96 30 92 Z", S], ["M35 14 L65 14 L65 80 L35 80 Z", B], ["M45 9 L55 9", undefined, 2], ["o", 50, 88, 3, W]],
  plug: [["M40 36 L40 16", undefined, 5], ["M60 36 L60 16", undefined, 5], ["M28 36 L72 36 L72 56 Q72 72 50 72 Q28 72 28 56 Z", Y], ["M50 72 Q50 90 74 92"]],
  queue: [["M6 32 L94 32"], ["M6 72 L94 72"], ["M12 40 L32 40 L32 64 L12 64 Z", Y], ["M40 40 L60 40 L60 64 L40 64 Z", Y], ["M68 40 L88 40 L88 64 L68 64 Z", Y], ["M62 16 L90 16"], ["M83 10 L90 16 L83 22"]],
  lock: [["M32 46 L32 32 Q32 12 50 12 Q68 12 68 32 L68 46", undefined, 5], ["M20 46 L80 46 L80 90 L20 90 Z", Y], ["o", 50, 62, 5, "ink"], ["M50 66 L50 77", undefined, 5]],
  chip: [["M38 26 L38 12"], ["M50 26 L50 12"], ["M62 26 L62 12"], ["M38 74 L38 88"], ["M50 74 L50 88"], ["M62 74 L62 88"], ["M26 38 L12 38"], ["M26 50 L12 50"], ["M26 62 L12 62"], ["M74 38 L88 38"], ["M74 50 L88 50"], ["M74 62 L88 62"],
    ["M26 26 L74 26 L74 74 L26 74 Z", V], ["M38 38 L62 38 L62 62 L38 62 Z", W], ["M50 42 L50 58"], ["M42 50 L58 50"]],
  chart: [["M24 68 L36 68 L36 86 L24 86 Z", B], ["M44 54 L56 54 L56 86 L44 86 Z", B], ["M64 36 L76 36 L76 86 L64 86 Z", G], ["M14 12 L14 86 L92 86"], ["M20 56 L44 40 L58 46 L84 20", undefined, 4], ["M73 19 L84 20 L83 31", undefined, 4]],
  terminal: [["M8 16 L92 16 L92 84 L8 84 Z", W], ["M8 16 L92 16 L92 30 L8 30 Z", S], ["M20 44 L32 54 L20 64", undefined, 4], ["M40 64 L60 64", undefined, 4]],
  mic: [["M38 14 Q38 6 50 6 Q62 6 62 14 L62 46 Q62 56 50 56 Q38 56 38 46 Z", S], ["M43 22 L57 22", undefined, 2], ["M43 32 L57 32", undefined, 2], ["M43 42 L57 42", undefined, 2], ["M26 38 Q26 68 50 68 Q74 68 74 38"], ["M50 68 L50 86"], ["M34 88 L66 88", undefined, 4]],
  mail: [["M10 24 L90 24 L90 78 L10 78 Z", W], ["M10 24 L50 54 L90 24"], ["M10 78 L40 48"], ["M90 78 L60 48"]],
  // Everyday product and lesson things (added 2026-11-27).
  card: [["M8 24 L92 24 L92 78 L8 78 Z", V], ["M8 36 L92 36 L92 46 L8 46 Z", "ink"], ["M18 60 L30 60 L30 68 L18 68 Z", Y], ["M44 64 L80 64", undefined, 2]],
  cart: [["M8 16 L22 16 L32 64 L80 64"], ["M26 28 L88 28 L80 54 L30 54 Z", Y], [ring(38, 80, 7), W], [ring(72, 80, 7), W]],
  search: [[ring(42, 42, 26), B], ["M61 61 L88 88", undefined, 8], ["M30 34 Q34 26 42 24", undefined, 2]],
  file: [["M22 8 L62 8 L80 26 L80 92 L22 92 Z", W], ["M62 8 L62 26 L80 26"], ["M34 44 L68 44 M34 58 L68 58 M34 72 L56 72", undefined, 2]],
  calendar: [["M12 20 L88 20 L88 90 L12 90 Z", W], ["M12 20 L88 20 L88 38 L12 38 Z", R], ["M30 10 L30 28 M70 10 L70 28", undefined, 5], ["o", 30, 54, 4, "ink"], ["o", 50, 54, 4, "ink"], ["o", 70, 54, 4, "ink"], ["o", 30, 72, 4, "ink"], ["o", 50, 72, 4, R]],
  bell: [["M50 12 Q74 12 76 42 L78 66 L88 76 L12 76 L22 66 L24 42 Q26 12 50 12 Z", Y], ["M40 82 Q50 94 60 82", undefined, 4], ["M50 4 L50 12"]],
  chat: [["M10 18 L72 18 L72 58 L36 58 L22 72 L24 58 L10 58 Z", W], ["M50 40 L90 40 L90 74 L80 74 L82 86 L68 74 L50 74 Z", G], ["M22 32 L58 32 M22 44 L46 44", undefined, 2]],
  camera: [["M8 32 L30 32 L38 20 L62 20 L70 32 L92 32 L92 84 L8 84 Z", S], [ring(50, 56, 18), B], [ring(50, 56, 8), W], ["o", 80, 42, 3, "ink"]],
  pin: [["M50 94 Q20 56 20 38 Q20 10 50 10 Q80 10 80 38 Q80 56 50 94 Z", R], [ring(50, 38, 11), W]],
  shield: [["M50 6 L86 20 Q86 70 50 94 Q14 70 14 20 Z", G], ["M34 50 L46 62 L68 36", undefined, 5]],
  wifi: [["M10 40 Q50 4 90 40", undefined, 5], ["M24 54 Q50 30 76 54", undefined, 5], ["M37 68 Q50 56 63 68", undefined, 5], ["o", 50, 82, 6, "ink"]],
  target: [[ring(46, 54, 36), W], [ring(46, 54, 24), R], [ring(46, 54, 12), W], ["o", 46, 54, 4, "ink"], ["M46 54 L86 14", undefined, 3], ["M78 10 L90 10 L90 22", undefined, 3]],
  warning: [["M50 8 L94 88 L6 88 Z", Y], ["M50 36 L50 62", undefined, 6], ["o", 50, 75, 4, "ink"]],
  check: [[ring(50, 50, 40), G], ["M30 52 L44 66 L72 36", undefined, 7]],
  brain: [["M50 16 Q36 8 26 18 Q12 20 14 36 Q4 46 12 58 Q10 74 26 78 Q34 90 50 84 Q66 90 74 78 Q90 74 88 58 Q96 46 86 36 Q88 20 74 18 Q64 8 50 16 Z", K], ["M50 16 L50 84"], ["M28 36 Q38 40 34 50 M72 36 Q62 40 66 50 M26 62 Q36 60 40 70 M74 62 Q64 60 60 70", undefined, 2]],
  pill: [["M20 64 L52 32 Q64 20 76 32 Q88 44 76 56 L44 88 Q32 100 20 88 Q8 76 20 64 Z", W], ["M36 48 L52 32 Q64 20 76 32 Q88 44 76 56 L60 72 Z", R]],
  dna: [["M30 8 C30 30 70 30 70 50 C70 70 30 70 30 92"], ["M70 8 C70 30 30 30 30 50 C30 70 70 70 70 92"], ["M31.8 17.5 Q49.4 17 67.6 17.6"], ["M33.7 82.1 Q51.4 81.8 66.1 82.2"], ["M35.5 35.6 Q48.8 34.9 63.7 36.5"], ["M35.9 64.2 Q50.3 65 64.1 63.8"]],
};

/** What each icon can stand for: shown to the model next to the id. */
const MEANS: Record<string, string> = {
  sun: "sunlight, heat, energy, day", cloud: "cloud, vapour, condensation", rain: "rain, precipitation, storm", sea: "sea, ocean, lake, water body",
  mountain: "mountain, hills, land, rocks", wind: "wind, air, gas, breath", lightning: "electricity, lightning, power, sudden event", seedling: "plant, growth, seed, sprout",
  wheat: "crops, farming, food, harvest, grain", germ: "germ, bacteria, virus, disease (never an insect)", heart: "heart, blood, love, life",
  person: "one person, leader, citizen, worker, a role or job (engineer, designer, teacher, customer, user)", people: "people, group, population, society, public, a team, staff, hires, students", crown: "king, queen, ruler, emperor, royalty, nawab",
  soldier: "soldier, army, troops", swords: "battle, war, fight, conflict", dagger: "betrayal, conspiracy, murder, weapon", cannon: "cannon, artillery, attack",
  flag: "nation, country, independence, victory, colony", fort: "fort, castle, kingdom, capital", ship: "ship, trade, voyage, navy, explorers", scroll: "treaty, law, document, agreement, constitution",
  pyramid: "pyramid, ancient Egypt, monument", factory: "factory, industry, pollution, production", train: "train, railway, transport", gear: "machine, mechanism, process, technology",
  drop: "water drop, liquid", fire: "fire, burning, heat, combustion", tree: "tree, forest, wood", leaf: "leaf, photosynthesis", flower: "flower, pollination",
  fish: "fish, sea life", bird: "a bird, flight (never another animal)", house: "house, home, shelter, family", coin: "money, tax, wealth, trade, price", book: "book, knowledge, education, religion text",
  clock: "time, period, rate", globe: "earth, world, planet, global", atom: "atom, element, particle", battery: "battery, cell, stored energy", magnet: "magnet, magnetism, attraction",
  bulb: "light bulb, idea, light, electricity use", thermometer: "temperature", ice: "ice, cold, freezing, solid", rock: "rock, stone, mineral", apple: "fruit, food, gravity",
  car: "car, vehicle, motion", rocket: "rocket, space, launch, thrust", computer: "computer, laptop, desktop", scales: "balance, justice, equality, weighing", beaker: "chemical, solution, experiment",
  key: "key, unlock, secret, answer", dna: "DNA, gene, heredity",
  server: "server, backend, host, data centre", database: "database, storage, records", browser: "website, web app, browser, web page",
  phone: "phone, mobile app, SMS", plug: "API, integration, connector, plug-in", queue: "queue, pipeline, jobs, buffer",
  lock: "security, privacy, password, encryption", chip: "AI model, chip, machine learning, processor", chart: "growth, metrics, analytics, revenue",
  terminal: "code, terminal, command line, script", mic: "microphone, voice, speech, audio", mail: "email, mail, message, newsletter",
  card: "payment, credit card, checkout, billing", cart: "shopping cart, e-commerce, order, purchase", search: "search, find, look up, query, inspect",
  file: "file, document, report, page, upload", calendar: "date, schedule, booking, deadline, event", bell: "notification, alert, reminder, alarm",
  chat: "chat, conversation, messages, support, comments", camera: "camera, photo, video, image capture", pin: "location, map, place, address, delivery",
  shield: "protection, safety, trust, verified, defence", wifi: "network, internet, wireless, connection, online", target: "goal, target, aim, objective",
  warning: "warning, risk, error, danger, problem", check: "done, success, correct, approved, complete", brain: "brain, mind, thinking, memory, learning",
  pill: "medicine, drug, treatment, pharmacy",
};

export interface IconInfo { id: string; means: string }

export const ICONS: IconInfo[] = Object.keys(ART).map((id) => ({ id, means: MEANS[id] ?? id }));
export const ICON_IDS: ReadonlySet<string> = new Set(Object.keys(ART));

/** Only the palette above (or ink), so model or saved data can never inject markup through a fill. */
const fillOf = (f?: string) => (f === "ink" ? "currentColor" : f && /^#[0-9A-F]{6}$/.test(f) ? f : "none");

/** The icon in the house style, in 100x100 user units, or null for an unknown id. Deterministic (seeded by geometry). */
export function iconSvg(id: string): string | null {
  const marks = Object.hasOwn(ART, id) ? ART[id]! : null;
  if (!marks) return null;
  const plain = marks.map((m) => (m[0] === "o"
    ? `<circle cx="${m[1]}" cy="${m[2]}" r="${m[3]}" fill="${fillOf(m[4] as string | undefined)}"/>`
    : `<path d="${m[0]}" fill="${fillOf(m[1] as string | undefined)}" stroke-width="${m[2] ?? 3}"/>`)).join("");
  return restyle(`<svg>${plain}</svg>`);
}
