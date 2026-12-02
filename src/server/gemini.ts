// Gemini call for the board AI (server only: keys never reach the browser). The answer is tool calls (agent.ts),
// checked into a Plan (plan.ts).
// Measured 2026-11-24 with the real prompt: a lite model answers ~3 of 4 calls (1–1.6 s typical); the rest are 503
// "high demand" or hang, and models/keys fail independently. So each decision starts on the best lane of the pool,
// hedges to another lane (different model, then different key) when the first fails or runs past that lane's p90,
// and the first valid answer wins. Losers are cancelled. See pool.ts for the per-lane limits.
import { byAddressee, namesBoard, parsePlan } from "@/board/plan";
import { BRAND } from "@/config/brand";
import { fitPlan, heardWith, type DemoPack } from "@/demo/pack";
import type { DecideContext, DecideResult } from "@/board/types";
import { askAgent } from "./agent";
import type { Lane, Outcome, Pool } from "./pool";

/** Per call timeout (an answer may take two turns), lanes tried per decision, and the cap on the whole decision. */
export const GEMINI = { timeoutMs: 5000, maxAttempts: 4, deadlineMs: 7000 } as const;
/** The earlier JSON-mode settings, kept only for the JSON decision eval (tests/eval/decide.eval.ts). */
export const GENERATION = { responseMimeType: "application/json", temperature: 0, maxOutputTokens: 600, thinkingConfig: { thinkingLevel: "minimal" } } as const;
/** `raw`: the model's tool calls before checking (for the dev decision log). */
/** One lane's try at a decision: which lane, how it ended, how long it took (for the dev log). */
export interface Try { lane: string; kind: Outcome | "cancelled"; ms: number }
export type PoolResult = (Extract<DecideResult, { ok: true }> & { via: string; raw: string; tries?: Try[] }) | (Extract<DecideResult, { ok: false }> & { tries?: Try[] });

type Attempt = { kind: "ok"; calls: Parameters<typeof parsePlan>[0] } | { kind: Exclude<Outcome, "ok"> };

async function attempt(ctx: DecideContext, lane: Lane, pool: Pool, fetchFn: typeof fetch, signal: AbortSignal, brief?: string): Promise<Attempt> {
  const a = await askAgent(ctx, lane, fetchFn, signal, () => pool.start(lane), brief); // a second call is a second request
  return a.ok ? { kind: "ok", calls: a.calls } : { kind: a.kind };
}

/** The model's calls as a checked plan; in a demo, aliases count as the real names and parts become the prepared ones. */
export function toPlan(calls: Parameters<typeof parsePlan>[0], ctx: DecideContext, pack?: DemoPack) {
  // OLDER drawings are numbered before BOARD (agentUserPrompt), so the refs resolve against both, in that order.
  const parsed = parsePlan(calls, [...(ctx.older ?? []), ...ctx.board], { text: pack ? heardWith(ctx.recent, pack) : ctx.recent, unfinished: ctx.unfinished }, ctx.roadmap?.map((r) => r.id), ctx.ink);
  const plan = byAddressee(parsed, namesBoard(ctx.fresh, BRAND.name));
  return pack ? fitPlan(plan, pack, ctx.recent, ctx.board, ctx.fresh) : plan;
}

/**
 * `o.demo`: the board runs a demo: its pack's brief goes to the model, aliases count as the real names, and the
 * plan's parts are made the prepared ones (fitPlan).
 */
export async function decideWithPool(ctx: DecideContext, pool: Pool, o: { fetchFn?: typeof fetch; now?: () => number; demo?: { pack: DemoPack; brief: string } } = {}): Promise<PoolResult> {
  const now = o.now ?? Date.now;
  const fetchFn = o.fetchFn ?? fetch;
  const t0 = now();
  return new Promise((resolve) => {
    const tried: Lane[] = [];
    const ctrls: AbortController[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    let pending = 0, settled = false, sawRetryable = false;
    const tries: Try[] = [];
    const finish = (r: PoolResult) => {
      settled = true;
      // Lanes still running when it ended (another lane won, or the deadline came) are cancelled.
      for (const l of tried) if (!tries.some((x) => x.lane === l.id)) tries.push({ lane: l.id, kind: "cancelled", ms: now() - t0 });
      r.tries = tries;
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
      void attempt(ctx, lane, pool, fetchFn, c.signal, o.demo?.brief).then((a) => {
        pending--;
        if (settled) return; // cancelled because another lane won: says nothing about this lane
        pool.report(lane, a.kind, now() - started);
        tries.push({ lane: lane.id, kind: a.kind, ms: now() - started });
        if (a.kind === "ok") return finish({ ok: true, plan: toPlan(a.calls, ctx, o.demo?.pack), ms: now() - t0, via: lane.id, raw: JSON.stringify(a.calls) });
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
