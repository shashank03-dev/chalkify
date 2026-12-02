// One board-AI answer over tool calling, on whichever provider the lane runs (providers.ts; server only: keys never
// leave the server).
// Turn 1: the model must call tools: analyze first, then the actions. Measured 2026-11-25 on
// gemini-3.5-flash-lite: about half the answers stop after analyze even when the plan is right. Then turn 2 sends
// its own calls back with the analyze result and asks only for the actions, so the plan is carried out.
import { agentPrompt, agentTools, agentUserPrompt } from "@/board/tools";
import { namesBoard, type ToolCall } from "@/board/plan";
import type { DecideContext } from "@/board/types";
import { BRAND } from "@/config/brand";
import { askTools, type AgentFailure, type ProviderLane } from "./providers";

export type { AgentFailure } from "./providers";

export const AGENT_GENERATION = { temperature: 0, maxOutputTokens: 800, thinkingConfig: { thinkingLevel: "minimal" } } as const;
/** Output cap for the providers that take one number (Claude, OpenAI-compatible); a sketch needs more than a diagram. */
export const AGENT_MAX_TOKENS = 1200;

export type AgentAnswer = { ok: true; calls: ToolCall[]; turns: number } | { ok: false; kind: AgentFailure };

const ACTIONS = () => agentTools().map((t) => t.name).filter((n) => n !== "analyze");

/** The answer wrote only a heading although its analyze plan says it will also draw something. */
function stoppedAfterHeading(calls: ToolCall[]): boolean {
  const acts = calls.filter((c) => c.name !== "analyze");
  const plan = String((calls.find((c) => c.name === "analyze")?.args as { plan?: unknown } | undefined)?.plan ?? "");
  return acts.length === 1 && acts[0]!.name === "write" && (acts[0]!.args as { style?: unknown }).style === "heading" && /\b(draw|picture|diagram|doodle|component|icon|sketch)/i.test(plan);
}

/** The answer drew one thing with a ref and stopped, although its plan puts something inside or around it (measured 2026-11-30: "a square inside a circle" drew only the circle, 1 in 2). */
function stoppedAfterFirst(calls: ToolCall[]): boolean {
  const acts = calls.filter((c) => c.name !== "analyze");
  const plan = String((calls.find((c) => c.name === "analyze")?.args as { plan?: unknown } | undefined)?.plan ?? "");
  return acts.length === 1 && acts[0]!.name.startsWith("draw_") && !!(acts[0]!.args as { ref?: unknown }).ref && /\b(inside|around)\b/i.test(plan);
}

/**
 * `onSecondCall`: the answer needs a second request (the pool counts it against the lane's limits).
 * `brief`: a Demo Pack's DEMO BRIEF (src/demo/pack.ts), sent after the shared prompt on every turn.
 */
export async function askAgent(ctx: DecideContext, lane: ProviderLane, fetchFn: typeof fetch, signal: AbortSignal, onSecondCall: () => void = () => undefined, brief?: string): Promise<AgentAnswer> {
  // The shared prompt is the same on every call (so it is cached); a demo's brief is a second part.
  const first = await askTools(lane, { system: [agentPrompt(), ...(brief ? [brief] : [])], user: agentUserPrompt(ctx), tools: agentTools(), maxTokens: AGENT_MAX_TOKENS, gemini: AGENT_GENERATION }, fetchFn, signal);
  if (!first.ok) return first;
  const calls = first.calls;
  const acts = calls.filter((c) => c.name !== "analyze");
  const stopped = stoppedAfterHeading(calls) ? "The heading is written." : stoppedAfterFirst(calls) ? "The first drawing is made." : null;
  if (acts.length && !stopped) return { ok: true, calls, turns: 1 };
  if (!calls.length) return { ok: false, kind: "busy" }; // no tool call at all: let another lane try
  // Said to the room and the board not named: the plan check (byAddressee) drops every action anyway, so asking for
  // them is a wasted call (measured 2026-12-01 on gemini-3.5-flash-lite: 15 of 31 second calls, ~1.3 s each).
  if (!acts.length && calls.some((c) => c.name === "analyze" && (c.args as { to?: unknown }).to === "people") && !namesBoard(ctx.fresh, BRAND.name)) return { ok: true, calls, turns: 1 };
  // Only analyzed, or stopped before the rest its plan names (a heading before its picture, measured 2026-11-25 on
  // a topic announced; a shape before what goes inside it): hand its calls back and ask for the rest.
  const next = stopped ? `${stopped} Now make the rest of the calls your plan names (or call nothing).` : "Now make the tool calls that carry out this plan (or call nothing).";
  onSecondCall();
  const second = await first.followUp(next, ACTIONS());
  if (!second.ok) return second;
  // A call it already made (the heading again), or a second analyze, is not kept twice.
  const seen = new Set(calls.map((c) => JSON.stringify(c)));
  return { ok: true, calls: [...calls, ...second.calls.filter((c) => c.name !== "analyze" && !seen.has(JSON.stringify(c)))], turns: 2 };
}
