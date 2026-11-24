// SVG 1.1 single-stroke font -> glyph table (used by scripts/gen-glyphs.mjs, which writes emsTech.ts).
// Each glyph becomes ordered pen strokes in em/1000 units, y down, baseline at 0. Plotter fonts often run
// back over a line they just drew instead of lifting the pen; those retraces are cut into real pen lifts,
// so a jittered variant never shows a doubled line and the write-on never pauses on an invisible retrace.

/** advance width, then strokes as flat [x0, y0, x1, y1, ...] lists. */
export type GlyphTable = Record<string, [number, number[][]]>;

const ENTITY: Record<string, string> = { amp: "&", apos: "'", quot: '"', lt: "<", gt: ">" };
const decode = (s: string) =>
  s.replace(/&#x([0-9a-f]+);|&#(\d+);|&(amp|apos|quot|lt|gt);/gi, (_, hex, dec, name) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENTITY[name.toLowerCase()],
  );
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

type Pt = [number, number];

/** Absolute M/L/C path data -> polylines (cubics flattened to 8 segments). Other commands are not in these fonts. */
export function pathToPolylines(d: string): Pt[][] {
  const tokens = d.match(/[MLC]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const lines: Pt[][] = [];
  let cmd = "", cur: Pt[] = [];
  for (let i = 0; i < tokens.length; ) {
    if (/^[MLC]$/i.test(tokens[i])) cmd = tokens[i++].toUpperCase();
    const num = (k: number) => Number(tokens[i + k]);
    if (cmd === "C") {
      const p0 = cur[cur.length - 1];
      const [x1, y1, x2, y2, x, y] = [0, 1, 2, 3, 4, 5].map(num);
      for (let s = 1; s <= 8; s++) {
        const t = s / 8, u = 1 - t;
        cur.push([u * u * u * p0[0] + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x, u * u * u * p0[1] + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y]);
      }
      i += 6;
      continue;
    }
    if (cmd === "M") {
      cur = [];
      lines.push(cur);
      cmd = "L"; // extra pairs after M are line-tos
    }
    cur.push([num(0), num(1)]);
    i += 2;
  }
  return lines.filter((l) => l.length > 0);
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return dist(p, [a[0] + t * dx, a[1] + t * dy]);
}

const onPath = (p: Pt, line: Pt[], tol: number) => line.some((a, i) => i > 0 && distToSegment(p, line[i - 1], a) <= tol);

/** How natural it is to draw a→b: down and to the right (y down) score high. */
const natural = (a: Pt, b: Pt) => (b[1] - a[1] + b[0] - a[0]) / (dist(a, b) || 1);

/**
 * Cuts a polyline where the pen turns back over the line it just drew. The retraced points are dropped;
 * the spur (the bit drawn just before the turn) stays in whichever stroke draws it down/right.
 * Coordinates are y down.
 */
export function splitRetraces(pts: Pt[], tol = 30): Pt[][] {
  const out: Pt[][] = [];
  let cur: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i], tip = cur[cur.length - 1];
    const prev = cur[cur.length - 2];
    const reverses = prev && ((tip[0] - prev[0]) * (p[0] - tip[0]) + (tip[1] - prev[1]) * (p[1] - tip[1])) / (dist(prev, tip) * dist(tip, p) || 1) < -0.85;
    // Retraced points: the run of next points lying on what this stroke already drew.
    let j = i - 1;
    while (reverses && j + 1 < pts.length && onPath(pts[j + 1], cur, tol)) j++;
    // A single long segment can also run back past the previous point (an H stem drawn up, then down past it).
    if (!reverses || (j < i && distToSegment(prev, tip, p) > tol)) {
      cur.push(p);
      continue;
    }
    const end = j >= i ? pts[j] : prev;
    // Index of the drawn point the retrace came back to: the spur is cur[k..].
    let k = 0;
    cur.forEach((q, n) => { if (dist(q, end) < dist(cur[k], end)) k = n; });
    if (natural(cur[k], tip) >= natural(tip, cur[k])) {
      out.push(cur);
      cur = [end];
    } else {
      out.push(cur.slice(0, k + 1));
      cur = cur.slice(k).reverse();
    }
    i = Math.max(j, i - 1);
  }
  out.push(cur);
  return out.filter((s) => s.length > 1 || out.length === 1);
}

const r = (v: number) => Math.round(v) + 0; // + 0 turns -0 into 0

/** Widest left side bearing kept: the font sets narrow glyphs (i, l, 1) far right in their box, which reads as a gap. */
export const MAX_LEFT_BEARING = 100;

/**
 * Parses every <glyph> with a unicode of one character. Glyphs whose ink overhangs the advance are recentred,
 * and left bearings above MAX_LEFT_BEARING are trimmed (kerning-light spacing).
 */
export function parseSvgFont(src: string): GlyphTable {
  const defAdv = Number(attr(/<font\b[^>]*>/.exec(src)?.[0] ?? "", "horiz-adv-x") ?? 500);
  const table: GlyphTable = {};
  for (const [tag] of src.matchAll(/<glyph\b[^>]*>/g)) {
    const u = attr(tag, "unicode");
    const ch = u === undefined ? "" : decode(u);
    if ([...ch].length !== 1) continue;
    let adv = Number(attr(tag, "horiz-adv-x") ?? defAdv);
    const strokes = pathToPolylines(attr(tag, "d") ?? "").flatMap((l) => splitRetraces(l.map(([x, y]): Pt => [x, -y])));
    const xs = strokes.flat().map((p) => p[0]);
    const lo = Math.min(...xs), hi = Math.max(...xs);
    let shift = 0;
    if (hi > adv && hi - lo > adv) [shift, adv] = [-lo, hi - lo]; // wider than its advance: widen it
    else if (hi > adv) shift = (adv - lo - hi) / 2; // hangs past its advance: centre it
    const trim = xs.length ? Math.max(0, lo + shift - MAX_LEFT_BEARING) : 0; // a space has no ink to measure
    shift -= trim;
    adv -= trim;
    table[ch] = [r(adv), strokes.map((s) => s.flatMap(([x, y]) => [r(x + shift), r(y)]))];
  }
  return table;
}

/** Font credit lines from the <metadata> block, kept with the generated table (OFL requires it). */
export function fontCredit(src: string): string {
  return (/<metadata>([\s\S]*?)<\/metadata>/.exec(src)?.[1] ?? "").trim();
}
