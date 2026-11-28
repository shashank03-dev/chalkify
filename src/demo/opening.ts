// The demo opening, "Problem to product" (demo-visuals skill): the pain word in grey, scratched once, its strokes
// sliding into the product name in the brand colour with an underline; then the tagline; then "Up next: <topic>".
// Each step is reached by the presenter's own words, forward only, and a step they skip is skipped. This module is
// pure: which step a line reaches, what each step looks like, and the stop-motion frames between two steps.
import { HAND, handStrokes, penGroup, strokePaths, strokeWidthFor, variantsMarkup, type HandStroke } from "@/canvas/handwriting/handwriting";
import { MOTION } from "@/canvas/animation/motion";
import { MORPH, mixHex, morphEase, morphFrames, scribbleFrames, tooDifferent } from "@/canvas/animation/morph";
import { esc } from "@/library/design";
import { normText } from "@/board/types";

/** The steps, in order. */
export const STAGES = ["problem", "name", "line", "next"] as const;
export type OpeningStage = (typeof STAGES)[number];

/** What the opening needs from a Demo Pack (sent to the page with the pack). */
export interface OpeningCues {
  product: string;
  saidAs?: string;
  /** The pain they open with (talk.problem, at most 3 words). */
  problem?: string;
  /** The tagline the name turns into (talk.opening, at most 5 words), and other ways of saying it (opening-topic cues). */
  line?: string;
  lineCues: string[];
  /** The first topic of the talk proper: "Up next: <title>" when one of its cues is said. */
  next?: { title: string; cues: string[] };
  /** #RRGGBB */
  brand: string;
  /** The product's logo (SVG markup), shown beside the name. */
  logo?: string;
}

/** Sizes and inks of the steps. The problem is in a quiet grey; everything after it is the brand. */
export const OPENING = {
  fontPx: { problem: 72, name: 112, line: 80, next: 64, cta: 80, end: 112 } as Record<OpeningStage | ClosingStage, number>,
  problemInk: "#6B6C75",
  maxWidth: 1400,
  /** Frames of the scratch across the problem before it turns into the name. */
  scratchFrames: 2,
  /**
   * How long after a step its morph may still start: the board renders a new step at once, so this only has to cover
   * that render; a reload after it shows the finished step without replaying.
   */
  liveMs: 600,
  /** Between two steps said in one line: the first settles and is read before the next plays (snap and hold). */
  holdMs: 1200,
} as const;

const words = (s: string) => normText(s).split(" ").filter(Boolean);
const stem = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
/** Every word of `phrase` is in `said` (plural or not): "slide deck" says "slide decks". */
export const saysAll = (said: string, phrase: string) => {
  const have = new Set(words(said).map(stem));
  const need = words(phrase).map(stem);
  return need.length > 0 && need.every((w) => have.has(w));
};
/** `phrase` said as whole words, in order. */
export const saysExactly = (said: string, phrase: string) => !!normText(phrase) && ` ${normText(said)} `.includes(` ${normText(phrase)} `);

/** Which steps this line says, in order. */
function said(c: OpeningCues, line: string): Set<OpeningStage> {
  const hit = new Set<OpeningStage>();
  if (c.problem && saysAll(line, c.problem)) hit.add("problem");
  if ([c.product, c.saidAs].some((n) => n && saysExactly(line, n))) hit.add("name");
  if ((c.line && saysAll(line, c.line)) || c.lineCues.some((q) => saysExactly(line, q))) hit.add("line");
  if (c.next?.cues.some((q) => saysExactly(line, q))) hit.add("next");
  return hit;
}

/**
 * The steps a final line plays, in order, after `at` (the step on the board now; null: not started). Every step the
 * line says is played, one after another, so "slide decks are dead, so we built Chalkify" shows the problem and then
 * turns it into the name. Forward only. The opening starts only with the problem or the name: a tagline or a topic
 * alone is the talk, not an opening. Empty when the line moves nothing.
 */
export function openingSteps(c: OpeningCues, at: OpeningStage | null, line: string): OpeningStage[] {
  const hit = said(c, line);
  const steps = STAGES.slice(at ? STAGES.indexOf(at) + 1 : 0).filter((s) => hit.has(s) && (s !== "line" || c.line));
  return !at && steps[0] !== "problem" && steps[0] !== "name" ? [] : steps;
}

/** The step a drawing on the board shows, from its words (after a reload); null when it is none of them. */
export function stageOf(c: OpeningCues, text: string): OpeningStage | null {
  const t = normText(text);
  if (c.next && t === normText(nextText(c.next.title))) return "next";
  if (c.line && t === normText(c.line)) return "line";
  if (t === normText(c.product)) return "name";
  if (c.problem && t === normText(c.problem)) return "problem";
  return null;
}

