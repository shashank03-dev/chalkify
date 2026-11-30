import { describe, expect, it, vi } from "vitest";
import { askTools, claudeSettings, jsonSchema, type Ask, type ProviderLane } from "@/server/providers";
import { askAgent } from "@/server/agent";
import { DEFAULT_CLAUDE, lanesFromEnv, Pool } from "@/server/pool";
import { researchTopic } from "@/server/research";
import type { FunctionDeclaration } from "@/board/tools";
import type { DecideContext } from "@/board/types";

const TOOLS: FunctionDeclaration[] = [
  { name: "analyze", description: "first", parameters: { type: "OBJECT", properties: { plan: { type: "STRING" }, sure: { type: "NUMBER" } }, required: ["plan"] } },
  { name: "draw_shape", description: "shape", parameters: { type: "OBJECT", properties: { shape: { type: "STRING", enum: ["circle", "square"] } }, required: ["shape"] } },
];
const ASK: Ask = { system: ["SHARED PROMPT", "DEMO BRIEF"], user: "FRESH: draw a circle", tools: TOOLS, maxTokens: 500 };
const sig = () => new AbortController().signal;
const CLAUDE: ProviderLane = { provider: "anthropic", key: "sk-ant-x", model: "claude-haiku-5-5" };
const GROQ: ProviderLane = { provider: "openai", key: "gsk", model: "llama-x", baseUrl: "https://api.groq.com/openai/v1/" };

type Seen = { url: string; headers: Headers; body: Record<string, unknown> };
/** A fetch that answers each call in turn and records what was sent. */
function scripted(...answers: (Response | Error)[]) {
  const seen: Seen[] = [];
  const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const url = req ? req.url : String(input);
    const headers = new Headers(init?.headers ?? req?.headers);
    const raw = init?.body ?? (req ? await req.text() : "{}");
    seen.push({ url, headers, body: JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw as ArrayBuffer)) });
    const a = answers.shift() ?? new Error("no more answers");
    if (a instanceof Error) throw a;
    return a;
  });
  return { f: f as unknown as typeof fetch, seen };
}

const claudeMsg = (content: unknown[], stop_reason = "tool_use") =>
  Response.json({ id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content, stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }, { headers: { "request-id": "r" } });
const claudeErr = (status: number, message = "x") => Response.json({ type: "error", error: { type: "error", message } }, { status });
const openaiMsg = (tool_calls: unknown[], finish_reason = "tool_calls", content: string | null = null) => Response.json({ choices: [{ message: { role: "assistant", content, tool_calls }, finish_reason }] });
const oCall = (id: string, name: string, args: unknown) => ({ id, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } });

describe("jsonSchema", () => {
  it("lowercases Gemini type names at every depth and leaves enums alone", () => {
    expect(jsonSchema({ type: "OBJECT", properties: { a: { type: "ARRAY", items: { type: "STRING", enum: ["X", "Y"] } } } })).toEqual({ type: "object", properties: { a: { type: "array", items: { type: "string", enum: ["X", "Y"] } } } });
    expect(jsonSchema([{ type: "NUMBER" }])).toEqual([{ type: "number" }]);
    expect(jsonSchema(null)).toBeNull();
  });
});

describe("claudeSettings", () => {
  it("turns thinking off on Haiku only; every model runs at low effort", () => {
    expect(claudeSettings("claude-haiku-5-5")).toEqual({ thinking: { type: "disabled" }, output_config: { effort: "low" } });
    expect(claudeSettings("claude-opus-5-5")).toEqual({ output_config: { effort: "low" } });
  });
});

