import { RateLimiter } from "@/server/guard";
import { type Env, GUARD } from "@/server/handlers";
import { reviseHandler } from "@/server/setup";
import { sharedPool } from "@/server/shared";

export const runtime = "nodejs";
// Each call can take a while (a whole draft): fewer per minute than the board's decide route.
const limiter = new RateLimiter(Math.floor(GUARD.limitPerMin / 4));
const pool = sharedPool(process.env as Env); // the decide route's pool: setup calls count against the same lanes

export function POST(req: Request) {
  return reviseHandler(req, { env: process.env as Env, fetchFn: fetch, limiter, pool });
}