const nextText = (title: string) => `Up next: ${title}`;

/** The closing's two steps (Bookend): the call to action, then the product name it turns back into. */
export type ClosingStage = "cta" | "end";

/** What one step looks like (of the opening, or of the closing, which reuses its look and morph). */
export interface OpeningLook { stage: OpeningStage | ClosingStage; text: string; fontPx: number; ink: string; underline: boolean; logo?: string }

/** The look of a step (null for a step this pack has no words for). */
export function lookOf(c: OpeningCues, stage: OpeningStage): OpeningLook | null {
  const text = stage === "problem" ? c.problem : stage === "name" ? c.product : stage === "line" ? c.line : c.next && nextText(c.next.title);
  if (!text) return null;
  const brand = stage !== "problem";
  return { stage, text, fontPx: OPENING.fontPx[stage], ink: brand ? c.brand : OPENING.problemInk, underline: brand, ...(stage === "name" && c.logo ? { logo: c.logo } : {}) };
}

/**
 * The closing's look: the call to action in the brand, no underline yet; then the product name it morphs back into,
 * with the underline and the logo, as the opening's name was (the bookend).
 */
export function closingLook(c: { product: string; brand: string; logo?: string; cta: string }, stage: ClosingStage): OpeningLook {
  if (stage === "cta") return { stage, text: c.cta, fontPx: OPENING.fontPx.cta, ink: c.brand, underline: false };
  return { stage, text: c.product, fontPx: OPENING.fontPx.end, ink: c.brand, underline: true, ...(c.logo ? { logo: c.logo } : {}) };
}

/** The strokes of a step (text, then the underline), its box, and where the logo goes. Deterministic. */
export function layOut(o: OpeningLook, seed: string, variant = 0): { strokes: HandStroke[]; w: number; h: number; logo?: { x: number; y: number; size: number } } {
  const l = handStrokes(o.text, { fontPx: o.fontPx, maxWidth: OPENING.maxWidth, seed, variant });
  const textW = l.width + o.fontPx, textH = l.height + o.fontPx * 0.3;
  const strokes = [...l.strokes];
  let h = textH;
  if (o.underline) {
    // A quick confident line under the words, a little past them, with a slight sag.
    const y = textH + o.fontPx * 0.05, x0 = HAND.padLeft * o.fontPx, x1 = x0 + l.width * 1.04, sag = o.fontPx * 0.06;
    const pts = Array.from({ length: 7 }, (_, i) => { const t = i / 6; return [x0 + (x1 - x0) * t, y + Math.sin(t * Math.PI) * sag]; }).flat();
    strokes.push({ pts, len: x1 - x0 });
    h += o.fontPx * 0.35;
  }
  if (!o.logo) return { strokes, w: textW, h };
  const size = o.fontPx;
  return { strokes, w: textW + size * 1.3, h: Math.max(h, size), logo: { x: textW + size * 0.15, y: (textH - size) / 2, size } };
}

const pen = (o: OpeningLook) => strokeWidthFor(o.fontPx);
const logoMarkup = (o: OpeningLook, at: { x: number; y: number; size: number }) =>
  // As an image: an SVG drawn this way runs no scripts and loads nothing, whatever the pack file holds.
  `<image data-logo="" x="${at.x.toFixed(1)}" y="${at.y.toFixed(1)}" width="${at.size}" height="${at.size}" href="${esc(`data:image/svg+xml,${encodeURIComponent(o.logo!)}`)}"/>`;

/** A step as it rests on the board: its strokes in its ink with the line boil, and the logo. */
export function openingSvg(o: OpeningLook, seed: string): { svg: string; w: number; h: number } {
  const base = layOut(o, seed);
  const ink = penGroup(pen(o), variantsMarkup((v) => strokePaths(layOut(o, seed, v).strokes, o.ink)));
  return { svg: ink + (base.logo ? logoMarkup(o, base.logo) : ""), w: base.w, h: base.h };
}

/** The opening shape's props for a step (the logo empty when there is none: tldraw props are never undefined). */
export const openingProps = (look: OpeningLook, seed: string, w: number, h: number) =>
  ({ stage: look.stage, text: look.text, fontPx: look.fontPx, ink: look.ink, underline: look.underline, logo: look.logo ?? "", w, h, seed });