describe("Claude lane", () => {
  it("sends the tools as JSON schema, caches the shared prompt only, auto tool choice, no SDK retries; reads the calls", async () => {
    const { f, seen } = scripted(claudeMsg([{ type: "text", text: "ok" }, { type: "tool_use", id: "t1", name: "analyze", input: { plan: "circle" } }, { type: "tool_use", id: "t2", name: "draw_shape", input: { shape: "circle" } }]));
    const t = await askTools(CLAUDE, ASK, f, sig());
    expect(t).toMatchObject({ ok: true, calls: [{ name: "analyze", args: { plan: "circle" } }, { name: "draw_shape", args: { shape: "circle" } }] });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    expect(seen[0]!.headers.get("authorization")).toBe("Bearer sk-ant-x"); // SDK 1.x sends the key as a bearer
    const b = seen[0]!.body;
    expect(b.model).toBe("claude-haiku-5-5");
    expect(b.tool_choice).toEqual({ type: "auto" });
    expect(b.thinking).toEqual({ type: "disabled" });
    expect(b.system).toEqual([{ type: "text", text: "SHARED PROMPT", cache_control: { type: "ephemeral" } }, { type: "text", text: "DEMO BRIEF" }]);
    expect((b.tools as { input_schema: unknown }[])[1]!.input_schema).toEqual({ type: "object", properties: { shape: { type: "string", enum: ["circle", "square"] } }, required: ["shape"] });
  });

  it("the follow-up hands back every tool_use as a tool_result in one user message", async () => {
    const { f, seen } = scripted(claudeMsg([{ type: "tool_use", id: "t1", name: "analyze", input: { plan: "p" } }]), claudeMsg([{ type: "tool_use", id: "t2", name: "draw_shape", input: { shape: "square" } }]));
    const t = await askTools(CLAUDE, ASK, f, sig());
    if (!t.ok) throw new Error("expected ok");
    const n = await t.followUp("now act", ["draw_shape"]);
    expect(n).toMatchObject({ ok: true, calls: [{ name: "draw_shape", args: { shape: "square" } }] });
    const msgs = seen[1]!.body.messages as { role: string; content: unknown }[];
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(msgs[2]!.content).toEqual([{ type: "tool_result", tool_use_id: "t1", content: JSON.stringify({ ok: true, next: "now act" }) }]);
  });

  it("maps failures to the pool's terms: 429 minute/day, 5xx and 529 busy, 401 dead, cut off or refused busy, network busy", async () => {
    const one = async (r: Response | Error) => askTools(CLAUDE, ASK, scripted(r).f, sig());
    expect(await one(claudeErr(429, "rate limit per minute"))).toEqual({ ok: false, kind: "quota_minute" });
    expect(await one(claudeErr(429, "daily limit reached"))).toEqual({ ok: false, kind: "quota_day" });
    expect(await one(claudeErr(500))).toEqual({ ok: false, kind: "busy" });
    expect(await one(claudeErr(529, "overloaded"))).toEqual({ ok: false, kind: "busy" });
    expect(await one(claudeErr(401))).toEqual({ ok: false, kind: "dead" });
    expect(await one(claudeMsg([{ type: "tool_use", id: "t", name: "analyze", input: {} }], "max_tokens"))).toEqual({ ok: false, kind: "busy" });
    expect(await one(claudeMsg([], "refusal"))).toEqual({ ok: false, kind: "busy" });
    expect(await one(new TypeError("fetch failed"))).toEqual({ ok: false, kind: "busy" });
  });

  it("an aborted call is busy, never a throw", async () => {
    const c = new AbortController();
    c.abort();
    const f = (async (_: unknown, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
      return claudeMsg([]);
    }) as unknown as typeof fetch;
    expect(await askTools(CLAUDE, ASK, f, c.signal)).toEqual({ ok: false, kind: "busy" });
  });
});

describe("Gemini lane", () => {
  it("without Gemini settings it sends no sampling and the shared output cap; system parts in order; a tool-less answer is empty", async () => {
    const { f, seen } = scripted(Response.json({ candidates: [{ content: { parts: [{ text: "hi" }] } }] }), Response.json({}));
    expect(await askTools({ key: "g", model: "gemini-x" }, ASK, f, sig())).toMatchObject({ ok: true, calls: [] });
    expect(seen[0]!.body.generationConfig).toEqual({ temperature: 0, maxOutputTokens: 500 });
    expect(seen[0]!.body.systemInstruction).toEqual({ parts: [{ text: "SHARED PROMPT" }, { text: "DEMO BRIEF" }] });
    expect(await askTools({ key: "g", model: "gemini-x" }, ASK, f, sig())).toMatchObject({ ok: true, calls: [] });
  });
});

