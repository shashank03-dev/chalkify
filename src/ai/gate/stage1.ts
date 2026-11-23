// Stage 1: topic match of the rolling transcript against topic-map nodes (spec A1, ~ms in memory).
import type { GateCandidate, TopicMap, TopicNode } from "@contracts/types";
import { cosine, embed, EMBED_DIM, tokens } from "./embed";

export const TOPIC_MATCH_MIN = 0.22; // below this nothing in the map matches (edge case 11: off-script)

export function nodeText(n: TopicNode): string {
  // Keyterms are repeated so jargon outweighs filler in the title.
  return [n.title, ...n.keyterms, ...n.keyterms, n.diagram_type].join(" ");
}

export class TopicIndex {
  private vectors = new Map<string, number[]>();
  private keyterms = new Map<string, string[]>();

  constructor(public readonly map: TopicMap) {
    for (const n of map.nodes) {
      const v = n.embedding && n.embedding.length === EMBED_DIM ? n.embedding : embed(nodeText(n));
      this.vectors.set(n.id, v);
      this.keyterms.set(n.id, n.keyterms.flatMap((k) => tokens(k)));
    }
  }

  node(id: string | null): TopicNode | null {
    return id ? (this.map.nodes.find((n) => n.id === id) ?? null) : null;
  }

  /**
   * Latest phrase first, rolling window as context: per node, max(latest, 0.8 x window).
   * Matching only the 20 s window would let older sentences drown out what was just said.
   */
  matchRecent(latest: string, window: string, k = 3): GateCandidate[] {
    const best = new Map<string, number>();
    for (const c of this.match(latest, this.map.nodes.length)) best.set(c.node_id, c.score);
    for (const c of this.match(window, this.map.nodes.length)) best.set(c.node_id, Math.max(best.get(c.node_id) ?? 0, Math.round(c.score * 800) / 1000));
    return [...best.entries()].map(([node_id, score]) => ({ node_id, score })).sort((a, b) => b.score - a.score).slice(0, k);
  }

  /** Top-k candidates. Score = cosine blended with exact keyterm hits so one jargon word counts. */
  match(text: string, k = 3): GateCandidate[] {
    const v = embed(text);
    const toks = new Set(tokens(text));
    const scored = this.map.nodes.map((n) => {
      const kt = this.keyterms.get(n.id) ?? [];
      const hits = kt.length ? kt.filter((t) => toks.has(t)).length / kt.length : 0;
      const score = Math.min(1, 0.6 * cosine(v, this.vectors.get(n.id)!) + 0.6 * hits);
      return { node_id: n.id, score: Math.round(score * 1000) / 1000 };
    });
    return scored.filter((c) => c.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
  }
}
