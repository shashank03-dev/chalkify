import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { appendFile, mkdir } from "node:fs/promises";
import { RateLimiter } from "@/server/guard";
import { type DecideLogEntry, type Env, GUARD, decideHandler } from "@/server/handlers";
import { sharedPool } from "@/server/shared";
import { PackStore } from "@/server/packs";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);
// One pool per server process: its per-lane minute/day counters must outlive a request.
const pool = sharedPool(process.env as Env);
const packs = new PackStore();

// Dev only: every decision appended to logs/decide.jsonl (gitignored; no keys in it). Never in production.
const log = process.env.NODE_ENV === "production" ? undefined : (e: DecideLogEntry) => {
  void mkdir("logs", { recursive: true }).then(() => appendFile("logs/decide.jsonl", JSON.stringify(e) + "\n")).catch(() => undefined);
};

// Signed-in only, within today's limit (src/server/gate.ts).
export const POST = gated(() => app().gate, "decide", (req) => decideHandler(req, { env: process.env as Env, fetchFn: fetch, limiter, pool, packs, log }));
