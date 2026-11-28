import { RateLimiter } from "@/server/guard";
import { GUARD } from "@/server/handlers";
import { inlinePackHandler } from "@/server/setup";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);

export function POST(req: Request) {
  return inlinePackHandler(req, { limiter });
}
