import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { RateLimiter } from "@/server/guard";
import { type Env, GUARD } from "@/server/handlers";
import { understandHandler } from "@/server/setup";
import { sharedPool } from "@/server/shared";

export const runtime = "nodejs";
// Each call reads their pages and asks the model twice at most: fewer per minute than the board's decide route.
const limiter = new RateLimiter(Math.floor(GUARD.limitPerMin / 4));
const pool = sharedPool(process.env as Env); // the decide route's pool: setup calls count against the same lanes

// Signed-in only, within today's limit (src/server/gate.ts).
export const POST = gated(() => app().gate, "understand", (req) => understandHandler(req, { env: process.env as Env, fetchFn: fetch, limiter, pool }));
