import { app } from "@/server/app";
import { getDoc, putDoc, storageLimit } from "@/server/doc";
import { gated } from "@/server/gate";

export const runtime = "nodejs";

// One talk's board (/api/board/doc/<talk>): its own file in the account.
export const GET = gated(() => app().gate, null, (req, who) => getDoc(req, who, { db: app().db, store: app().store }));
export const PUT = gated(() => app().gate, null, (req, who) => putDoc(req, who, { db: app().db, store: app().store, limit: storageLimit(process.env) }));
