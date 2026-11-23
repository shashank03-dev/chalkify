import { describe, expect, it, vi } from "vitest";
import { DeepgramAsr, deepgramUrl, parseDeepgram, transcribeBuffered, type WsLike } from "@/ai/asr/deepgram";
import { selectKeyterms } from "@/ai/asr/provider";
import { GeminiProvider, GroqProvider } from "@/ai/llm/gemini";
import { RulesLlmProvider } from "@/ai/llm/rules";
import { estimateTokens } from "@/ai/llm/provider";
import { PRICING, costOf } from "@/config/pricing";
import { EagleVerifier } from "@/ai/voice/eagle";
import { averageVoiceprint, bestMatch, voiceScore } from "@/ai/voice/ecapa";
import { parseClientMsg } from "@/ai/protocol";
import { MAP } from "../helpers/fixtures";

class FakeWs implements WsLike {
  readyState = 1;
  sent: (string | ArrayBuffer)[] = [];
  private l: Record<string, ((e: { data?: unknown }) => void)[]> = {};
  send(d: string | ArrayBuffer) { this.sent.push(d); }
  close() { this.readyState = 3; this.fire("close", {}); }
  addEventListener(t: string, fn: (e: { data?: unknown }) => void) { (this.l[t] ??= []).push(fn); }
  fire(t: string, e: { data?: unknown }) { for (const f of this.l[t] ?? []) f(e); }
}

describe("Deepgram Nova-3 streaming", () => {
  it("builds the URL with nova-3, interim results, endpointing and briefing keyterms", () => {
    const u = new URL(deepgramUrl(["normal force", "friction", "Normal Force", ""], 400));
    expect(u.searchParams.get("model")).toBe("nova-3");
    expect(u.searchParams.get("interim_results")).toBe("true");
    expect(u.searchParams.get("endpointing")).toBe("400");
    expect(u.searchParams.getAll("keyterm")).toEqual(["normal force", "friction"]);
  });
  it("keyterm selection de-duplicates, drops long terms and caps the count", () => {
    expect(selectKeyterms(["a", "A", "x".repeat(70), "b"], 1)).toEqual(["a"]);
  });
  it("parses Results frames into segments and ignores others", () => {
    const seg = parseDeepgram(JSON.stringify({ type: "Results", is_final: true, start: 1.5, duration: 2, channel: { alternatives: [{ transcript: " hello ", confidence: 0.9, languages: ["hi"] }] } }), 1000);
    expect(seg).toEqual({ text: "hello", isFinal: true, start: 2500, end: 4500, confidence: 0.9, language: "hi" });
    expect(parseDeepgram(JSON.stringify({ type: "Metadata" }), 0)).toBeNull();
    expect(parseDeepgram(JSON.stringify({ type: "Results", channel: { alternatives: [{ transcript: "" }] } }), 0)).toBeNull();
  });
  it("opens, streams, keeps alive, and reports only unexpected closes as down", async () => {
    vi.useFakeTimers();
    const ws = new FakeWs();
    const statuses: string[] = [];
    const segs: string[] = [];
    const asr = new DeepgramAsr("key", async () => ws, () => 0);
    await asr.open({ keyterms: [], endpointingMs: 300, onSegment: (s) => segs.push(s.text), onStatus: (s) => statuses.push(s) });
    expect(asr.isOpen).toBe(true);
    asr.send(new ArrayBuffer(2));
    ws.fire("message", { data: JSON.stringify({ type: "Results", is_final: false, channel: { alternatives: [{ transcript: "hi", confidence: 1 }] } }) });
    ws.fire("message", { data: "not json" });
    ws.fire("message", { data: new ArrayBuffer(1) });
    vi.advanceTimersByTime(5000);
    expect(ws.sent.some((d) => typeof d === "string" && d.includes("KeepAlive"))).toBe(true);
    asr.close();
    expect(statuses).toEqual(["ok"]);
    expect(segs).toEqual(["hi"]);
    const ws2 = new FakeWs();
    const asr2 = new DeepgramAsr("key", async () => ws2, () => 0);
    await asr2.open({ keyterms: [], endpointingMs: 300, onSegment: () => undefined, onStatus: (s) => statuses.push(s) });
    ws2.fire("error", {});
    ws2.close();
    expect(statuses.slice(-2)).toEqual(["degraded", "down"]);
    vi.useRealTimers();
  });
  it("a failed connect reports down without throwing", async () => {
    const statuses: string[] = [];
    const asr = new DeepgramAsr("key", async () => { throw new Error("no"); }, () => 0);
    await asr.open({ keyterms: [], endpointingMs: 300, onSegment: () => undefined, onStatus: (s) => statuses.push(s) });
    expect(statuses).toEqual(["down"]);
    asr.send(new ArrayBuffer(1));
    asr.close();
  });
  it("transcribes buffered audio after class", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: "later" }] }] } })));
    expect(await transcribeBuffered("k", new ArrayBuffer(4), ["force"], f as unknown as typeof fetch)).toBe("later");
    const bad = vi.fn(async () => new Response("", { status: 500 }));
    await expect(transcribeBuffered("k", new ArrayBuffer(4), [], bad as unknown as typeof fetch)).rejects.toThrow();
  });
});

