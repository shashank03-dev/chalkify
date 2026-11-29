import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { RateLimiter } from "@/server/guard";
import { GUARD } from "@/server/handlers";
import { inlinePackHandler } from "@/server/setup";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);

// Signed-in only (src/server/gate.ts).
export const POST = gated(() => app().gate, null, (req) => inlinePackHandler(req, { limiter }));
