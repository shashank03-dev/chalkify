// Part-labelled doodle library: illustrations drawn stroke by stroke, with named parts the board can point at.
import { BIOLOGY } from "./biology";
import { CHEMISTRY } from "./chemistry";
import { EARTH } from "./earth";
import { EVERYDAY } from "./everyday";
import { PHYSICS } from "./physics";
import { renderDoodleData, type Doodle, type RenderedDoodle, type RenderOpts } from "./engine";

export type { RenderedDoodle, RenderOpts } from "./engine";

export const DOODLES: Doodle[] = [...BIOLOGY, ...PHYSICS, ...CHEMISTRY, ...EARTH, ...EVERYDAY];
const BY_ID = new Map(DOODLES.map((d) => [d.id, d]));

export interface DoodleInfo { id: string; title: string; tags: string[]; parts: { id: string; label: string }[] }

/** Compact list for the LLM prompt. */
export function doodleCatalog(): DoodleInfo[] {
  return DOODLES.map((d) => ({ id: d.id, title: d.title, tags: d.tags, parts: d.parts.map((p) => ({ id: p.id, label: p.label })) }));
}

/** One boil variant of a doodle as inner SVG markup (DOM order = drawing order), or null for an unknown id. */
export function renderDoodle(id: string, opts: RenderOpts): RenderedDoodle | null {
  const d = BY_ID.get(id);
  return d ? renderDoodleData(d, opts) : null;
}

const STOP = new Set(["a", "an", "the", "of", "and", "with", "draw", "show", "me", "some", "diagram", "picture", "doodle", "sketch"]);
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));

/**
 * Loose match for model output that is slightly off: an exact id wins, else the doodle whose id/title (2 points a
 * word) and tags (1 point) share the most words with the query; ties go to the more specific doodle. Null if no word matches.
 */
export function findDoodle(query: string): DoodleInfo | null {
  const q = words(query), id = query.trim().toLowerCase();
  let best: Doodle | undefined, bestScore = 0;
  for (const d of DOODLES) {
    if (d.id === id) { best = d; break; }
    const name = new Set(words(`${d.id} ${d.title}`)), tags = new Set(words(d.tags.join(" ")));
    const score = q.reduce((s, w) => s + (name.has(w) ? 2 : tags.has(w) ? 1 : 0), 0) - (name.size + tags.size) / 1000;
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best ? doodleCatalog()[DOODLES.indexOf(best)] : null;
}
