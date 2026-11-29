// /api/components/<id> (get, save, delete), /<id>/versions (earlier versions), /<id>/restore (bring one back).
import { app } from "@/server/app";
import { deleteComponent, getComponent, putComponent, restoreComponent } from "@/server/components";
import { gated } from "@/server/gate";

export const runtime = "nodejs";

const d = () => ({ db: app().db });
export const GET = gated(() => app().gate, null, (req, who) => getComponent(req, who, d()));
export const PUT = gated(() => app().gate, null, (req, who) => putComponent(req, who, d()));
export const POST = gated(() => app().gate, null, (req, who) => restoreComponent(req, who, d()));
export const DELETE = gated(() => app().gate, null, (req, who) => deleteComponent(req, who, d()));
