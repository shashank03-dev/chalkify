// A person's board document (every board page), kept in their account so it opens on any device. The file is the
// tldraw document gzipped by the browser; the row holds its version (up by one each save), size and which device
// saved it last. Storage per person is capped (board plus recordings).
import { eq, sql } from "drizzle-orm";
import type { SignedIn } from "./auth";
import type { Db } from "./db/client";
import { doc, recording } from "./db/schema";
import { intFrom } from "./env";
import { userPrefix, type FileStore } from "./storage";

/** A gzipped board at most (Vercel takes request bodies up to 4.5 MB). */
export const DOC_BYTES = 4_000_000;
export const docKey = (userId: string) => `${userPrefix(userId)}board.json.gz`;

/** Everything a person may keep in storage, in bytes (STORAGE_LIMIT_MB, default 250 MB). */
export const storageLimit = (env: Record<string, string | undefined>) => intFrom(env.STORAGE_LIMIT_MB, 250) * 1_000_000;

export interface DocDeps { db: Db; store: FileStore | null; limit: number }

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** Bytes a person keeps in storage now: their board and every recording. */
export async function storageUsed(db: Db, userId: string): Promise<number> {
  const [d] = await db.select({ n: doc.bytes }).from(doc).where(eq(doc.userId, userId));
  const [r] = await db.select({ n: sql<number>`coalesce(sum(${recording.bytes}), 0)::bigint` }).from(recording).where(eq(recording.userId, userId));
  return (d?.n ?? 0) + Number(r!.n);
}

/** GET /api/board/doc: the gzipped board with its version (x-doc-version), or 204 when none is saved yet. */
export async function getDoc(who: SignedIn, d: Pick<DocDeps, "db" | "store">): Promise<Response> {
  if (!d.store) return json(503, { error: "storage_not_configured" });
  const none = () => new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  const [row] = await d.db.select().from(doc).where(eq(doc.userId, who.id));
  if (!row) return none();
  const bytes = await d.store.get(docKey(who.id));
  if (!bytes) return none();
  return new Response(bytes as BodyInit, { status: 200, headers: { "content-type": "application/gzip", "cache-control": "no-store", "x-doc-version": String(row.version), "x-doc-device": row.device } });
}

const isGzip = (b: Uint8Array) => b.length >= 18 && b[0] === 0x1f && b[1] === 0x8b;

/** PUT /api/board/doc (body: the gzipped board; x-doc-device: which device): saves it, answers the new version. */
export async function putDoc(req: Request, who: SignedIn, d: DocDeps): Promise<Response> {
  if (!d.store) return json(503, { error: "storage_not_configured" });
  if (Number(req.headers.get("content-length") ?? 0) > DOC_BYTES) return json(413, { error: "too_large", max: DOC_BYTES });
  const body = new Uint8Array(await req.arrayBuffer().catch(() => new ArrayBuffer(0)));
  if (body.length > DOC_BYTES) return json(413, { error: "too_large", max: DOC_BYTES });
  if (!isGzip(body)) return json(400, { error: "bad_request" });
  const device = (req.headers.get("x-doc-device") ?? "").slice(0, 64) || "unknown";
  const [old] = await d.db.select().from(doc).where(eq(doc.userId, who.id));
  if ((await storageUsed(d.db, who.id)) - (old?.bytes ?? 0) + body.length > d.limit) return json(507, { error: "storage_full", limit: d.limit });
  await d.store.put(docKey(who.id), body, "application/gzip");
  const [row] = await d.db.insert(doc).values({ userId: who.id, version: 1, bytes: body.length, device, updatedAt: new Date() })
    .onConflictDoUpdate({ target: doc.userId, set: { version: sql`${doc.version} + 1`, bytes: body.length, device, updatedAt: new Date() } })
    .returning({ version: doc.version });
  return json(200, { version: row!.version });
}
