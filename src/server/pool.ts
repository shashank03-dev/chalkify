// Pool of Gemini "lanes" (one API key x one model) with our own rate limiting, so calls spread over every key and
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
    return s.spentDay !== s.day && s.coolUntil <= this.now() && s.minute.length < POOL.rpm && s.dayCount < POOL.rpd;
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
      return s.spentDay === s.day || s.dayCount >= POOL.rpd;
    });
  }
}

/** Builds lanes from GEMINI_API_KEYS (comma separated) plus GEMINI_API_KEY; GEMINI_MODEL, if set, goes first. */
export function lanesFromEnv(env: { GEMINI_API_KEYS?: string; GEMINI_API_KEY?: string; GEMINI_MODEL?: string }): Lane[] {
  const keys = [...new Set([...(env.GEMINI_API_KEYS ?? "").split(","), env.GEMINI_API_KEY ?? ""].map((k) => k.trim()).filter(Boolean))];
  const models = [...new Set([env.GEMINI_MODEL?.trim() || MODELS[0], ...MODELS])];
  return models.flatMap((model, rank) => keys.map((key, keyIx) => ({ id: `k${keyIx + 1}/${model}`, key, keyIx, model, rank })));
}
