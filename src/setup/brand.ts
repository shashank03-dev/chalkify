// Brand colours for a demo (brand-palette skill): the same checks as .claude/skills/brand-palette/scripts/
// check-palette.mjs (a test keeps the two in step), used in setup on the colours found on the presenter's site or
// logo. Each colour passes, is adjusted (same hue) or replaced, and the first ones that pass become the pack's
// palette. Why the thresholds: see the skill.
import { HOUSE_PALETTE } from "./demo";

export const PAPER = "#FCFBF7", INK = "#1C1D22", RING = "#E5484D", HOUSE = "#3B3FD8";
export const RULES = { minStroke: 3, minInkOnFill: 4.5, minSat: 0.25, minDistInk: 0.18, ringHue: 20, tint: 0.22 } as const;

type RGB = [number, number, number];
export type Verdict = "pass" | "adjusted" | "replaced" | "duplicate" | "invalid";
export interface Checked { input: string; verdict: Verdict; reasons: string[]; use: string | null; onPaper?: number; fill?: string; inkOnFill?: number; ringClash?: boolean; fillOk?: boolean }

export function parse(hex: string): RGB | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? m[1]!.split("").map((c) => c + c).join("") : m[1]!;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
}
const toHex = (rgb: number[]) => "#" + rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
const lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export const luminance = (rgb: number[]) => 0.2126 * lin(rgb[0]!) + 0.7152 * lin(rgb[1]!) + 0.0722 * lin(rgb[2]!);
export function contrast(a: number[], b: number[]) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
export function hsl(rgb: number[]): RGB {
  const [R, G, B] = rgb.map((v) => v / 255) as RGB, max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}
export function fromHsl(v: number[]): RGB {
  const [h, s, l] = v as RGB, c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v * t + b[i]! * (1 - t));
const hueDist = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const dist = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => (v - b[i]!) / 255)) / Math.sqrt(3);

export function check(input: string): Checked {
  const rgb = parse(input);
  if (!rgb) return { input, verdict: "invalid", reasons: ["not a hex colour"], use: null };
  const paper = parse(PAPER)!, ink = parse(INK)!;
  const s = hsl(rgb)[1];
  const reasons: string[] = [];
  let verdict: Verdict = "pass", use: number[] = rgb;
  if (s < RULES.minSat) {
    verdict = "replaced";
    reasons.push(`too grey to be an accent (saturation ${s.toFixed(2)} < ${RULES.minSat}): house indigo instead`);
    use = parse(HOUSE)!;
  } else if (dist(rgb, ink) < RULES.minDistInk) {
    verdict = "adjusted";
    reasons.push("too close to the ink to stand out: lightened, same hue");
    const [hh, ss] = hsl(rgb);
    let ll = hsl(rgb)[2];
    while (ll < 0.6 && (dist(fromHsl([hh, ss, ll]), ink) < RULES.minDistInk * 1.5 || ll < 0.3)) ll += 0.01;
    use = fromHsl([hh, ss, ll]);
  } else if (contrast(rgb, paper) < RULES.minStroke) {
    verdict = "adjusted";
    reasons.push(`${contrast(rgb, paper).toFixed(2)}:1 on the paper, needs ${RULES.minStroke}:1: darkened, same hue`);
    const [hh, ss] = hsl(rgb);
    let ll = hsl(rgb)[2];
    while (ll > 0.05 && contrast(fromHsl([hh, ss, ll]), paper) < RULES.minStroke) ll -= 0.01;
    use = fromHsl([hh, ss, ll]);
  }
  const [uh, us] = hsl(use);
  const ringClash = hueDist(uh, hsl(parse(RING)!)[0]) <= RULES.ringHue && us >= 0.5;
  if (ringClash) reasons.push("close to the highlight red: the pointing ring must switch to the house blue for this demo");
  const darkened = verdict === "adjusted" && luminance(use) < luminance(rgb);
  const fill = darkened && contrast(ink, rgb) >= RULES.minInkOnFill ? rgb : mix(use, paper, RULES.tint);
  const inkOnFill = contrast(ink, fill);
  return {
    input: toHex(rgb), verdict, reasons, use: toHex(use),
    onPaper: Number(contrast(use, paper).toFixed(2)), fill: toHex(fill), inkOnFill: Number(inkOnFill.toFixed(2)),
    ringClash, fillOk: inkOnFill >= RULES.minInkOnFill,
  };
}

/** Two brand colours that look the same on the board are one colour: the second is dropped. */
export function palette(inputs: string[]): Checked[] {
  const out: Checked[] = [];
  for (const c of inputs.map(check)) {
    if (c.use && out.some((o) => o.use && dist(parse(o.use)!, parse(c.use!)!) < 0.12)) out.push({ ...c, verdict: "duplicate", reasons: [...c.reasons, "looks the same as an earlier brand colour on the board"], use: null });
    else out.push(c);
  }
  return out;
}

/** A colour found for the brand, and where it came from (the skill's order of trust). */
export interface Found { hex: string; from: "logo" | "theme-color" | "css-variable" | "css" }
export type Palette = { brand: string; accent?: string; fill: string; ring?: string };

/**
 * The pack's palette from the colours found, at most three, trusted in the order given: the first colour that is
 * not replaced or a duplicate is the brand, the next the accent; the fill is the brand's. A red brand moves the
 * pointing ring to the house blue. None usable: the house palette. With each colour, the line shown to the presenter.
 */
export function brandPalette(found: Found[]): { palette: Palette; checked: (Checked & { from: Found["from"] })[] } {
  const top = found.slice(0, 3), checked = palette(top.map((f) => f.hex)).map((c, i) => ({ ...c, from: top[i]!.from }));
  const ok = checked.filter((c) => c.verdict === "pass" || c.verdict === "adjusted");
  if (!ok.length) return { palette: { ...HOUSE_PALETTE }, checked };
  const b = ok[0]!, a = ok[1];
  return { palette: { brand: b.use!, ...(a ? { accent: a.use! } : {}), fill: b.fill!, ...(b.ringClash ? { ring: "#2563EB" } : {}) }, checked };
}
