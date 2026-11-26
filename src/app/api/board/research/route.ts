import { RateLimiter } from "@/server/guard";
import { type Env, GUARD, NotesCache, researchHandler } from "@/server/handlers";
import { sharedPool } from "@/server/shared";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);
const pool = sharedPool(process.env as Env); // the decide route's pool: research calls count against the same lanes
const cache = new NotesCache();

export function POST(req: Request) {
  return researchHandler(req, { env: process.env as Env, fetchFn: fetch, limiter, pool, cache });
}
