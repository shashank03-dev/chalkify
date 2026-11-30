// One tool-calling turn on any model provider, behind one shape, so the board AI (agent.ts) and topic research
// (research.ts) run on whichever lane the pool picks: Gemini, Claude, or any OpenAI-compatible API (OpenAI, Groq,
// OpenRouter, Ollama). The tools are declared once (src/board/tools.ts, Gemini's schema dialect) and translated here.
// Every provider answers the same way: the tool calls, and a follow-up that hands those calls back with a short
// note and asks for the rest (the second turn of agent.ts).
import Anthropic from "@anthropic-ai/sdk";
import type { ToolCall } from "@/board/plan";
import type { FunctionDeclaration } from "@/board/tools";

export type ProviderKind = "gemini" | "anthropic" | "openai";
/** Why an attempt failed, in the pool's terms. */
export type AgentFailure = "quota_minute" | "quota_day" | "busy" | "dead";

/** What a provider needs from a lane (see pool.ts). `baseUrl`: an OpenAI-compatible API's root (".../v1"). */
export interface ProviderLane { provider?: ProviderKind; key: string; model: string; baseUrl?: string }

export interface Ask {
  /** System parts, in order; the first is the shared prompt (kept identical between calls so it is cached). */
  system: string[];
  user: string;
  tools: FunctionDeclaration[];
  maxTokens: number;
  /** Gemini only: its generation settings (the other providers get the same intent: no sampling, least thinking). */
  gemini?: Record<string, unknown>;
}

export type Turn = { ok: true; calls: ToolCall[]; followUp: (note: string, allowed: string[]) => Promise<Turn> } | { ok: false; kind: AgentFailure };

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

/**
 * A failed HTTP status in the pool's terms. A 429 that names a daily limit spends the lane until tomorrow; so does
 * 402 (the account is out of credit): retried every few minutes, it would go first and fail on the next call again.
 */
async function failure(res: Response): Promise<AgentFailure> {
  if (res.status === 402) return "quota_day";
  if (res.status === 429) return /per ?day|daily/i.test(await res.text().catch(() => "")) ? "quota_day" : "quota_minute";
  if (res.status >= 500) return "busy";
  return "dead"; // bad key, model or request: retrying won't help
}

/** Gemini's schema dialect (type "STRING") as JSON Schema (type "string"). */
export function jsonSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(jsonSchema);
  if (!s || typeof s !== "object") return s;
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, k === "type" && typeof v === "string" ? v.toLowerCase() : k === "enum" ? v : jsonSchema(v)]));
}

// ---- Gemini (generateContent with function calling) ----

interface GPart { functionCall?: { name: string; args?: unknown; id?: string }; text?: string; thoughtSignature?: string }
interface GBody { candidates?: { content?: { role?: string; parts?: GPart[] }; finishReason?: string }[] }

async function gemini(lane: ProviderLane, ask: Ask, fetchFn: typeof fetch, signal: AbortSignal): Promise<Turn> {
  const user = { role: "user", parts: [{ text: ask.user }] };
  const send = async (contents: unknown[], allowed: string[] | null): Promise<Turn> => {
    const res = await fetchFn(`${GEMINI_BASE}/models/${lane.model}:generateContent`, {
      method: "POST",
      // Header, not ?key=: keeps keys out of URLs and logs.
      headers: { "content-type": "application/json", "x-goog-api-key": lane.key },
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: ask.system.map((text) => ({ text })) },
        contents,
        tools: [{ functionDeclarations: ask.tools }],
        toolConfig: { functionCallingConfig: { mode: "ANY", ...(allowed ? { allowedFunctionNames: allowed } : {}) } },
        generationConfig: ask.gemini ?? { temperature: 0, maxOutputTokens: ask.maxTokens },
      }),
    });
    if (!res.ok) return { ok: false, kind: await failure(res) };
    const body = (await res.json()) as GBody;
    // Cut off mid-answer: half a plan is worse than none; let another lane answer.
    if (body.candidates?.[0]?.finishReason === "MAX_TOKENS") return { ok: false, kind: "busy" };
    const parts = body.candidates?.[0]?.content?.parts ?? [];
    const calls = parts.flatMap((p) => (p.functionCall ? [{ name: p.functionCall.name, args: p.functionCall.args ?? {} }] : []));
    return {
      ok: true, calls,
      // Its own calls go back with their thought signatures (Gemini needs them), then one response per call.
      followUp: (note, only) => send([...contents, { role: "model", parts }, { role: "user", parts: parts.filter((p) => p.functionCall).map((p) => ({ functionResponse: { name: p.functionCall!.name, ...(p.functionCall!.id ? { id: p.functionCall!.id } : {}), response: { ok: true, next: note } } })) }], only),
    };
  };
  return send([user], null);
}

// ---- OpenAI-compatible (chat completions with tools): OpenAI, Groq, OpenRouter, Ollama ----

interface OCall { id: string; type: "function"; function: { name: string; arguments: string } }
interface OBody { choices?: { message?: { content?: string | null; tool_calls?: OCall[] }; finish_reason?: string }[] }

const parseArgs = (s: string): unknown => {
  try {
    return JSON.parse(s || "{}");
  } catch {
    return {}; // garbled arguments: the plan check drops the step
  }
};

