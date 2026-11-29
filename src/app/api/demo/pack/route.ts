import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { RateLimiter } from "@/server/guard";
import { GUARD, packHandler } from "@/server/handlers";
import { PackStore } from "@/server/packs";

export const runtime = "nodejs";
const limiter = new RateLimiter(GUARD.limitPerMin);
const packs = new PackStore();

// Signed-in only (src/server/gate.ts).
export const GET = gated(() => app().gate, null, (req) => packHandler(req, { limiter, packs }));
