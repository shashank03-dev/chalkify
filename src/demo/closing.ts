// The closing, "Bookend" (demo-visuals skill): zoom out to everything, a row of small recap pictures (one per topic,
// the biggest picture drawn in it), the call to action writes on, and its strokes morph back into the product name
// with the underline and logo, as the talk opened. Pure: when a line closes the talk, which topic a line is in,
// which picture stands for each topic, and the recap drawing.
import { esc } from "@/library/design";
import { text, group } from "@/library/svg";
import { saysAll, saysExactly } from "./opening";

/** What the closing needs from a Demo Pack. `topics`: in talk order, with what part of the talk each is. */
export interface ClosingCues {
  product: string;
  brand: string;
  logo?: string;
  /** The call to action (talk.cta, at most 5 words). Without one there is no closing. */
  cta: string;
  /** Cues of the closing topics: saying one (or the call to action) starts the closing. */
  cues: string[];
  topics: { title: string; cues: string[]; part: "opening" | "talk" | "closing" }[];
}

/**
 * Timing: the whole board shows for showMs before the recap draws; the call to action is read for holdMs after it has
 * written on, then it turns into the name. Recap: picture size, gap, caption size, most pictures.
 */
export const CLOSING = { showMs: 1500, holdMs: 1200, thumbW: 360, thumbH: 240, gap: 48, captionPx: 28, max: 6 } as const;

/** The line starts the closing: it says the call to action, or a cue of a closing topic. */
export const closingSaid = (c: ClosingCues, line: string) => saysAll(line, c.cta) || c.cues.some((q) => saysExactly(line, q));

/** The talk topic (its index in `topics`) this line moves to, or null: the last talk topic whose cue it says. */
export function topicSaid(c: ClosingCues, line: string): number | null {
  let at: number | null = null;
  c.topics.forEach((t, i) => { if (t.part === "talk" && t.cues.some((q) => saysExactly(line, q))) at = i; });
  return at;
}

/** Which drawings make the best recap picture: a picture of the thing over words. */
const RANK: Record<string, number> = { diagram: 0, doodle: 1, component: 2, team: 3, formula: 4, shape: 5 };

/**
 * The recap: for each talk topic in order, the drawing that best stands for it (diagrams first, then pictures; never
 * words), the newest of its kind. At most CLOSING.max. Drawings with no topic count only when no drawing has one.
 */
export function pickRecap(c: ClosingCues, drawn: { id: string; kind: string; topic: number | null }[]): { id: string; title: string }[] {
  const ok = drawn.filter((d) => d.kind in RANK);
  const best = (xs: typeof ok) => [...xs].reverse().sort((a, b) => RANK[a.kind]! - RANK[b.kind]!)[0];
  if (!ok.some((d) => d.topic !== null)) {
    return ok.slice(-CLOSING.max).map((d) => ({ id: d.id, title: "" }));
  }
  return c.topics.flatMap((t, i) => {
    const d = best(ok.filter((x) => x.topic === i));
    return d ? [{ id: d.id, title: t.title }] : [];
  }).slice(0, CLOSING.max);
}

/** Part ids: a recap picture, and its caption (drawn first; the picture fades in once it is ready). */
export const recapPart = (i: number) => `recap:${i}`;
export const recapPicPart = (i: number) => `recap:${i}:pic`;

/**
 * The recap row: each topic's caption under where its picture goes and, once the board has exported the drawing
 * (`pics[i]`, an SVG with its size), the picture itself, fitted into its place. Its size and the pictures' boxes.
 */
export function recapSvg(titles: string[], pics: ({ svg: string } | null)[]): { svg: string; w: number; h: number; parts: { id: string; label: string; bbox: { x: number; y: number; w: number; h: number } }[] } {
  const pad = 16, { thumbW, thumbH, gap, captionPx } = CLOSING;
  const w = pad * 2 + titles.length * thumbW + Math.max(0, titles.length - 1) * gap, h = pad * 2 + thumbH + captionPx * 2;
  const parts = titles.map((t, i) => ({ id: recapPart(i), label: t, bbox: { x: pad + i * (thumbW + gap), y: pad, w: thumbW, h: thumbH } }));
  const body = parts.map((p, i) => {
    const pic = pics[i];
    const image = pic ? group(recapPicPart(i), `<image data-fade="" x="${p.bbox.x}" y="${p.bbox.y}" width="${thumbW}" height="${thumbH}" preserveAspectRatio="xMidYMid meet" href="${esc(`data:image/svg+xml,${encodeURIComponent(pic.svg)}`)}"/>`) : "";
    return group(p.id, (p.label ? text(p.bbox.x + thumbW / 2, pad + thumbH + captionPx * 1.4, p.label, captionPx) : "") + image);
  }).join("");
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="${esc(["Recap", ...titles].join(", "))}">${body}</svg>`, w, h, parts };
}
