// Rate limiting + lockout for login, reset and join-code endpoints (spec 5).

export interface CounterStore {
  /** Increments the counter for key within a fixed window; returns the new count. */
  hit(key: string, windowMs: number, now: number): Promise<number>;
  get(key: string, now: number): Promise<number>;
  reset(key: string): Promise<void>;
  setUntil(key: string, until: number): Promise<void>;
  getUntil(key: string): Promise<number | null>;
}

export class MemoryCounterStore implements CounterStore {
  private c = new Map<string, { n: number; exp: number }>();
  private u = new Map<string, number>();
  async hit(key: string, windowMs: number, now: number) {
    const e = this.c.get(key);
    if (!e || e.exp <= now) {
      this.c.set(key, { n: 1, exp: now + windowMs });
      return 1;
    }
    e.n += 1;
    return e.n;
  }
  async get(key: string, now: number) {
    const e = this.c.get(key);
    return !e || e.exp <= now ? 0 : e.n;
  }
  async reset(key: string) {
    this.c.delete(key);
    this.u.delete(key);
  }
  async setUntil(key: string, until: number) {
    this.u.set(key, until);
  }
  async getUntil(key: string) {
    return this.u.get(key) ?? null;
  }
}

export const LIMITS = {
  loginPerIpPerMin: 20,
  resetPerIpPerHour: 5,
  joinPerIpPerMin: 10,
  failuresBeforeLock: 5,
  lockMs: 15 * 60_000,
  failureWindowMs: 15 * 60_000,
} as const;

export class RateLimiter {
  constructor(private readonly store: CounterStore, private readonly now: () => number = Date.now) {}

  /** true = allowed */
  async allow(bucket: string, limit: number, windowMs: number): Promise<boolean> {
    return (await this.store.hit(`rl:${bucket}`, windowMs, this.now())) <= limit;
  }

  async lockedUntil(account: string): Promise<number | null> {
    const until = await this.store.getUntil(`lock:${account}`);
    return until !== null && until > this.now() ? until : null;
  }

  /** Records a failed attempt; locks the account after N failures, doubling for repeat lockouts. */
  async fail(account: string): Promise<{ locked: boolean }> {
    const n = await this.store.hit(`fail:${account}`, LIMITS.failureWindowMs, this.now());
    if (n >= LIMITS.failuresBeforeLock) {
      const strikes = await this.store.hit(`strikes:${account}`, 24 * 3600_000, this.now());
      await this.store.setUntil(`lock:${account}`, this.now() + LIMITS.lockMs * 2 ** Math.min(strikes - 1, 4));
      await this.store.reset(`fail:${account}`);
      return { locked: true };
    }
    return { locked: false };
  }

  async succeed(account: string) {
    await this.store.reset(`fail:${account}`);
  }
}