describe("OpenAI-compatible lane", () => {
  it("posts to the base URL with tools as functions, tool_choice required, system parts first; parses arguments", async () => {
    const { f, seen } = scripted(openaiMsg([oCall("c1", "analyze", { plan: "p" }), oCall("c2", "draw_shape", "{not json"), oCall("c3", "nothing", "")]));
    const t = await askTools(GROQ, ASK, f, sig());
    expect(t).toMatchObject({ ok: true, calls: [{ name: "analyze", args: { plan: "p" } }, { name: "draw_shape", args: {} }, { name: "nothing", args: {} }] });
    expect(seen[0]!.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(seen[0]!.headers.get("authorization")).toBe("Bearer gsk");
    const b = seen[0]!.body;
    expect(b.tool_choice).toBe("required");
    expect((b.messages as { role: string }[]).map((m) => m.role)).toEqual(["system", "system", "user"]);
    expect((b.tools as { function: { parameters: unknown } }[])[0]!.function.parameters).toEqual({ type: "object", properties: { plan: { type: "string" }, sure: { type: "number" } }, required: ["plan"] });
    expect(b).not.toHaveProperty("reasoning_effort");
  });

  it("turns thinking off for DeepSeek (it otherwise spends the token budget reasoning and is cut off)", async () => {
    const { f, seen } = scripted(openaiMsg([oCall("c1", "analyze", {})]), openaiMsg([oCall("c2", "draw_shape", { shape: "circle" })]));
    const t = await askTools({ provider: "openai", key: "b10", model: "deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast", baseUrl: "https://inference.baseten.co/v1" }, ASK, f, sig());
    if (!t.ok) throw new Error("expected ok");
    await t.followUp("go", []);
    expect(seen.map((s) => s.body.reasoning_effort)).toEqual(["none", "none"]);
  });

  it("the follow-up sends one tool message per call; a keyless lane (Ollama) sends no auth; the default base is OpenAI", async () => {
    const { f, seen } = scripted(openaiMsg([oCall("c1", "analyze", {})], "tool_calls", "thinking aloud"), openaiMsg([oCall("c2", "draw_shape", { shape: "circle" })]));
    const t = await askTools({ provider: "openai", key: "", model: "m" }, ASK, f, sig());
    if (!t.ok) throw new Error("expected ok");
    expect(await t.followUp("go", [])).toMatchObject({ ok: true, calls: [{ name: "draw_shape" }] });
    expect(seen[0]!.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(seen[0]!.headers.get("authorization")).toBeNull();
    const msgs = seen[1]!.body.messages as { role: string; tool_call_id?: string; content?: unknown }[];
    expect(msgs.slice(-2)).toMatchObject([{ role: "assistant", content: "thinking aloud" }, { role: "tool", tool_call_id: "c1" }]);
  });

  it("no tool calls is an empty answer; cut off is busy; HTTP errors map to the pool's terms; a follow-up that throws is busy", async () => {
    expect(await askTools(GROQ, ASK, scripted(Response.json({ choices: [{ message: { content: "hi" }, finish_reason: "stop" }] })).f, sig())).toMatchObject({ ok: true, calls: [] });
    expect(await askTools(GROQ, ASK, scripted(Response.json({})).f, sig())).toMatchObject({ ok: true, calls: [] });
    expect(await askTools(GROQ, ASK, scripted(openaiMsg([], "length")).f, sig())).toEqual({ ok: false, kind: "busy" });
    expect(await askTools(GROQ, ASK, scripted(new Response("Rate limit reached for requests per day", { status: 429 })).f, sig())).toEqual({ ok: false, kind: "quota_day" });
    expect(await askTools(GROQ, ASK, scripted(new Response("slow down", { status: 429 })).f, sig())).toEqual({ ok: false, kind: "quota_minute" });
    expect(await askTools(GROQ, ASK, scripted(new Response("", { status: 503 })).f, sig())).toEqual({ ok: false, kind: "busy" });
    expect(await askTools(GROQ, ASK, scripted(new Response("", { status: 404 })).f, sig())).toEqual({ ok: false, kind: "dead" });
    // Payment required (an account out of credit, measured 2026-11-30 on the OpenAI-compatible lane): spent until
    // tomorrow, not retried every few minutes ahead of the lanes that answer.
    expect(await askTools(GROQ, ASK, scripted(new Response('{"error":"please check your current payment status."}', { status: 402 })).f, sig())).toEqual({ ok: false, kind: "quota_day" });
    expect(await askTools({ key: "k", model: "gemini-x" }, ASK, scripted(new Response("", { status: 402 })).f, sig())).toEqual({ ok: false, kind: "quota_day" });
    const t = await askTools(GROQ, ASK, scripted(openaiMsg([oCall("c1", "analyze", {})]), new TypeError("reset")).f, sig());
    if (!t.ok) throw new Error("expected ok");
    expect(await t.followUp("go", [])).toEqual({ ok: false, kind: "busy" });
  });
});

describe("askAgent on other providers", () => {
  const CTX: DecideContext = { recent: "draw a circle", fresh: "draw a circle", board: [] };
  it("Claude: analyze only, then a second turn; a repeated analyze is not kept", async () => {
    const { f, seen } = scripted(
      claudeMsg([{ type: "tool_use", id: "t1", name: "analyze", input: { heard: "circle", plan: "draw it", sure: 0.9 } }]),
      claudeMsg([{ type: "tool_use", id: "t2", name: "analyze", input: { plan: "again" } }, { type: "tool_use", id: "t3", name: "draw_shape", input: { shape: "circle" } }]),
    );
    const second = vi.fn();
    expect(await askAgent(CTX, CLAUDE, f, sig(), second)).toEqual({ ok: true, turns: 2, calls: [{ name: "analyze", args: { heard: "circle", plan: "draw it", sure: 0.9 } }, { name: "draw_shape", args: { shape: "circle" } }] });
    expect(second).toHaveBeenCalledOnce();
    expect(seen[0]!.body.max_tokens).toBe(1200);
  });
  it("OpenAI-compatible: a full answer in one turn", async () => {
    const { f } = scripted(openaiMsg([oCall("a", "analyze", { plan: "p", sure: 1 }), oCall("b", "draw_shape", { shape: "circle" })]));
    expect(await askAgent(CTX, GROQ, f, sig())).toMatchObject({ ok: true, turns: 1 });
  });
});

describe("lanesFromEnv with several providers", () => {
  it("adds Claude (default Haiku), Groq, OpenAI, OpenRouter and Ollama lanes with their base URLs and paid-tier limits", () => {
    const lanes = lanesFromEnv({ GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a", GROQ_API_KEY: "q", GROQ_MODELS: "m1, m2", OPENAI_API_KEY: "o", OPENAI_MODELS: "gpt-x", OPENROUTER_API_KEY: "r", OPENROUTER_MODELS: "x/y", OLLAMA_MODELS: "llama", OLLAMA_URL: "http://box:11434/v1/" });
    const other = lanes.filter((l) => l.provider);
    // The OpenAI-compatible endpoint first by default (DeepSeek Flash on Baseten), then Gemini, then the rest.
    expect(lanes[0]!.id).toBe("openai/gpt-x");
    expect(lanes[1]!.provider).toBeUndefined(); // Gemini
    expect(other.map((l) => [l.id, l.provider, l.baseUrl])).toEqual([
      ["openai/gpt-x", "openai", "https://api.openai.com/v1"],
      [`anthropic/${DEFAULT_CLAUDE}`, "anthropic", undefined],
      ["groq/m1", "openai", "https://api.groq.com/openai/v1"],
      ["groq/m2", "openai", "https://api.groq.com/openai/v1"],
      ["openrouter/x/y", "openai", "https://openrouter.ai/api/v1"],
      ["ollama/llama", "openai", "http://box:11434/v1"],
    ]);
    expect(other.every((l) => l.rpm === 120 && l.rpd === 20_000)).toBe(true);
    expect(lanes.filter((l) => !l.provider).every((l) => l.rpm === undefined)).toBe(true);
    // Ranks keep going up across providers, and key indexes never collide.
    expect(new Set(lanes.map((l) => l.keyIx)).size).toBe(6);
    expect(lanes.find((l) => l.id === "groq/m1")!.rank).toBeGreaterThan(lanes.find((l) => l.provider === "anthropic")!.rank);
  });
  it("LLM_ORDER puts a provider first; LLM_RPM/LLM_RPD set limits; models are needed where there is no default; two keys get numbered ids", () => {
    const lanes = lanesFromEnv({ GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a1,a2", ANTHROPIC_MODELS: "claude-sonnet-5-5", GROQ_API_KEY: "q", LLM_ORDER: "anthropic", LLM_RPM: "30", LLM_RPD: "bad" });
    expect(lanes[0]).toMatchObject({ id: "anthropic1/claude-sonnet-5-5", rank: 0, rpm: 30, rpd: 20_000 });
    expect(lanes[1]!.id).toBe("anthropic2/claude-sonnet-5-5");
    expect(lanes.some((l) => l.id.startsWith("groq"))).toBe(false);
    expect(lanes.find((l) => !l.provider)!.rank).toBe(1);
  });
  it("a lane's own minute limit is the one the pool keeps", () => {
    const pool = new Pool(lanesFromEnv({ ANTHROPIC_API_KEY: "a", LLM_RPM: "2" }));
    const l = pool.lanes[0]!;
    pool.start(l);
    expect(pool.pick()).toBe(l);
    pool.start(l);
    expect(pool.pick()).toBeNull();
  });
});

describe("research on a non-Gemini lane", () => {
  it("asks through the notes tool and cleans what comes back; a lane with no notes call counts as busy", async () => {
    const hits = Response.json({ results: [{ title: "Water", url: "https://a.example/w", content: "evaporation then condensation" }] });
    const notes = { things: [{ label: "evaporation" }, { label: "condensation" }], links: [{ from: "evaporation", to: "condensation" }], order: ["evaporation", "condensation"] };
    const { f, seen } = scripted(hits, claudeMsg([{ type: "tool_use", id: "n", name: "notes", input: notes }]));
    const pool = new Pool(lanesFromEnv({ ANTHROPIC_API_KEY: "a" }));
    expect(await researchTopic("Water cycle", { searchUrl: "http://s", searchKey: "K", fetchFn: f, pool })).toMatchObject({ topic: "Water cycle", things: [{ label: "evaporation" }, { label: "condensation" }] });
    expect((seen[1]!.body.tools as { name: string }[]).map((t) => t.name)).toEqual(["notes"]);

    const empty = scripted(Response.json({ results: [{ title: "W", url: "https://a.example", content: "x" }] }), claudeMsg([{ type: "text", text: "no" }], "end_turn"));
    expect(await researchTopic("x", { searchUrl: "http://s", searchKey: "K", fetchFn: empty.f, pool: new Pool(lanesFromEnv({ ANTHROPIC_API_KEY: "a" })) })).toBeNull();
    const failed = scripted(Response.json({ results: [{ title: "W", url: "https://a.example", content: "x" }] }), claudeErr(401));
    expect(await researchTopic("x", { searchUrl: "http://s", searchKey: "K", fetchFn: failed.f, pool: new Pool(lanesFromEnv({ ANTHROPIC_API_KEY: "a" })) })).toBeNull();
  });
});
