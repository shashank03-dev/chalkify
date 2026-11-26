import { appendFile, mkdir } from "node:fs/promises";
import { RateLimiter } from "@/server/guard";
import { type DecideLogEntry, type Env, GUARD, decideHandler } from "@/server/handlers";
import { Pool, lanesFromEnv } from "@/server/pool";
import { PackStore } from "@/server/packs";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);
// One pool per server process: its per-lane minute/day counters must outlive a request.
const pool = new Pool(lanesFromEnv(process.env as Env));
const packs = new PackStore();

// Dev only: every decision appended to logs/decide.jsonl (gitignored; no keys in it). Never in production.
const log = process.env.NODE_ENV === "production" ? undefined : (e: DecideLogEntry) => {
  void mkdir("logs", { recursive: true }).then(() => appendFile("logs/decide.jsonl", JSON.stringify(e) + "\n")).catch(() => undefined);
};

export function POST(req: Request) {
  return decideHandler(req, { env: process.env as Env, fetchFn: fetch, limiter, pool, packs, log });
}