/** The step an opening shape shows, back from its stored props. */
export function openingLookOf(p: { stage: string; text: string; fontPx: number; ink: string; underline: boolean; logo: string }): OpeningLook {
  return { stage: p.stage as OpeningLook["stage"], text: p.text, fontPx: p.fontPx, ink: p.ink, underline: p.underline, ...(p.logo ? { logo: p.logo } : {}) };
}

/** Class of a stop-motion frame, and of the finished step shown after the frames (see morphCss). */
export const MORPH_CLASS = { frame: "chalk-mf", end: "chalk-mend" } as const;

const frameMarkup = (strokes: HandStroke[], ink: string, width: number, k: number) =>
  `<g class="${MORPH_CLASS.frame}" style="animation-delay:${k * MOTION.frameMs}ms">${penGroup(width, strokePaths(strokes, ink))}</g>`;

/**
 * From one step to the next, as stop-motion frames followed by the finished step, all in one markup the page plays
 * with CSS (no script per frame). From the problem: a scratch crosses it first. Too different to move: a quick
 * scribble-out, then the new words grow from where each stroke starts. The ink and pen width change along the way.
 * `dx`: how far right the step before sits in this step's box (the board keeps a step's centre where it was).
 */
export function morphSvg(from: OpeningLook, to: OpeningLook, seed: string, dx = 0): { svg: string; w: number; h: number; ms: number } {
  const a = layOut(from, seed).strokes.map((s) => ({ ...s, pts: s.pts.map((v, i) => (i % 2 === 0 ? v + dx : v)) }));
  const end = openingSvg(to, seed), b = layOut(to, seed).strokes;
  const frames: string[] = [];
  const at = (k: number, t: number, strokes: HandStroke[]) =>
    frames.push(frameMarkup(strokes, mixHex(from.ink, to.ink, t), pen(from) + (pen(to) - pen(from)) * t, k));
  let start = a;
  if (from.stage === "problem") {
    // One scratch through the problem, drawn in two frames; then it is part of what moves.
    const ys = a.flatMap((s) => s.pts.filter((_, i) => i % 2 === 1)), xs = a.flatMap((s) => s.pts.filter((_, i) => i % 2 === 0));
    const y = (Math.min(...ys) + Math.max(...ys)) / 2, x0 = Math.min(...xs) - from.fontPx * 0.1, x1 = Math.max(...xs) + from.fontPx * 0.1;
    const scratch = (t: number): HandStroke => ({ pts: [x0, y + from.fontPx * 0.04, x0 + (x1 - x0) * t, y - from.fontPx * 0.04], len: (x1 - x0) * t });
    for (let k = 0; k < OPENING.scratchFrames; k++) at(k, 0, [...a, scratch((k + 1) / OPENING.scratchFrames)]);
    start = [...a, scratch(1)];
  }
  const lead = frames.length;
  if (tooDifferent(start, b)) {
    scribbleFrames(start)!.forEach((s, k) => at(lead + k, 0, [...start, ...s]));
    const seedOf = (s: HandStroke): HandStroke => ({ pts: Array.from({ length: s.pts.length / 2 }, () => [s.pts[0]!, s.pts[1]!]).flat(), len: 0 });
    morphFrames(b.map(seedOf), b).forEach((f, k) => at(lead + MORPH.scribbleFrames + k, 1, f));
  } else morphFrames(start, b).forEach((f, k) => at(lead + k, morphEase((k + 1) / MORPH.frames), f));
  const ms = frames.length * MOTION.frameMs;
  return { svg: frames.join("") + `<g class="${MORPH_CLASS.end}" style="animation-delay:${ms}ms">${end.svg}</g>`, w: end.w, h: end.h, ms };
}

/**
 * The page-wide stylesheet for morphs: each frame shows for exactly one frame at its delay, the finished step from
 * the end on. Reduced motion: no frames, the finished step cross-fades in.
 */
export function morphCss(): string {
  const { frame, end } = MORPH_CLASS;
  return `.${frame}{opacity:0;animation:chalk-mf-on ${MOTION.frameMs}ms step-end}` +
    // Shown from its delay on and kept: both keyframes are fully shown, so no timing function can leave it hidden.
    `.${end}{opacity:0;animation:chalk-mf-on 1ms linear forwards}` +
    "@keyframes chalk-mf-on{from{opacity:1}to{opacity:1}}" +
    `@media (prefers-reduced-motion: reduce){.${frame}{display:none}.${end}{animation:chalk-mf-fade ${MORPH.fadeMs}ms linear forwards;animation-delay:0ms!important}}` +
    "@keyframes chalk-mf-fade{from{opacity:0}to{opacity:1}}";
}
