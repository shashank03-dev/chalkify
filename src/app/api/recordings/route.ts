import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { listRecordings } from "@/server/recordings";

export const runtime = "nodejs";

export const GET = gated(() => app().gate, null, (_req, who) => listRecordings(who, { db: app().db }));
