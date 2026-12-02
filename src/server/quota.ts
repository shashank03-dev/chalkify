// Daily limits per person, so one account can't run up the AI, voice or search bill. Counted in Postgres (one
// atomic upsert per call), so they hold across every serverless instance. The day is the UTC date.
import { sql } from "drizzle-orm";
import type { Db } from "./db/client";
import { usage } from "./db/schema";
import { intFrom } from "./env";

/** What is counted. Each has a daily limit, changeable with LIMIT_<NAME>_PER_DAY. */
export const METERED = {
  // About one call per sentence: a full day of talks is well under this.
  decide: 3000,
  // One per voice connection (a talk reconnects a few times at most).
  asr: 120,
  research: 200,
  understand: 60,
  revise: 300,
  // One per "run it" on a code drawing.
  trace: 300,
} as const;

export type Metered = keyof typeof METERED;

export function limitsFrom(env: Record<string, string | undefined>): Record<Metered, number> {
  const out = {} as Record<Metered, number>;
  for (const k of Object.keys(METERED) as Metered[]) out[k] = intFrom(env[`LIMIT_${k.toUpperCase()}_PER_DAY`], METERED[k]);
  return out;
}

export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export class Quota {
  constructor(private readonly db: Db, private readonly limits: Record<Metered, number>, private readonly now: () => number = Date.now) {}

  /** Counts one call. False when today's limit was already reached (and it is not counted). */
  async take(userId: string, what: Metered): Promise<boolean> {
    const rows = await this.db.insert(usage).values({ userId, day: dayOf(this.now()), what, n: 1 })
      .onConflictDoUpdate({ target: [usage.userId, usage.day, usage.what], set: { n: sql`${usage.n} + 1` }, setWhere: sql`${usage.n} < ${this.limits[what]}` })
      .returning({ n: usage.n });
    return rows.length > 0;
  }

  /** Gives back one call taken today (it failed, or was free): never below zero. */
  async giveBack(userId: string, what: Metered): Promise<void> {
    await this.db.update(usage).set({ n: sql`greatest(${usage.n} - 1, 0)` })
      .where(sql`${usage.userId} = ${userId} and ${usage.day} = ${dayOf(this.now())} and ${usage.what} = ${what}`);
  }

  /** Today's counts and limits, for the account page. */
  async today(userId: string): Promise<Record<Metered, { used: number; limit: number }>> {
    const rows = await this.db.select().from(usage).where(sql`${usage.userId} = ${userId} and ${usage.day} = ${dayOf(this.now())}`);
    const out = {} as Record<Metered, { used: number; limit: number }>;
    for (const k of Object.keys(METERED) as Metered[]) out[k] = { used: rows.find((r) => r.what === k)?.n ?? 0, limit: this.limits[k] };
    return out;
  }
}
