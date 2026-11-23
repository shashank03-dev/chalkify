// Per-teacher style profile (spec 4.9, A10). Built from the briefing, consented transcripts and
// accepted edits; injected into planner and teach-me prompts. No fine-tuning.
import { z } from "zod";
import type { StyleProfile } from "@contracts/types";

export const StyleProfileSchema = z.object({
  register: z.string(),
  avg_sentence_words: z.number().nonnegative(),
  signature_phrases: z.array(z.string()),
  preferred_notation: z.record(z.string(), z.string()),
  analogies: z.array(z.string()),
  avoid: z.array(z.string()),
  answer_shape: z.string(),
}) satisfies z.ZodType<StyleProfile>;

export const DEFAULT_STYLE: StyleProfile = {
  register: "calm, encouraging, precise",
  avg_sentence_words: 12,
  signature_phrases: [],
  preferred_notation: {},
  analogies: [],
  avoid: ["jargon before definition"],
  answer_shape: "one-line idea → small sketch → formula",
};

const sentences = (t: string) => t.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.split(/\s+/).length >= 2);

/**
 * Weekly rebuild from consented transcripts. Signature phrases = 3–4 word phrases used at least
 * 3 times across at least 2 lectures. Fields the teacher set by hand (analogies, avoid, notation) are kept.
 */
export function deriveStyleProfile(lectures: string[], prev: StyleProfile = DEFAULT_STYLE): StyleProfile {
  const all = lectures.flatMap(sentences);
  const words = all.map((s) => s.split(/\s+/).length);
  const avg = words.length ? Math.round(words.reduce((a, b) => a + b, 0) / words.length) : prev.avg_sentence_words;
  const count = new Map<string, { n: number; lectures: Set<number> }>();
  lectures.forEach((lec, li) => {
    const toks = lec.toLowerCase().replace(/[^a-z'\s]/g, " ").split(/\s+/).filter(Boolean);
    for (const k of [3, 4]) for (let i = 0; i + k <= toks.length; i++) {
      const p = toks.slice(i, i + k).join(" ");
      const c = count.get(p) ?? { n: 0, lectures: new Set<number>() };
      c.n++;
      c.lectures.add(li);
      count.set(p, c);
    }
  });
  const found = [...count.entries()].filter(([, c]) => c.n >= 3 && c.lectures.size >= 2).sort((a, b) => b[1].n - a[1].n || b[0].length - a[0].length).map(([p]) => p);
  // Drop 3-word phrases contained in a kept 4-word phrase.
  const phrases = found.filter((p) => !found.some((q) => q !== p && q.includes(p))).slice(0, 5);
  const questions = all.filter((s) => s.endsWith("?")).length;
  const register = all.length && questions / all.length > 0.15 ? "informal, asks rhetorical questions" : prev.register;
  return { ...prev, avg_sentence_words: avg, signature_phrases: [...new Set([...prev.signature_phrases, ...phrases])].slice(0, 8), register };
}

export type AcceptedEdit =
  | { kind: "notation"; concept: string; symbol: string }
  | { kind: "analogy"; text: string }
  | { kind: "avoid"; text: string };

export function applyAcceptedEdit(p: StyleProfile, e: AcceptedEdit): StyleProfile {
  if (e.kind === "notation") return { ...p, preferred_notation: { ...p.preferred_notation, [e.concept]: e.symbol } };
  if (e.kind === "analogy") return { ...p, analogies: [...new Set([...p.analogies, e.text])] };
  return { ...p, avoid: [...new Set([...p.avoid, e.text])] };
}

/** System-prompt block for the planner and teach-me, with up to 3 of the teacher's own past explanations. */
export function buildStylePrompt(p: StyleProfile, examples: string[] = []): string {
  const s = StyleProfileSchema.parse(p);
  const lines = [
    "Match this teacher's style.",
    `Register: ${s.register}. Sentences around ${s.avg_sentence_words} words.`,
    s.signature_phrases.length ? `Phrases they use: ${s.signature_phrases.map((x) => `"${x}"`).join(", ")}.` : "",
    Object.keys(s.preferred_notation).length ? `Notation: ${Object.entries(s.preferred_notation).map(([k, v]) => `${k} = ${v}`).join("; ")}.` : "",
    s.analogies.length ? `Preferred analogies: ${s.analogies.join("; ")}.` : "",
    s.avoid.length ? `Avoid: ${s.avoid.join("; ")}.` : "",
    `Answer shape: ${s.answer_shape}.`,
    ...examples.slice(0, 3).map((e, i) => `Example ${i + 1} of how they explain: ${e}`),
  ];
  return lines.filter(Boolean).join("\n");
}
