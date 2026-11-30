import { app } from "@/server/app";
import { RateLimiter } from "@/server/guard";
import { NOINDEX, publicHandler } from "@/server/shares";

export const runtime = "nodejs";

// What a share link shows (no sign-in): only through the link's token, read-only. A long recording is many small
// chunks, so the per-address limit is generous; it is per server instance, a brake on scraping, not a quota.
const limiter = new RateLimiter(1200);

export async function GET(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!limiter.take(ip)) return Response.json({ error: "rate_limited" }, { status: 429, headers: { "cache-control": "no-store", ...NOINDEX } });
  return publicHandler(req, { db: app().db, store: app().store });
}
