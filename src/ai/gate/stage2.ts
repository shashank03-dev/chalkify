// Stage 2: LLM gate with cached system prompt, strict JSON, default "none" (spec A1, A2).
import { z } from "zod";
import type { GateResult, TopicMap } from "@contracts/types";
import { GATE } from "@/config/gate";
import type { GatePromptInput, LlmProvider, LlmUsage } from "../llm/provider";

const GateSchema = z.object({
  action: z.enum(["none", "draw", "update", "annotate", "undo"]),
  target_node: z.string().nullable().default(null),
  target_shape_id: z.string().nullable().default(null),
  confidence: z.number().min(0).max(1),
  new_content: z
    .object({
      terms: z.array(z.string()).default([]),
      claims: z.array(z.string()).default([]),
      angle: z.string().nullable().default(null),
    })
    .nullable()
    .default(null),
});

export const NONE_RESULT: GateResult = {
  action: "none", target_node: null, target_shape_id: null, confidence: 0, new_content: null,
};

/** Built once per lecture from the briefing; providers cache it (Gemini cachedContent, Groq prompt cache). */
export function buildGateSystemPrompt(map: TopicMap): string {
  const nodes = map.nodes
    .map(
      (n) =>
        `- ${n.id} | ${n.title} | keyterms: ${n.keyterms.join(", ")} | diagram: ${n.diagram_type}` +
        (n.candidate ? ` | component: ${n.candidate.component}` : ""),
    )
    .join("\n");
  return [
    "You are the intent gate for a live STEM classroom whiteboard.",
    'Decide only: which topic node, and what action. Default to action "none".',
    'Return strict JSON only: {"action":"none|draw|update|annotate|undo","target_node":string|null,"target_shape_id":string|null,"confidence":0..1,"new_content":{"terms":[],"claims":[],"angle":null}|null}',
    "Draw only when the teacher is explaining a node in the map with explanatory verbs.",
    'Jokes, anecdotes and admin talk are "none". Corrections ("no wait", "I mean") are update or undo on the most recent AI element, never draw.',
    'Deictic words ("this", "here") refer to the cursor and the last AI elements given.',
    'A node already on the board is "update" with only the new terms and claims.',
    `Subject: ${map.subject}. Grade: ${map.grade}.`,
    "Topic map:",
    nodes,
  ].join("\n");
}

export function parseGate(text: string): GateResult | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = GateSchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export type Stage2Outcome =
  | { ok: true; result: GateResult; usage: LlmUsage; latencyMs: number }
  | { ok: false; reason: "timeout" | "error" | "invalid"; latencyMs: number };

export async function stage2(
  llm: LlmProvider,
  systemPrompt: string,
  cacheKey: string,
  input: GatePromptInput,
  now: () => number,
  timeoutMs: number = GATE.gateTimeoutMs,
): Promise<Stage2Outcome> {
  const started = now();
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      ctrl.abort();
      resolve("timeout");
    }, timeoutMs);
  });
  try {
    const res = await Promise.race([llm.gate({ systemPrompt, cacheKey, input, signal: ctrl.signal }), timeout]);
    const latencyMs = now() - started;
    if (res === "timeout") return { ok: false, reason: "timeout", latencyMs };
    const result = parseGate(res.text);
    if (!result) return { ok: false, reason: "invalid", latencyMs };
    return { ok: true, result, usage: res.usage, latencyMs };
  } catch {
    return { ok: false, reason: "error", latencyMs: now() - started };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
