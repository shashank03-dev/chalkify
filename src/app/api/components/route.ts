import { app } from "@/server/app";
import { listComponents } from "@/server/components";
import { gated } from "@/server/gate";

export const runtime = "nodejs";

export const GET = gated(() => app().gate, null, (_req, who) => listComponents(who, { db: app().db }));
