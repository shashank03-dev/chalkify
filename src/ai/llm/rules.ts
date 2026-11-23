// Rules-based LLM provider: no network, no keys. Used by /demo and as the "LLM down" fallback,
// where only cached and topic-matched components are offered (degradation matrix).
import type { FreeformDiagram, GateResult, TopicMap } from "@contracts/types";
import { tokens } from "../gate/embed";
import { TOPIC_MATCH_MIN } from "../gate/stage1";
import { correctionTail } from "../gate/text";
import { estimateTokens, gateUserPrompt, type GateRequest, type LlmProvider, type PlanRequest } from "./provider";

export class RulesLlmProvider implements LlmProvider {
  readonly name = "rules";
  constructor(private readonly map: TopicMap) {}

  async gate(req: GateRequest) {
    const result = this.decide(req);
    const text = JSON.stringify(result);
    return {
      text,
      usage: { inputTokens: estimateTokens(gateUserPrompt(req.input)), outputTokens: estimateTokens(text), cachedInputTokens: estimateTokens(req.systemPrompt) },
    };
  }

  private mentionedKeyterms(nodeId: string, text: string): string[] {
    const node = this.map.nodes.find((n) => n.id === nodeId);
    if (!node) return [];
    const toks = new Set(tokens(text));
    return node.keyterms.filter((k) => tokens(k).every((t) => toks.has(t)));
  }

  decide(req: GateRequest): GateResult {
    const i = req.input;
    const text = i.context.transcript20s;
    const none: GateResult = { action: "none", target_node: null, target_shape_id: null, confidence: 0.05, new_content: null, candidates: i.candidates };
    const last = i.context.lastAiElements.at(-1);

    if (i.correction !== "none" && last) {
      if (i.correction === "undo") return { ...none, action: "undo", target_shape_id: last.shape_id, target_node: last.node_id, confidence: 0.9 };
      const tail = correctionTail(text);
      const tailTerms = last.node_id ? this.mentionedKeyterms(last.node_id, tail) : [];
      return {
        ...none, action: "update", target_shape_id: last.shape_id, target_node: last.node_id, confidence: 0.88,
        new_content: { terms: tailTerms, claims: tail ? [tail] : [], angle: null },
      };
    }
    if (i.adminTalk && !i.forced) return none;

    const top = i.candidates[0];
    if (!top || top.score < TOPIC_MATCH_MIN) return none;
    const terms = this.mentionedKeyterms(top.node_id, text);
    const onBoard = i.onBoard.find((b) => b.node_id === top.node_id);
    const base = Math.min(0.99, 0.45 + top.score * 0.6 + (i.explanatory ? 0.1 : 0));

    if (onBoard) {
      return { ...none, action: "update", target_node: top.node_id, target_shape_id: onBoard.shape_id, confidence: base, new_content: { terms, claims: [], angle: null } };
    }
    if (!i.explanatory && !i.forced) return { ...none, target_node: top.node_id, confidence: Math.min(base, 0.4) };
    return { ...none, action: "draw", target_node: top.node_id, confidence: base, new_content: { terms, claims: [], angle: null } };
  }

  async planFreeform(req: PlanRequest) {
    // Boxes for the distinct content words, chained in order of mention.
    const words = [...new Set(tokens(req.transcript))].slice(0, 5);
    const diagram: FreeformDiagram = {
      nodes: words.map((w, i) => ({ id: `n${i}`, label: w })),
      edges: words.slice(1).map((_, i) => ({ from: `n${i}`, to: `n${i + 1}` })),
    };
    return { diagram, usage: { inputTokens: estimateTokens(req.transcript), outputTokens: 40, cachedInputTokens: 0 } };
  }
}
