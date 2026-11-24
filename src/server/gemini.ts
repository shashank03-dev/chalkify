// Gemini call for the draw decision (server only: the key never reaches the browser).
// Measured 2026-11-24 with the real prompt: each lite model answers ~3 of 4 calls (1.2–1.6 s typical),
// the rest are 503 "high demand" or hang past 15 s, and the two models fail independently. So each round
// starts the primary, hedges to the second model when the primary fails or is slow, and the first
// valid answer wins. Two rounds at most.
import { parseDecision } from "@/board/decision";
import { systemPrompt, userPrompt } from "@/board/prompt";
import type { DecideContext, DecideResult } from "@/board/types";

export const MODELS = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest"] as const;
export const GEMINI = { timeoutMs: 6000, hedgeMs: 2500, rounds: 2 } as const;
const BASE = "https://generativelanguage.googleapis.com/v1beta";

export interface GeminiOptions {
  apiKey: string;
  /** Overrides the primary model; the second model stays as the hedge. */
  model?: string;
  fetchFn?: typeof fetch;
  now?: () => number;
}

type Attempt = { kind: "ok"; text: string } | { kind: "busy" } | { kind: "fail" } | { kind: "quota" };

async function attempt(ctx: DecideContext, model: string, o: { apiKey: string; fetchFn: typeof fetch }, signal: AbortSignal): Promise<Attempt> {
  try {
    const res = await o.fetchFn(`${BASE}/models/${model}:generateContent?key=${encodeURIComponent(o.apiKey)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt() }] },
        contents: [{ role: "user", parts: [{ text: userPrompt(ctx) }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0, maxOutputTokens: 600, thinkingConfig: { thinkingLevel: "minimal" } },
      }),
    });
    // A used-up daily quota does not come back in seconds: say so instead of retrying as if busy.
    if (res.status === 429) return /per ?day/i.test(await res.text().catch(() => "")) ? { kind: "quota" } : { kind: "busy" };
    if (res.status >= 500) return { kind: "busy" };
    if (!res.ok) return { kind: "fail" };
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    return text ? { kind: "ok", text } : { kind: "busy" };
  } catch {
    return { kind: "busy" }; // timeout, abort or network error
  }
}

/** One round: primary now, the hedge model on primary failure or after GEMINI.hedgeMs. First "ok" wins. */
function round(ctx: DecideContext, models: string[], o: { apiKey: string; fetchFn: typeof fetch }): Promise<Attempt> {
  return new Promise((resolve) => {
    const ctrls: AbortController[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    let next = 0, pending = 0, settled = false, sawBusy = false, sawQuota = false;
    const finish = (a: Attempt) => {
      settled = true;
      for (const t of timers) clearTimeout(t);
      for (const c of ctrls) c.abort();
      resolve(a);
    };
    const launch = () => {
      if (settled || next >= models.length) return;
      const model = models[next++]!;
      const c = new AbortController();
      ctrls.push(c);
      timers.push(setTimeout(() => c.abort(), GEMINI.timeoutMs));
      pending++;
      void attempt(ctx, model, o, c.signal).then((a) => {
        pending--;
        if (settled) return;
        if (a.kind === "ok") return finish(a);
        if (a.kind === "busy") sawBusy = true;
        if (a.kind === "quota") sawQuota = true;
        if (next < models.length) launch(); // failed fast: hedge right away
        else if (pending === 0) finish(sawBusy ? { kind: "busy" } : sawQuota ? { kind: "quota" } : { kind: "fail" });
      });
    };
    launch();
    timers.push(setTimeout(launch, GEMINI.hedgeMs));
  });
}

export async function decideWithGemini(ctx: DecideContext, o: GeminiOptions): Promise<DecideResult> {
  const now = o.now ?? Date.now;
  const models = [...new Set([o.model || MODELS[0], MODELS[1]])];
  const opts = { apiKey: o.apiKey, fetchFn: o.fetchFn ?? fetch };
  const t0 = now();
  let a: Attempt = { kind: "busy" };
  for (let r = 0; r < GEMINI.rounds && a.kind === "busy"; r++) a = await round(ctx, models, opts);
  if (a.kind === "ok") return { ok: true, decision: parseDecision(a.text, ctx.board), ms: now() - t0 };
  return { ok: false, error: a.kind === "busy" ? "busy" : a.kind === "quota" ? "quota" : "failed" };
}
