// A talk's board document (every board page of that talk), kept in the account so it opens on any device. The file
// is the tldraw document gzipped by the browser; the row holds where the file is, its version (up by one each save),
// size and which device saved it last. Storage per person is capped (all their boards plus recordings).
import { and, eq, sql } from "drizzle-orm";
import type { SignedIn } from "./auth";
import type { Db } from "./db/client";
import { doc, recording } from "./db/schema";
import { intFrom } from "./env";
import { userPrefix, type FileStore } from "./storage";

/** A gzipped board at most (Vercel takes request bodies up to 4.5 MB). */
export const DOC_BYTES = 4_000_000;
/** Where a talk's board file goes (a board from before boards were per talk keeps its old file: see the row). */
export const docKey = (userId: string, talk: string) => `${userPrefix(userId)}board/${talk}.json.gz`;
const TALK = /^[A-Za-z0-9_-]{1,80}$/;
/** /api/board/doc/<talk>: the talk, or null when it doesn't read right. */
export function talkOfPath(req: Request): string | null {
  const t = decodeURIComponent(new URL(req.url).pathname.split("/").at(-1)!);
  return TALK.test(t) ? t : null;
}

/** Everything a person may keep in storage, in bytes (STORAGE_LIMIT_MB, default 250 MB). */
export const storageLimit = (env: Record<string, string | undefined>) => intFrom(env.STORAGE_LIMIT_MB, 250) * 1_000_000;

export interface DocDeps { db: Db; store: FileStore | null; limit: number }

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** Bytes a person keeps in storage now: every board and every recording. */
export async function storageUsed(db: Db, userId: string): Promise<number> {
  const [d] = await db.select({ n: sql<number>`coalesce(sum(${doc.bytes}), 0)::bigint` }).from(doc).where(eq(doc.userId, userId));
  const [r] = await db.select({ n: sql<number>`coalesce(sum(${recording.bytes}), 0)::bigint` }).from(recording).where(eq(recording.userId, userId));
  return Number(d!.n) + Number(r!.n);
}

/** GET /api/board/doc/<talk>: the talk's gzipped board with its version (x-doc-version), or 204 when none is saved yet. */
export async function getDoc(req: Request, who: SignedIn, d: Pick<DocDeps, "db" | "store">): Promise<Response> {
  if (!d.store) return json(503, { error: "storage_not_configured" });
  const talk = talkOfPath(req);
  if (!talk) return json(400, { error: "bad_talk" });
  const none = () => new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  const [row] = await d.db.select().from(doc).where(and(eq(doc.userId, who.id), eq(doc.talk, talk)));
  if (!row) return none();
  const bytes = await d.store.get(row.file);
  if (!bytes) return none();
  return new Response(bytes as BodyInit, { status: 200, headers: { "content-type": "application/gzip", "cache-control": "no-store", "x-doc-version": String(row.version), "x-doc-device": row.device } });
}

const isGzip = (b: Uint8Array) => b.length >= 18 && b[0] === 0x1f && b[1] === 0x8b;

/** PUT /api/board/doc/<talk> (body: the gzipped board; x-doc-device: which device): saves it, answers the new version. */
export async function putDoc(req: Request, who: SignedIn, d: DocDeps): Promise<Response> {
  if (!d.store) return json(503, { error: "storage_not_configured" });
  const talk = talkOfPath(req);
  if (!talk) return json(400, { error: "bad_talk" });
  if (Number(req.headers.get("content-length") ?? 0) > DOC_BYTES) return json(413, { error: "too_large", max: DOC_BYTES });
  const body = new Uint8Array(await req.arrayBuffer().catch(() => new ArrayBuffer(0)));
  if (body.length > DOC_BYTES) return json(413, { error: "too_large", max: DOC_BYTES });
  if (!isGzip(body)) return json(400, { error: "bad_request" });
  const device = (req.headers.get("x-doc-device") ?? "").slice(0, 64) || "unknown";
  const [old] = await d.db.select().from(doc).where(and(eq(doc.userId, who.id), eq(doc.talk, talk)));
  if ((await storageUsed(d.db, who.id)) - (old?.bytes ?? 0) + body.length > d.limit) return json(507, { error: "storage_full", limit: d.limit });
  const file = old?.file ?? docKey(who.id, talk);
  await d.store.put(file, body, "application/gzip");
  const [row] = await d.db.insert(doc).values({ userId: who.id, talk, file, version: 1, bytes: body.length, device, updatedAt: new Date() })
    .onConflictDoUpdate({ target: [doc.userId, doc.talk], set: { version: sql`${doc.version} + 1`, bytes: body.length, device, updatedAt: new Date() } })
    .returning({ version: doc.version });
  return json(200, { version: row!.version });
}

/** A talk removed: its board goes too (row and file). */
export async function removeDoc(userId: string, talk: string, d: Pick<DocDeps, "db" | "store">): Promise<void> {
  const [row] = await d.db.delete(doc).where(and(eq(doc.userId, userId), eq(doc.talk, talk))).returning({ file: doc.file });
  if (row && d.store) await d.store.remove([row.file]);
}