const gateReq = () => ({
  systemPrompt: "SYS", cacheKey: "k1", signal: new AbortController().signal,
  input: { context: { transcript20s: "t", isFinal: true, voiceScore: 1, lastAiElements: [], cursor: null }, candidates: [], correction: "none" as const, explanatory: false, adminTalk: false, forced: false, onBoard: [] },
});

describe("Gemini gate: thinking off, JSON, cached system prompt", () => {
  it("creates one explicit cache per lecture and reuses it", async () => {
    const bodies: { url: string; body: Record<string, unknown> }[] = [];
    const f = vi.fn(async (url: string, init: RequestInit) => {
      bodies.push({ url, body: JSON.parse(String(init.body)) });
      if (url.includes("cachedContents")) return new Response(JSON.stringify({ name: "cachedContents/abc" }));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"action":"none","confidence":0}' }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, cachedContentTokenCount: 8 } }));
    });
    const g = new GeminiProvider({ apiKey: "k", fetchFn: f as unknown as typeof fetch });
    const r1 = await g.gate(gateReq());
    await g.gate(gateReq());
    expect(bodies.filter((b) => b.url.includes("cachedContents"))).toHaveLength(1);
    const gen = bodies.find((b) => b.url.includes("generateContent"))!.body as { cachedContent: string; generationConfig: { thinkingConfig: { thinkingBudget: number }; responseMimeType: string; maxOutputTokens: number } };
    expect(gen.cachedContent).toBe("cachedContents/abc");
    expect(gen.generationConfig.thinkingConfig.thinkingBudget).toBe(0);
    expect(gen.generationConfig.responseMimeType).toBe("application/json");
    expect(gen.generationConfig.maxOutputTokens).toBeLessThanOrEqual(96);
    expect(r1.usage).toEqual({ inputTokens: 10, outputTokens: 5, cachedInputTokens: 8 });
  });
  it("falls back to an inline system prompt when caching is refused, and surfaces HTTP errors", async () => {
    const f = vi.fn(async (url: string) => {
      if (url.includes("cachedContents")) return new Response("too small", { status: 400 });
      return new Response(JSON.stringify({}), { status: 200 });
    });
    const g = new GeminiProvider({ apiKey: "k", fetchFn: f as unknown as typeof fetch });
    expect((await g.gate(gateReq())).text).toBe("");
    const lastBody = JSON.parse(String((f.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body)) as { systemInstruction?: unknown };
    expect(lastBody.systemInstruction).toBeDefined();
    const err = new GeminiProvider({ apiKey: "k", fetchFn: (async () => new Response("", { status: 503 })) as unknown as typeof fetch });
    await expect(err.gate(gateReq())).rejects.toThrow("gemini 503");
  });
  it("plans a freeform diagram", async () => {
    const f = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"nodes":[{"id":"a","label":"A"}],"edges":[]}' }] } }] }));
    const g = new GeminiProvider({ apiKey: "k", fetchFn: f as unknown as typeof fetch });
    const r = await g.planFreeform({ node: null, transcript: "x", signal: new AbortController().signal });
    expect(r.diagram.nodes).toHaveLength(1);
  });
  it("Groq gate sends JSON mode and low reasoning; errors propagate", async () => {
    let body: Record<string, unknown> = {};
    const f = async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }], usage: { prompt_tokens: 3, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 2 } } }));
    };
    const g = new GroqProvider("k", undefined, f as unknown as typeof fetch);
    const r = await g.gate(gateReq());
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(r.usage.cachedInputTokens).toBe(2);
    await expect(g.planFreeform()).rejects.toThrow();
    const bad = new GroqProvider("k", undefined, (async () => new Response("", { status: 500 })) as unknown as typeof fetch);
    await expect(bad.gate(gateReq())).rejects.toThrow();
  });
  it("rules provider returns usage estimates and freeform plans", async () => {
    const rules = new RulesLlmProvider(MAP);
    expect((await rules.gate(gateReq())).usage.inputTokens).toBeGreaterThan(0);
    const r = await rules.planFreeform({ node: null, transcript: "water cycle evaporation clouds rain", signal: new AbortController().signal });
    expect(r.diagram.edges.length).toBe(r.diagram.nodes.length - 1);
    expect(estimateTokens("abcd")).toBe(1);
  });
});

