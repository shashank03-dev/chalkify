import type { ProviderKind } from "./providers";

// Pool of model "lanes" (one API key x one model) with our own rate limiting, so calls spread over every key and
// model and we stop before Google says no instead of after.
// - Free quota is counted per Google Cloud project and per model: keys from the same project share it, so only keys
//   from different projects add capacity. Our counters can't see that sharing; a real 429 still parks the lane.
// - Per lane: requests in the last minute (POOL.rpm), requests today (POOL.rpd, Pacific day like Google), a
//   cool-down after busy/hang that doubles on repeats, a "spent until tomorrow" flag on a daily-quota 429, and
//   recent latencies that set when the hedge fires.
// - State is in memory, so per server process. Several instances would need a shared store (e.g. Redis).

export const POOL = {
  /** Kept just under the free tier (15 RPM, 500 RPD per model per project) so we rarely see a 429. */
  rpm: 14,
  rpd: 480,
  coolMs: 30_000,
  coolMaxMs: 5 * 60_000,
  /** A minute-limit 429 (not daily) parks the lane for this long. */
  minuteCoolMs: 60_000,
  /** Hedge fires at the lane's p90 latency, clamped; before any samples it uses hedgeDefaultMs. */
  hedgeMinMs: 800,
  hedgeMaxMs: 2500,
  hedgeDefaultMs: 1800,
  latSamples: 20,
} as const;

/** Models tried in order (rank). Gemma 4 is left out: ~15 s per answer on the free tier (measured 2026-11-24). */
export const MODELS = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.1-flash-lite"] as const;

export interface Lane {
  /** Safe to log: key index + model, never the key. */
  id: string;
  key: string;
  keyIx: number;
  model: string;
  rank: number;
  /** Which API the lane speaks (providers.ts); none = Gemini. */
  provider?: ProviderKind;
  /** An OpenAI-compatible API's root (".../v1"). */
  baseUrl?: string;
  /** This lane's own request limits; none = Gemini's free tier (POOL.rpm, POOL.rpd). */
  rpm?: number;
  rpd?: number;
}

export type Outcome = "ok" | "busy" | "quota_day" | "quota_minute" | "dead";

interface State {
  minute: number[];
  day: string;
  dayCount: number;
  spentDay: string | null;
  coolUntil: number;
  fails: number;
  lat: number[];
  lastUsed: number;
}

/** Google's daily quota resets at midnight Pacific time. */
export const pacificDay = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(t);

export class Pool {
  private states = new Map<string, State>();

  constructor(readonly lanes: Lane[], private readonly now: () => number = Date.now) {
    for (const l of lanes) this.states.set(l.id, { minute: [], day: "", dayCount: 0, spentDay: null, coolUntil: 0, fails: 0, lat: [], lastUsed: 0 });
  }

  private state(l: Lane): State {
    const s = this.states.get(l.id)!;
    const t = this.now();
    const day = pacificDay(t);
    if (s.day !== day) Object.assign(s, { day, dayCount: 0 });
    s.minute = s.minute.filter((x) => t - x < 60_000);
    return s;
  }

  private usable(l: Lane): boolean {
    const s = this.state(l);
    return s.spentDay !== s.day && s.coolUntil <= this.now() && s.minute.length < (l.rpm ?? POOL.rpm) && s.dayCount < (l.rpd ?? POOL.rpd);
  }

  /**
   * Next lane to try, skipping lanes already used for this request. Prefers a model not tried yet (a hedge on the
   * same model tends to fail the same way), then the better model, then a key not tried yet, then the key with
   * the most quota left today, then the least recently used.
   */
  pick(tried: Lane[] = []): Lane | null {
    const ids = new Set(tried.map((l) => l.id));
    const models = new Set(tried.map((l) => l.model));
    const keys = new Set(tried.map((l) => l.keyIx));
    const free = this.lanes.filter((l) => !ids.has(l.id) && this.usable(l));
    const score = (l: Lane): number[] => {
      const s = this.state(l);
      return [models.has(l.model) ? 1 : 0, l.rank, keys.has(l.keyIx) ? 1 : 0, s.dayCount, s.lastUsed];
    };
    free.sort((a, b) => {
      const x = score(a), y = score(b);
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
      return 0;
    });
    return free[0] ?? null;
  }

  /** Counts a request against the lane's minute and day budgets. */
  start(l: Lane): void {
    const s = this.state(l);
    const t = this.now();
    s.minute.push(t);
    s.dayCount++;
    s.lastUsed = t;
  }

  report(l: Lane, o: Outcome, ms = 0): void {
    const s = this.state(l);
    const t = this.now();
    if (o === "ok") {
      s.fails = 0;
      s.lat = [...s.lat, ms].slice(-POOL.latSamples);
    } else if (o === "busy") {
      s.fails++;
      s.coolUntil = t + Math.min(POOL.coolMs * 2 ** (s.fails - 1), POOL.coolMaxMs);
    } else if (o === "quota_day") s.spentDay = s.day;
    else if (o === "quota_minute") s.coolUntil = t + POOL.minuteCoolMs;
    else s.coolUntil = t + POOL.coolMaxMs; // bad key or request: don't hammer it
  }

  /** When to start the hedge for a call on this lane. */
  hedgeMs(l: Lane): number {
    const lat = [...this.state(l).lat].sort((a, b) => a - b);
    if (lat.length < 3) return POOL.hedgeDefaultMs;
    const p90 = lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.9))]!;
    return Math.max(POOL.hedgeMinMs, Math.min(POOL.hedgeMaxMs, p90));
  }

  /** True when every lane has used up today's quota (nothing will come back for hours). */
  allSpent(): boolean {
    return this.lanes.every((l) => {
      const s = this.state(l);
      return s.spentDay === s.day || s.dayCount >= (l.rpd ?? POOL.rpd);
    });
  }
}

