import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { listTalks } from "@/server/talks";

export const runtime = "nodejs";

export const GET = gated(() => app().gate, null, (_req, who) => listTalks(who, { db: app().db }));
