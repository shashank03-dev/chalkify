// Stage 1 embedding: hashed bag-of-words + bigrams, L2-normalised. Deterministic, ~0.1 ms, no network.
// TODO(Chalkify): swap for Gemini text-embedding when pgvector node embeddings are generated server-side [src/ai/gate/embed.ts]
import { normalise } from "./text";

export const EMBED_DIM = 384;

const STOP = new Set(
  "a an the of to and or in on at is are was be it this that these those we you i so now then with for as by from into just okay ok right well".split(" "),
);

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Light stemmer so "forces"/"force" and "reacting"/"react" collide. */
function stem(w: string): string {
  return w.replace(/(ings?|ed|es|s)$/u, "").replace(/'s$/, "") || w;
}

export function tokens(text: string): string[] {
  return normalise(text)
    .split(/[\s,.]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
}

export function embed(text: string): number[] {
  const v = new Array<number>(EMBED_DIM).fill(0);
  const toks = tokens(text);
  toks.forEach((t, i) => {
    v[hash(t) % EMBED_DIM]! += 1;
    const next = toks[i + 1];
    if (next) v[hash(`${t}_${next}`) % EMBED_DIM]! += 0.5;
  });
  const n = Math.hypot(...v);
  return n === 0 ? v : v.map((x) => x / n);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
