// /api/recordings/<talk> (its header) and /api/recordings/<talk>/<seg>/<seq> (one chunk).
import { app } from "@/server/app";
import { storageLimit } from "@/server/doc";
import { gated } from "@/server/gate";
import { deleteRecording, getRecording, pathOf, putChunk, putHeader } from "@/server/recordings";

export const runtime = "nodejs";

const deps = () => ({ db: app().db, store: app().store, limit: storageLimit(process.env) });

export const GET = gated(() => app().gate, null, (req, who) => getRecording(req, who, deps()));
export const PUT = gated(() => app().gate, null, (req, who) => (pathOf(req)?.seg === undefined ? putHeader(req, who, deps()) : putChunk(req, who, deps())));
export const DELETE = gated(() => app().gate, null, (req, who) => deleteRecording(req, who, deps()));
