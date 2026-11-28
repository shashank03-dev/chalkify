// The skills' LIVE RULES blocks, in the order the prompt gives them (spec section 9).
import { COMPOSITION_RULES } from "./composition";
import { CORRECTION_RULES } from "./corrections";
import { ROADMAP_RULES } from "./roadmap";

export const RULE_BLOCKS = [COMPOSITION_RULES, CORRECTION_RULES, ROADMAP_RULES] as const;

const START = "<!-- LIVE RULES START -->", END = "<!-- LIVE RULES END -->";

/** The LIVE RULES block of a skill file, trimmed. Throws when the markers are missing or out of order. */
export function liveRules(markdown: string): string {
  const a = markdown.indexOf(START), b = markdown.indexOf(END);
  if (a < 0 || b < a) throw new Error("LIVE RULES markers missing or out of order");
  return markdown.slice(a + START.length, b).trim();
}
