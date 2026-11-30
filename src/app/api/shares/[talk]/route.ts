import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { shareHandler } from "@/server/shares";

export const runtime = "nodejs";

// A talk's share link (signed in, the owner only): read it, make it, stop it.
const handle = gated(() => app().gate, null, (req, who) => shareHandler(req, who, { db: app().db }));
export const GET = handle;
export const POST = handle;
export const DELETE = handle;
