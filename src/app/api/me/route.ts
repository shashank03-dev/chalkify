import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { meHandler } from "@/server/me";

export const runtime = "nodejs";

export const GET = gated(() => app().gate, null, (_req, who) => meHandler(who, { db: app().db, quota: app().quota }));
