// Text heuristics shared by the gate stages (spec 4.14 A1, edge cases 1, 6, 11).

const EXPLANATORY = [
  "draw", "show", "look at", "consider", "imagine", "let's", "let us", "here we", "this is", "these are",
  "is called", "is defined", "equals", "is equal", "acts", "acting", "forms", "reacts", "flows", "moves",
  "connect", "points", "goes", "gives", "means", "represent", "suppose", "take a", "we have", "we get",
  "diagram", "picture", "sketch", "plot", "graph", "label", "mark", "add", "attach", "split", "bond",
];

const ADMIN_OR_ANECDOTE = [
  "attendance", "homework", "submit", "exam on", "test on", "bathroom", "quiet please", "settle down",
  "my weekend", "funny story", "joke", "when i was", "remember to", "parents", "holiday", "lunch", "bell",
];

const CORRECTION = [
  "no wait", "i mean", "i meant", "actually no", "sorry, not", "sorry not", "let me correct", "correction",
  "scratch that", "forget that", "not that", "rather", "wrong one", "undo that", "remove that", "take that back",
];

const UNDO_CORRECTION = ["scratch that", "forget that", "undo that", "remove that", "take that back", "wrong one"];

export function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s',.-]/g, " ").replace(/\s+/g, " ").trim();
}

function containsAny(text: string, list: string[]): boolean {
  const t = ` ${normalise(text)} `;
  return list.some((p) => t.includes(` ${p}`) || t.includes(`${p} `));
}

export const hasExplanatoryVerb = (t: string) => containsAny(t, EXPLANATORY);
export const isAdminOrAnecdote = (t: string) => containsAny(t, ADMIN_OR_ANECDOTE);

export type Correction = "none" | "update" | "undo";
export function detectCorrection(text: string): Correction {
  if (containsAny(text, UNDO_CORRECTION)) return "undo";
  if (containsAny(text, CORRECTION)) return "update";
  return "none";
}

/** Text spoken after the correction phrase, e.g. "no wait, I mean the normal force" -> "the normal force". */
export function correctionTail(text: string): string {
  const t = normalise(text);
  let cut = -1;
  for (const p of CORRECTION) {
    const i = t.lastIndexOf(p);
    if (i >= 0 && i + p.length > cut) cut = i + p.length;
  }
  return cut >= 0 ? t.slice(cut).replace(/^[\s,.-]+/, "") : t;
}

export function wordCount(text: string): number {
  const t = normalise(text);
  return t ? t.split(" ").length : 0;
}
