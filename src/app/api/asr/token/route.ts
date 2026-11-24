import { RateLimiter } from "@/server/guard";
import { type Env, GUARD, tokenHandler } from "@/server/handlers";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);

export function POST(req: Request) {
  return tokenHandler(req, { env: process.env as Env, fetchFn: fetch, limiter });
}