/** The keys and model settings lanesFromEnv reads (all optional; a provider is on when its key is set). */
export interface LaneEnv {
  GEMINI_API_KEYS?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_MODELS?: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODELS?: string;
  OPENAI_BASE_URL?: string;
  GROQ_API_KEY?: string;
  GROQ_MODELS?: string;
  OPENROUTER_API_KEY?: string;
  OPENROUTER_MODELS?: string;
  OLLAMA_URL?: string;
  OLLAMA_MODELS?: string;
  /** Which providers go first, comma separated (default: openai, gemini, anthropic, groq, openrouter, ollama). */
  LLM_ORDER?: string;
  /** Requests a minute and a day for every non-Gemini lane (default 120 and 20000: paid tiers). */
  LLM_RPM?: string;
  LLM_RPD?: string;
}

type Source = { name: string; provider: ProviderKind; keys: string[]; models: string[]; baseUrl?: string; free?: boolean };

const list = (s: string | undefined) => [...new Set((s ?? "").split(",").map((x) => x.trim()).filter(Boolean))];
const num = (s: string | undefined, d: number) => (s && Number.isFinite(Number(s)) && Number(s) > 0 ? Number(s) : d);

/** Fast Claude by default (Claude Haiku 5.5): a board answer needs speed far more than depth. */
export const DEFAULT_CLAUDE = "claude-haiku-5-5";

/**
 * Builds every lane: one per key x model, for each provider whose key is set.
 * - Gemini: GEMINI_API_KEYS (comma separated) plus GEMINI_API_KEY; GEMINI_MODEL, if set, goes first. Free-tier limits.
 * - Claude: ANTHROPIC_API_KEY, ANTHROPIC_MODELS (default claude-haiku-5-5).
 * - OpenAI-compatible: OPENAI_API_KEY + OPENAI_MODELS (OPENAI_BASE_URL for any other compatible API), GROQ_API_KEY +
 *   GROQ_MODELS, OPENROUTER_API_KEY + OPENROUTER_MODELS, OLLAMA_MODELS (+ OLLAMA_URL; no key). Their model names change
 *   too often to guess, so these need their MODELS set.
 * Rank (which lane is tried first) follows LLM_ORDER, then the model order within the provider.
 */
export function lanesFromEnv(env: LaneEnv): Lane[] {
  const sources: Source[] = [
    { name: "gemini", provider: "gemini", keys: list([env.GEMINI_API_KEYS, env.GEMINI_API_KEY].filter(Boolean).join(",")), models: [...new Set([env.GEMINI_MODEL?.trim() || MODELS[0], ...MODELS])], free: true },
    { name: "anthropic", provider: "anthropic", keys: list(env.ANTHROPIC_API_KEY), models: list(env.ANTHROPIC_MODELS).length ? list(env.ANTHROPIC_MODELS) : [DEFAULT_CLAUDE] },
    { name: "groq", provider: "openai", keys: list(env.GROQ_API_KEY), models: list(env.GROQ_MODELS), baseUrl: "https://api.groq.com/openai/v1" },
    { name: "openai", provider: "openai", keys: list(env.OPENAI_API_KEY), models: list(env.OPENAI_MODELS), baseUrl: env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1" },
    { name: "openrouter", provider: "openai", keys: list(env.OPENROUTER_API_KEY), models: list(env.OPENROUTER_MODELS), baseUrl: "https://openrouter.ai/api/v1" },
    // Ollama needs no key: one keyless "key" when its models are named.
    { name: "ollama", provider: "openai", keys: list(env.OLLAMA_MODELS).length ? [""] : [], models: list(env.OLLAMA_MODELS), baseUrl: `${(env.OLLAMA_URL?.trim() || "http://127.0.0.1:11434").replace(/\/+$/, "").replace(/\/v1$/, "")}/v1` },
  ];
  // Default: the OpenAI-compatible endpoint first (DeepSeek Flash on Baseten: 0.9 s typical in the 2026-11 logs, against
  // 1.9 s for Gemini 3.5 Flash Lite), Gemini as the fallback. LLM_ORDER overrides it.
  const order = [...list(env.LLM_ORDER).map((x) => x.toLowerCase()), "openai", "gemini", "anthropic", "groq", "openrouter", "ollama"];
  sources.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  const rpm = num(env.LLM_RPM, 120), rpd = num(env.LLM_RPD, 20_000);
  const lanes: Lane[] = [];
  let keyBase = 0, rankBase = 0;
  for (const s of sources) {
    if (!s.keys.length || !s.models.length) continue;
    s.models.forEach((model, m) => s.keys.forEach((key, k) => {
      // Gemini keeps its old ids (k1/model) so lane logs read as before.
      const id = s.name === "gemini" ? `k${k + 1}/${model}` : `${s.name}${s.keys.length > 1 ? k + 1 : ""}/${model}`;
      lanes.push({ id, key, keyIx: keyBase + k, model, rank: rankBase + m, ...(s.provider !== "gemini" ? { provider: s.provider } : {}), ...(s.baseUrl ? { baseUrl: s.baseUrl } : {}), ...(s.free ? {} : { rpm, rpd }) });
    }));
    keyBase += s.keys.length;
    rankBase += s.models.length;
  }
  return lanes;
}
