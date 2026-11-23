// LLM provider seam: the gate and planner talk only to this interface.
import type { FreeformDiagram, GateCandidate, GateContext, TopicNode } from "@contracts/types";
import type { Correction } from "../gate/text";

export interface GatePromptInput {
  context: GateContext;
  candidates: GateCandidate[];
  correction: Correction;
  explanatory: boolean;
  adminTalk: boolean;
  forced: boolean; // D key: teacher asked for a drawing
  /** Nodes already on the board under AI control, so the model returns "update" not "draw". */
  onBoard: { node_id: string; shape_id: string }[];
}

export interface GateRequest {
  /** Cached system prompt (topic map + rules). Identical across calls in a lecture. */
  systemPrompt: string;
  cacheKey: string;
  input: GatePromptInput;
  signal: AbortSignal;
}

export interface PlanRequest {
  node: TopicNode | null;
  transcript: string;
  signal: AbortSignal;
}

export interface LlmUsage { inputTokens: number; outputTokens: number; cachedInputTokens: number }

export interface LlmProvider {
  readonly name: string;
  /** Returns the raw model text; stage 2 parses and validates it. */
  gate(req: GateRequest): Promise<{ text: string; usage: LlmUsage }>;
  /** Library miss: boxes, arrows and labels. Always shown as a ghost. */
  planFreeform(req: PlanRequest): Promise<{ diagram: FreeformDiagram; usage: LlmUsage }>;
}

export const ZERO_USAGE: LlmUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };

/** Rough token estimate (~4 chars per token) for providers that don't report usage. */
export const estimateTokens = (s: string) => Math.ceil(s.length / 4);

export function gateUserPrompt(i: GatePromptInput): string {
  return JSON.stringify({
    transcript_20s: i.context.transcript20s,
    is_final: i.context.isFinal,
    last_ai_elements: i.context.lastAiElements,
    cursor: i.context.cursor,
    topic_candidates: i.candidates,
    on_board: i.onBoard,
    correction: i.correction,
    forced: i.forced,
  });
}
