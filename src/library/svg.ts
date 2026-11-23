// Tiny SVG string builders shared by component renderers, stickers-in-cards and PDF export.
// Strokes use currentColor so the canvas can apply ink or the AI ink tint.
export interface Part { id: string; svg: string }

const n = (v: number) => (Math.round(v * 10) / 10).toString();

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export const line = (x1: number, y1: number, x2: number, y2: number, w = 3) =>
  `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="currentColor" stroke-width="${w}" stroke-linecap="round"/>`;

export const rect = (x: number, y: number, w: number, h: number, fill = "none", sw = 3) =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="4" fill="${fill}" stroke="currentColor" stroke-width="${sw}"/>`;

export const circle = (cx: number, cy: number, r: number, fill = "none", sw = 3) =>
  `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${fill}" stroke="currentColor" stroke-width="${sw}"/>`;

export const ellipse = (cx: number, cy: number, rx: number, ry: number, fill = "none", sw = 3) =>
  `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill}" stroke="currentColor" stroke-width="${sw}"/>`;

export const path = (d: string, fill = "none", sw = 3) =>
  `<path d="${d}" fill="${fill}" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`;

export const text = (x: number, y: number, s: string, size = 22, anchor: "start" | "middle" | "end" = "middle") =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${size}" text-anchor="${anchor}" fill="currentColor" font-family="var(--font-hand, Kalam), cursive">${esc(s)}</text>`;

/** Straight arrow with an open head. */
export function arrow(x1: number, y1: number, x2: number, y2: number, w = 3, head = 12): string {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const h1 = [x2 - head * Math.cos(a - 0.45), y2 - head * Math.sin(a - 0.45)];
  const h2 = [x2 - head * Math.cos(a + 0.45), y2 - head * Math.sin(a + 0.45)];
  return line(x1, y1, x2, y2, w) + path(`M${n(h1[0])} ${n(h1[1])} L${n(x2)} ${n(y2)} L${n(h2[0])} ${n(h2[1])}`, "none", w);
}

export const group = (id: string, inner: string) => `<g data-part="${esc(id)}">${inner}</g>`;

/** Wraps parts into one SVG, showing only `visible` part ids (all when undefined). */
export function composeSvg(parts: Part[], bbox: { w: number; h: number }, visible?: Set<string>): string {
  const body = parts.filter((p) => !visible || visible.has(p.id)).map((p) => group(p.id, p.svg)).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${bbox.w}" height="${bbox.h}" viewBox="0 0 ${bbox.w} ${bbox.h}">${body}</svg>`;
}
