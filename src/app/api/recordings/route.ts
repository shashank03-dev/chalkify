import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { listRecordings } from "@/server/recordings";

export const runtime = "nodejs";

export const GET = gated(() => app().gate, null, (req, who) => listRecordings(who, { db: app().db }, new URL(req.url).searchParams.get("talk")));
