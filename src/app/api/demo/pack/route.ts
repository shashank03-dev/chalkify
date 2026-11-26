import { RateLimiter } from "@/server/guard";
import { GUARD, packHandler } from "@/server/handlers";
import { PackStore } from "@/server/packs";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);
const packs = new PackStore();

export function GET(req: Request) {
  return packHandler(req, { limiter, packs });
}
