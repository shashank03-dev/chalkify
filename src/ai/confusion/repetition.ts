// F2 rule: repetition with something new is emphasis, not confusion (spec 4.15 F2).
import type { NewContent } from "@contracts/types";

export type RepeatKind = "addition" | "identical";

/** What the existing diagram already shows: labels, step say-terms, attached cards, earlier claims. */
export interface ShownContent {
  terms: string[];
  claims: string[];
  angles: string[];
}

/** Naive plural stemming: "masses" -> "mass", "forces" -> "force", "glass" stays. */
const stem = (w: string) => (/(ss|x|ch|sh)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const normTerm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean).map(stem).join(" ");
// Fillers and copulas: "force is m a" and "force equals m a" are the same claim.
const FILLER = ["the", "and", "that", "this", "its", "you", "see", "look", "again", "just", "here", "very", "really", "basically", "okay", "simple", "equals", "equal", "means", "gives", "give", "are", "was", "were"];
const claimKey = (s: string) =>
  normTerm(s).split(" ").filter((w) => w.length > 2 && !FILLER.includes(w)).sort().join(" ");

/**
 * Any new term, claim or angle -> "addition" (update in place, zero confusion).
 * Only a paraphrase with nothing new -> "identical" (counts toward signal b).
 * Unsure (no extraction from the gate) -> "addition".
 */
export function classifyRepetition(next: NewContent | null | undefined, shown: ShownContent): RepeatKind {
  if (!next) return "addition";
  const terms = new Set(shown.terms.map(normTerm));
  const claims = new Set(shown.claims.map(claimKey));
  const angles = new Set(shown.angles.map(normTerm));
  if (next.terms.some((t) => normTerm(t) && !terms.has(normTerm(t)))) return "addition";
  if (next.claims.some((c) => claimKey(c) && !claims.has(claimKey(c)))) return "addition";
  if (next.angle && normTerm(next.angle) && !angles.has(normTerm(next.angle))) return "addition";
  if (!next.terms.length && !next.claims.length && !next.angle) return "addition"; // nothing extracted: unsure
  return "identical";
}

/** Merge what was just said into what the diagram shows (after an in-place update). */
export function mergeShown(shown: ShownContent, add: NewContent): ShownContent {
  return {
    terms: [...new Set([...shown.terms, ...add.terms])],
    claims: [...new Set([...shown.claims, ...add.claims])],
    angles: add.angle ? [...new Set([...shown.angles, add.angle])] : shown.angles,
  };
}
