// One board-AI answer over Gemini function calling (server only; the key never leaves the server).
// Turn 1: the model must call tools (mode ANY): analyze first, then the actions. Measured 2026-11-25 on
// gemini-3.5-flash-lite: about half the answers stop after analyze even when the plan is right. Then turn 2 sends
// its own calls back with the analyze result and allows only the action tools, so the plan is carried out.
import { agentPrompt, agentTools, agentUserPrompt } from "@/board/tools";
import type { ToolCall } from "@/board/plan";
import type { DecideContext } from "@/board/types";

export const AGENT_GENERATION = { temperature: 0, maxOutputTokens: 800, thinkingConfig: { thinkingLevel: "minimal" } } as const;
const BASE = "https://generativelanguage.googleapis.com/v1beta";

/** Why an attempt failed, in the pool's terms. */
export type AgentFailure = "quota_minute" | "quota_day" | "busy" | "dead";
export type AgentAnswer = { ok: true; calls: ToolCall[]; turns: number } | { ok: false; kind: AgentFailure };

interface Part { functionCall?: { name: string; args?: unknown; id?: string }; text?: string; thoughtSignature?: string }
interface Body { candidates?: { content?: { role?: string; parts?: Part[] }; finishReason?: string }[] }

const ACTIONS = () => agentTools().map((t) => t.name).filter((n) => n !== "analyze");

async function turn(lane: { key: string; model: string }, contents: unknown[], allowed: string[] | null, fetchFn: typeof fetch, signal: AbortSignal, brief?: string): Promise<{ ok: true; body: Body } | { ok: false; kind: AgentFailure }> {
  const res = await fetchFn(`${BASE}/models/${lane.model}:generateContent`, {
    method: "POST",
    // Header, not ?key=: keeps keys out of URLs and logs.
    headers: { "content-type": "application/json", "x-goog-api-key": lane.key },
    signal,
    body: JSON.stringify({
      // The shared prompt is the same on every call (so Gemini can cache it); a demo's brief is a second part.
      systemInstruction: { parts: [{ text: agentPrompt() }, ...(brief ? [{ text: brief }] : [])] },
      contents,
      tools: [{ functionDeclarations: agentTools() }],
      toolConfig: { functionCallingConfig: { mode: "ANY", ...(allowed ? { allowedFunctionNames: allowed } : {}) } },
      generationConfig: AGENT_GENERATION,
    }),
  });
  if (res.status === 429) return { ok: false, kind: /per ?day/i.test(await res.text().catch(() => "")) ? "quota_day" : "quota_minute" };
  if (res.status >= 500) return { ok: false, kind: "busy" };
  if (!res.ok) return { ok: false, kind: "dead" }; // bad key, model or request: retrying won't help
  const body = (await res.json()) as Body;
  // Cut off mid-answer: half a plan is worse than none; let another lane answer.
  if (body.candidates?.[0]?.finishReason === "MAX_TOKENS") return { ok: false, kind: "busy" };
  return { ok: true, body };
}

/** The answer wrote only a heading although its analyze plan says it will also draw something. */
function stoppedAfterHeading(calls: ToolCall[]): boolean {
  const acts = calls.filter((c) => c.name !== "analyze");
  const plan = String((calls.find((c) => c.name === "analyze")?.args as { plan?: unknown } | undefined)?.plan ?? "");
  return acts.length === 1 && acts[0]!.name === "write" && (acts[0]!.args as { style?: unknown }).style === "heading" && /\b(draw|picture|diagram|doodle|component|icon)/i.test(plan);
}

const callsOf = (b: Body): ToolCall[] => (b.candidates?.[0]?.content?.parts ?? []).flatMap((p) => (p.functionCall ? [{ name: p.functionCall.name, args: p.functionCall.args ?? {} }] : []));

/**
 * `onSecondCall`: the answer needs a second request (the pool counts it against the lane's limits).
 * `brief`: a Demo Pack's DEMO BRIEF (src/demo/pack.ts), sent after the shared prompt on every turn.
 */
export async function askAgent(ctx: DecideContext, lane: { key: string; model: string }, fetchFn: typeof fetch, signal: AbortSignal, onSecondCall: () => void = () => undefined, brief?: string): Promise<AgentAnswer> {
  try {
    const user = { role: "user", parts: [{ text: agentUserPrompt(ctx) }] };
    const first = await turn(lane, [user], null, fetchFn, signal, brief);
    if (!first.ok) return first;
    const calls = callsOf(first.body);
    const acts = calls.filter((c) => c.name !== "analyze");
    const stopped = stoppedAfterHeading(calls);
    if (acts.length && !stopped) return { ok: true, calls, turns: 1 };
    const model = first.body.candidates?.[0]?.content;
    if (!calls.length || !model?.parts) return { ok: false, kind: "busy" }; // no tool call at all: let another lane try
    // Only analyzed, or wrote the heading and stopped before the picture its plan names (measured 2026-11-25 on a
    // topic announced): hand its calls back (with their thought signatures) and ask for the rest.
    const next = stopped ? "The heading is written. Now make the rest of the calls your plan names (or call nothing)." : "Now make the tool calls that carry out this plan (or call nothing).";
    const responses = model.parts.filter((p) => p.functionCall).map((p) => ({ functionResponse: { name: p.functionCall!.name, ...(p.functionCall!.id ? { id: p.functionCall!.id } : {}), response: { ok: true, next } } }));
    onSecondCall();
    const second = await turn(lane, [user, { role: "model", parts: model.parts }, { role: "user", parts: responses }], ACTIONS(), fetchFn, signal, brief);
    if (!second.ok) return second;
    // A call it already made (the heading again) is not made twice.
    const seen = new Set(calls.map((c) => JSON.stringify(c)));
    return { ok: true, calls: [...calls, ...callsOf(second.body).filter((c) => !seen.has(JSON.stringify(c)))], turns: 2 };
  } catch {
    return { ok: false, kind: "busy" }; // timeout or network error
  }
}