async function openai(lane: ProviderLane, ask: Ask, fetchFn: typeof fetch, signal: AbortSignal): Promise<Turn> {
  const tools = ask.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: jsonSchema(t.parameters) } }));
  const base = (lane.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const send = async (messages: unknown[]): Promise<Turn> => {
    const res = await fetchFn(`${base}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(lane.key ? { authorization: `Bearer ${lane.key}` } : {}) },
      signal,
      // DeepSeek thinks by default and spends the token budget on it (a 900-token research answer was cut off after
      // ~700 reasoning tokens, measured 2026-11-27 on Baseten), so its thinking goes off.
      body: JSON.stringify({ model: lane.model, messages, tools, tool_choice: "required", max_tokens: ask.maxTokens, temperature: 0, ...(/deepseek/i.test(lane.model) ? { reasoning_effort: "none" } : {}) }),
    });
    if (!res.ok) return { ok: false, kind: await failure(res) };
    const body = (await res.json()) as OBody;
    const choice = body.choices?.[0];
    if (choice?.finish_reason === "length") return { ok: false, kind: "busy" };
    const made = choice?.message?.tool_calls ?? [];
    const calls = made.map((c) => ({ name: c.function.name, args: parseArgs(c.function.arguments) }));
    return {
      ok: true, calls,
      // The tool list stays the same on the follow-up (a prompt cache, and some APIs reject history naming a tool
      // that is no longer offered); agent.ts drops a repeated analyze.
      followUp: (note) => send([...messages, { role: "assistant", content: choice?.message?.content ?? null, tool_calls: made }, ...made.map((c) => ({ role: "tool", tool_call_id: c.id, content: JSON.stringify({ ok: true, next: note }) }))]),
    };
  };
  return send([...ask.system.map((content) => ({ role: "system", content })), { role: "user", content: ask.user }]);
}

// ---- Claude (Messages API through the official SDK) ----

/**
 * Claude settings per model: Haiku runs with thinking off (accepted at effort high or below), the others at the
 * lowest effort (Opus 5.5 and Sonnet 5.5 reject thinking off). Forced tool choice is rejected by the newest models,
 * so every Claude call uses "auto" and the prompt's rule that every answer is tool calls.
 */
export function claudeSettings(model: string): { thinking?: { type: "disabled" }; output_config: { effort: "low" } } {
  return /haiku/i.test(model) ? { thinking: { type: "disabled" }, output_config: { effort: "low" } } : { output_config: { effort: "low" } };
}

async function claude(lane: ProviderLane, ask: Ask, fetchFn: typeof fetch, signal: AbortSignal): Promise<Turn> {
  // No SDK retries: the pool hedges across lanes itself, and a retry would hide a busy lane from it.
  // Base URL and auth pinned: an ANTHROPIC_BASE_URL or ANTHROPIC_AUTH_TOKEN in the server's environment must not
  // redirect the board's calls or add a second credential.
  const client = new Anthropic({ apiKey: lane.key, authToken: null, baseURL: lane.baseUrl ?? "https://api.anthropic.com", fetch: fetchFn, maxRetries: 0 });
  const tools: Anthropic.Tool[] = ask.tools.map((t) => ({ name: t.name, description: t.description, input_schema: jsonSchema(t.parameters) as Anthropic.Tool.InputSchema }));
  // The shared prompt is cached; a demo's brief (the second part) changes per pack, so it comes after the breakpoint.
  const system: Anthropic.TextBlockParam[] = ask.system.map((text, i) => ({ type: "text", text, ...(i === 0 ? { cache_control: { type: "ephemeral" as const } } : {}) }));
  const send = async (messages: Anthropic.MessageParam[]): Promise<Turn> => {
    let msg: Anthropic.Message;
    try {
      msg = await client.messages.create({ model: lane.model, max_tokens: ask.maxTokens, system, tools, tool_choice: { type: "auto" }, messages, ...claudeSettings(lane.model) }, { signal });
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) return { ok: false, kind: /per ?day|daily/i.test(e.message) ? "quota_day" : "quota_minute" };
      // A 4xx (bad key, model or request) won't get better on retry. A 5xx (529 overloaded too), the network, a
      // timeout or an abort (no status) is a busy lane.
      return { ok: false, kind: e instanceof Anthropic.APIError && e.status !== undefined && e.status < 500 ? "dead" : "busy" };
    }
    // Cut off, or declined: let another lane answer.
    if (msg.stop_reason === "max_tokens" || msg.stop_reason === "refusal") return { ok: false, kind: "busy" };
    const uses = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    return {
      ok: true, calls: uses.map((b) => ({ name: b.name, args: b.input })),
      // Every tool_use gets its tool_result, all in one user message.
      followUp: (note) => send([...messages, { role: "assistant", content: msg.content }, { role: "user", content: uses.map((b) => ({ type: "tool_result" as const, tool_use_id: b.id, content: JSON.stringify({ ok: true, next: note }) })) }]),
    };
  };
  return send([{ role: "user", content: ask.user }]);
}

/** One tool-calling turn on the lane's provider (Gemini when the lane names none). Never throws. */
export async function askTools(lane: ProviderLane, ask: Ask, fetchFn: typeof fetch, signal: AbortSignal): Promise<Turn> {
  const run = lane.provider === "anthropic" ? claude : lane.provider === "openai" ? openai : gemini;
  try {
    return await guarded(await run(lane, ask, fetchFn, signal));
  } catch {
    return { ok: false, kind: "busy" }; // timeout or network error
  }
}

/** A follow-up that throws (timeout, network) is a busy lane too. */
function guarded(t: Turn): Turn {
  if (!t.ok) return t;
  const next = t.followUp;
  return { ...t, followUp: async (note, allowed) => {
    try {
      return guarded(await next(note, allowed));
    } catch {
      return { ok: false, kind: "busy" };
    }
  } };
}
