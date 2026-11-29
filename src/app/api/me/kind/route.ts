import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { kindHandler } from "@/server/me";

export const runtime = "nodejs";

export const POST = gated(() => app().gate, null, (req, who) => kindHandler(req, who, { db: app().db }));
