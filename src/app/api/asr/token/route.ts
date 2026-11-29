import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { RateLimiter } from "@/server/guard";
import { type Env, GUARD, tokenHandler } from "@/server/handlers";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);

// Signed-in only, within today's limit (src/server/gate.ts).
export const POST = gated(() => app().gate, "asr", (req) => tokenHandler(req, { env: process.env as Env, fetchFn: fetch, limiter }));
