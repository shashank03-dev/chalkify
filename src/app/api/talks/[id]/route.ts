import { app } from "@/server/app";
import { gated } from "@/server/gate";
import { deleteTalk, getTalk, putTalk } from "@/server/talks";

export const runtime = "nodejs";

export const GET = gated(() => app().gate, null, (req, who) => getTalk(req, who, { db: app().db }));
export const PUT = gated(() => app().gate, null, (req, who) => putTalk(req, who, { db: app().db }));
export const DELETE = gated(() => app().gate, null, (req, who) => deleteTalk(req, who, { db: app().db, store: app().store }));
