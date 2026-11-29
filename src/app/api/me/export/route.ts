import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { exportHandler } from "@/server/me";

export const runtime = "nodejs";

export const GET = gated(() => app().gate, null, (_req, who) => exportHandler(who, { db: app().db }));
