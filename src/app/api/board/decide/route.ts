import { RateLimiter } from "@/server/guard";
import { type Env, GUARD, decideHandler } from "@/server/handlers";
import { Pool, lanesFromEnv } from "@/server/pool";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);
// One pool per server process: its per-lane minute/day counters must outlive a request.
const pool = new Pool(lanesFromEnv(process.env as Env));

export function POST(req: Request) {
  return decideHandler(req, { env: process.env as Env, fetchFn: fetch, limiter, pool });
}
