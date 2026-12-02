import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { RateLimiter } from "@/server/guard";
import { type Env, GUARD, traceHandler } from "@/server/handlers";
import { sharedPool } from "@/server/shared";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);
const pool = sharedPool(process.env as Env); // the decide route's pool: runs count against the same lanes

// Signed-in only, within today's limit (src/server/gate.ts).
export const POST = gated(() => app().gate, "trace", (req) => traceHandler(req, { fetchFn: fetch, limiter, pool }));
