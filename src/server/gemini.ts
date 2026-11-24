// Gemini call for the draw decision (server only: keys never reach the browser).
// Measured 2026-11-24 with the real prompt: a lite model answers ~3 of 4 calls (1–1.6 s typical); the rest are 503
// "high demand" or hang, and models/keys fail independently. So each decision starts on the best lane of the pool,
// hedges to another lane (different model, then different key) when the first fails or runs past that lane's p90,
// and the first valid answer wins. Losers are cancelled. See pool.ts for the per-lane limits.
import { parseDecision } from "@/board/decision";
import { systemPrompt, userPrompt } from "@/board/prompt";
import type { DecideContext, DecideResult } from "@/board/types";
import type { Lane, Outcome, Pool } from "./pool";

/** Per call timeout, lanes tried per decision, and the cap on the whole decision. */
export const GEMINI = { timeoutMs: 4000, maxAttempts: 4, deadlineMs: 6000 } as const;
/** Generation settings, shared with the decision eval so it measures what production runs. */
export const GENERATION = { responseMimeType: "application/json", temperature: 0, maxOutputTokens: 600, thinkingConfig: { thinkingLevel: "minimal" } } as const;
const BASE = "https://generativelanguage.googleapis.com/v1beta";

export type PoolResult = (Extract<DecideResult, { ok: true }> & { via: string }) | Extract<DecideResult, { ok: false }>;

type Attempt = { kind: "ok"; text: string } | { kind: Exclude<Outcome, "ok"> };

async function attempt(ctx: DecideContext, lane: Lane, fetchFn: typeof fetch, signal: AbortSignal): Promise<Attempt> {
  try {
    const res = await fetchFn(`${BASE}/models/${lane.model}:generateContent`, {
      method: "POST",
      // Header, not ?key=: keeps keys out of URLs and logs.
      headers: { "content-type": "application/json", "x-goog-api-key": lane.key },
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt() }] },
        contents: [{ role: "user", parts: [{ text: userPrompt(ctx) }] }],
        generationConfig: GENERATION,
      }),
    });
    if (res.status === 429) return { kind: /per ?day/i.test(await res.text().catch(() => "")) ? "quota_day" : "quota_minute" };
    if (res.status >= 500) return { kind: "busy" };
    if (!res.ok) return { kind: "dead" }; // bad key, model or request: retrying won't help
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    JSON.parse(text); // empty or cut-off JSON counts against the lane; the next lane answers instead
    return { kind: "ok", text };
  } catch {
    return { kind: "busy" }; // timeout, network error or broken JSON
  }
}

export async function decideWithPool(ctx: DecideContext, pool: Pool, o: { fetchFn?: typeof fetch; now?: () => number } = {}): Promise<PoolResult> {
  const now = o.now ?? Date.now;
  const fetchFn = o.fetchFn ?? fetch;
  const t0 = now();
  return new Promise((resolve) => {
    const tried: Lane[] = [];
    const ctrls: AbortController[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    let pending = 0, settled = false, sawRetryable = false;
    const finish = (r: PoolResult) => {
      settled = true;
      for (const t of timers) clearTimeout(t);
      for (const c of ctrls) c.abort();
      resolve(r);
    };
    // Hours, not seconds, only when every lane is spent for the day; otherwise the session may retry soon.
    const fail = () => finish({ ok: false, error: pool.allSpent() ? "quota" : sawRetryable || tried.length === 0 ? "busy" : "failed" });
    const launch = (): boolean => {
      if (settled || tried.length >= GEMINI.maxAttempts) return false;
      const lane = pool.pick(tried);
      if (!lane) return false;
      tried.push(lane);
      pool.start(lane);
      pending++;
      const c = new AbortController();
      ctrls.push(c);
      timers.push(setTimeout(() => c.abort(), GEMINI.timeoutMs));
      const started = now();
      void attempt(ctx, lane, fetchFn, c.signal).then((a) => {
        pending--;
        if (settled) return; // cancelled because another lane won: says nothing about this lane
        pool.report(lane, a.kind, now() - started);
        if (a.kind === "ok") return finish({ ok: true, decision: parseDecision(a.text, ctx.board), ms: now() - t0, via: lane.id });
        if (a.kind !== "dead") sawRetryable = true;
        if (!launch() && pending === 0) fail(); // failed fast: hedge right away
      });
      return true;
    };
    if (!launch()) return fail();
    timers.push(setTimeout(launch, pool.hedgeMs(tried[0]!)));
    timers.push(setTimeout(() => {
      sawRetryable = true;
      fail();
    }, GEMINI.deadlineMs));
  });
}
