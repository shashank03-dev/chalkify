import { RateLimiter } from "@/server/guard";
import { type Env, GUARD, decideHandler } from "@/server/handlers";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);

export function POST(req: Request) {
  return decideHandler(req, { env: process.env as Env, fetchFn: fetch, limiter });
}