describe("pricing config (A13)", () => {
  it("prices ASR minutes and tokens from config", () => {
    expect(costOf("asr_minutes", 60)).toBeCloseTo(60 * PRICING.asr.usdPerMinute);
    expect(costOf("llm_input_tokens", 1_000_000)).toBeCloseTo(PRICING.llm.gate.usdPerMInput);
    expect(costOf("llm_output_tokens", 1_000_000, "planner")).toBeCloseTo(PRICING.llm.planner.usdPerMOutput);
    expect(costOf("asr_minutes", -1)).toBe(0);
    expect(costOf("asr_minutes", Number.NaN)).toBe(0);
  });
});

describe("voice verification paths", () => {
  it("Eagle without the SDK is unavailable, so the pipeline runs ghost-only", async () => {
    const e = new EagleVerifier(undefined);
    expect(e.status()).toBe("down");
    expect(await e.score({ text: "x", isFinal: true, start: 0, end: 1, confidence: 1, language: "en" }, null)).toBeNull();
    await expect(e.enroll("t")).rejects.toThrow("eagle_unavailable");
    await expect(new EagleVerifier("key").enroll("t")).rejects.toThrow("eagle_not_installed");
    expect(new EagleVerifier("key").status()).toBe("degraded");
  });
  it("ECAPA scoring: cosine mapped to 0..1, averaged voiceprints, best enrolled match", () => {
    expect(voiceScore([1, 0], [1, 0])).toBeCloseTo(1);
    expect(voiceScore([1, 0], [-1, 0])).toBeCloseTo(0);
    expect(averageVoiceprint([[1, 3], [3, 1]])).toEqual([2, 2]);
    expect(averageVoiceprint([])).toEqual([]);
    expect(bestMatch([1, 0], new Map([["a", [0, 1]], ["b", [1, 0.1]]])).speakerId).toBe("b");
  });
});

describe("orchestrator protocol", () => {
  it("accepts only well-formed client messages", () => {
    expect(parseClientMsg('{"type":"accept","extra":1}')).toEqual({ type: "accept" });
    expect(parseClientMsg('{"type":"pick","n":3}')).toEqual({ type: "pick", n: 3 });
    expect(parseClientMsg('{"type":"pick","n":12}')).toBeNull();
    expect(parseClientMsg('{"type":"draw","text":5}')).toEqual({ type: "draw", text: undefined, anyway: false });
    expect(parseClientMsg('{"type":"presenter"}')).toBeNull();
    expect(parseClientMsg('{"type":"online","online":"yes"}')).toBeNull();
    expect(parseClientMsg('{"type":"cursor","x":1,"y":2}')).toMatchObject({ x: 1 });
    expect(parseClientMsg('{"type":"viewport","viewport":{"x":0,"y":0,"zoom":1,"target_shape_id":null}}')).toBeTruthy();
    expect(parseClientMsg('{"type":"rm -rf"}')).toBeNull();
    expect(parseClientMsg("{{")).toBeNull();
  });
});
