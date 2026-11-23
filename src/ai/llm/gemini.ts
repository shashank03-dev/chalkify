// Gemini gate/planner provider (server side only: keys live in the orchestrator Worker env).
// Gate: Flash-Lite, thinking off, JSON mode, ~20 output tokens, system prompt in an explicit cache.
import type { FreeformDiagram } from "@contracts/types";
import { gateUserPrompt, type GateRequest, type LlmProvider, type LlmUsage, type PlanRequest } from "./provider";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; cachedContentTokenCount?: number };
}

export interface GeminiOptions {
  apiKey: string;
  gateModel?: string;
  plannerModel?: string;
  fetchFn?: typeof fetch;
}

export class GeminiProvider implements LlmProvider {
  readonly name = "gemini";
  private caches = new Map<string, string | null>(); // cacheKey -> cachedContents name (null = implicit caching only)
  private readonly f: typeof fetch;
  constructor(private readonly o: GeminiOptions) {
    this.f = o.fetchFn ?? fetch;
  }

  private get gateModel() {
    return this.o.gateModel ?? "gemini-flash-lite-latest";
  }

  /** Explicit cache for the briefing system prompt. Small prompts fall back to implicit prefix caching. */
  private async cacheFor(req: GateRequest): Promise<string | null> {
    if (this.caches.has(req.cacheKey)) return this.caches.get(req.cacheKey)!;
    let name: string | null = null;
    try {
      const res = await this.f(`${BASE}/cachedContents?key=${this.o.apiKey}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: `models/${this.gateModel}`,
          systemInstruction: { parts: [{ text: req.systemPrompt }] },
          ttl: "7200s",
        }),
        signal: req.signal,
      });
      if (res.ok) name = ((await res.json()) as { name?: string }).name ?? null;
    } catch {
      name = null;
    }
    this.caches.set(req.cacheKey, name);
    return name;
  }

  async gate(req: GateRequest) {
    const cached = await this.cacheFor(req);
    const body: Record<string, unknown> = {
      contents: [{ role: "user", parts: [{ text: gateUserPrompt(req.input) }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0, maxOutputTokens: 96, thinkingConfig: { thinkingBudget: 0 } },
    };
    if (cached) body.cachedContent = cached;
    else body.systemInstruction = { parts: [{ text: req.systemPrompt }] };
    return this.call(this.gateModel, body, req.signal);
  }

  async planFreeform(req: PlanRequest) {
    const prompt =
      'Return JSON {"nodes":[{"id","label"}],"edges":[{"from","to","label"}]} with at most 6 nodes: a box-and-arrow diagram of what the teacher said.\n' +
      `Topic: ${req.node?.title ?? "unknown"}\nTranscript: ${req.transcript}`;
    const out = await this.call(
      this.o.plannerModel ?? "gemini-flash-latest",
      {
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 400, thinkingConfig: { thinkingBudget: 128 } },
      },
      req.signal,
    );
    const parsed = JSON.parse(out.text) as FreeformDiagram;
    return { diagram: { nodes: parsed.nodes ?? [], edges: parsed.edges ?? [] }, usage: out.usage };
  }

  private async call(model: string, body: unknown, signal: AbortSignal): Promise<{ text: string; usage: LlmUsage }> {
    const res = await this.f(`${BASE}/models/${model}:generateContent?key=${this.o.apiKey}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) throw new Error(`gemini ${res.status}`);
    const json = (await res.json()) as GeminiResponse;
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    const u = json.usageMetadata ?? {};
    return {
      text,
      usage: { inputTokens: u.promptTokenCount ?? 0, outputTokens: u.candidatesTokenCount ?? 0, cachedInputTokens: u.cachedContentTokenCount ?? 0 },
    };
  }
}

/** Groq (gpt-oss-20b) as the alternative gate. OpenAI-compatible; prompt prefix caching is automatic. */
export class GroqProvider implements LlmProvider {
  readonly name = "groq";
  private readonly f: typeof fetch;
  constructor(private readonly apiKey: string, private readonly model = "openai/gpt-oss-20b", fetchFn?: typeof fetch) {
    this.f = fetchFn ?? fetch;
  }

  async gate(req: GateRequest) {
    const res = await this.f("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model: this.model,
        messages: [
          { role: "system", content: req.systemPrompt },
          { role: "user", content: gateUserPrompt(req.input) },
        ],
        response_format: { type: "json_object" },
        reasoning_effort: "low",
        temperature: 0,
        max_completion_tokens: 96,
      }),
      signal: req.signal,
    });
    if (!res.ok) throw new Error(`groq ${res.status}`);
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
    };
    return {
      text: json.choices?.[0]?.message?.content ?? "",
      usage: {
        inputTokens: json.usage?.prompt_tokens ?? 0,
        outputTokens: json.usage?.completion_tokens ?? 0,
        cachedInputTokens: json.usage?.prompt_tokens_details?.cached_tokens ?? 0,
      },
    };
  }

  async planFreeform(): Promise<{ diagram: FreeformDiagram; usage: LlmUsage }> {
    throw new Error("groq is gate-only; the planner uses Gemini");
  }
}
