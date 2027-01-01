// A person's recordings, kept in their account so a talk recorded on one device plays back on any other. The
// browser records into IndexedDB as before and uploads each 5 s chunk here as it is written; a chunk is a file in
// storage (u/<id>/rec/<talk>/<seg>-<seq>), listed in recording_chunk with its size. Storage per person is capped.
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { SignedIn } from "./auth";
import type { Db } from "./db/client";
import { recording, recordingChunk } from "./db/schema";
import { storageUsed } from "./doc";
import { userPrefix, type FileStore } from "./storage";

/** One chunk at most: 5 s of voice and the board events in it (a big drawing's SVG included). */
export const CHUNK_BYTES = 3_000_000;
export const HEADER_BYTES = 64_000;
/**
 * Rows a person may keep, whatever their size: a bare header or a one-byte chunk costs almost no storage, so without a
 * count one account could fill the shared database. One recording per talk (talks.ts allows 500); 20,000 chunks is
 * 27 hours at 5 s each, past what the storage limit holds of real recordings.
 */
export const RECORDINGS_MAX = 500;
export const CHUNKS_MAX = 20_000;
const TALK = /^[A-Za-z0-9_-]{1,80}$/;

export interface RecDeps { db: Db; store: FileStore | null; limit: number }

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const count = async (db: Db, table: typeof recording | typeof recordingChunk, userId: string) =>
  Number((await db.select({ n: sql<number>`count(*)::int` }).from(table).where(eq(table.userId, userId)))[0]!.n);
/** A recording this person doesn't have yet would be one too many. */
const tooMany = async (db: Db, userId: string, talk: string) =>
  !(await db.select({ talk: recording.talk }).from(recording).where(and(eq(recording.userId, userId), eq(recording.talk, talk)))).length && (await count(db, recording, userId)) >= RECORDINGS_MAX;
const recPrefix = (userId: string, talk: string) => `${userPrefix(userId)}rec/${talk}/`;
export const chunkKey = (userId: string, talk: string, seg: number, seq: number) => `${recPrefix(userId, talk)}${seg}-${seq}`;

/** /api/recordings/<talk>[/<seg>/<seq>]: the parts of the path, or null when they don't read right. */
export function pathOf(req: Request): { talk: string; seg?: number; seq?: number } | null {
  const parts = new URL(req.url).pathname.split("/").slice(3).map(decodeURIComponent);
  const [talk, seg, seq] = parts;
  if (!talk || !TALK.test(talk) || parts.length > 3 || parts.length === 2) return null;
  if (parts.length === 1) return { talk };
  const n = (x: string) => (/^\d{1,6}$/.test(x) ? Number(x) : NaN);
  return Number.isInteger(n(seg!)) && Number.isInteger(n(seq!)) ? { talk, seg: n(seg!), seq: n(seq!) } : null;
}

const Header = z.object({
  talk: z.string().regex(TALK),
  startedAt: z.number(),
  durationMs: z.number().min(0),
  endedAt: z.number().optional(),
  segs: z.array(z.object({ seg: z.number().int().min(0), at: z.number().min(0), mime: z.string().max(80).optional() })).max(500),
});

/** GET /api/recordings: their recordings' headers, newest first. */
export async function listRecordings(who: SignedIn, d: Pick<RecDeps, "db">, talk?: string | null): Promise<Response> {
  const mine = eq(recording.userId, who.id);
  const rows = await d.db.select({ header: recording.header, bytes: recording.bytes }).from(recording).where(talk ? and(mine, eq(recording.talk, talk)) : mine).orderBy(desc(recording.createdAt));
  return json(200, { recordings: rows.filter((r) => (r.header as { startedAt?: unknown }).startedAt !== undefined).map((r) => ({ ...(r.header as object), bytes: r.bytes })) });
}

/** PUT /api/recordings/<talk> {header} */
export async function putHeader(req: Request, who: SignedIn, d: Pick<RecDeps, "db">): Promise<Response> {
  const p = pathOf(req);
  if (!p || p.seg !== undefined) return json(400, { error: "bad_path" });
  const text = await req.text().catch(() => "");
  if (text.length > HEADER_BYTES) return json(413, { error: "too_large" });
  let raw: unknown = null;
  try { raw = JSON.parse(text); } catch { /* refused below */ }
  const h = Header.safeParse(raw);
  if (!h.success || h.data.talk !== p.talk) return json(400, { error: "bad_request" });
  if (await tooMany(d.db, who.id, p.talk)) return json(409, { error: "too_many_recordings", max: RECORDINGS_MAX });
  await d.db.insert(recording).values({ userId: who.id, talk: p.talk, header: h.data, updatedAt: new Date() })
    .onConflictDoUpdate({ target: [recording.userId, recording.talk], set: { header: h.data, updatedAt: new Date() } });
  return json(200, { talk: p.talk });
}

/** PUT /api/recordings/<talk>/<seg>/<seq> (body: the chunk as encodeChunk made it) */
export async function putChunk(req: Request, who: SignedIn, d: RecDeps): Promise<Response> {
  if (!d.store) return json(503, { error: "storage_not_configured" });
  const p = pathOf(req);
  if (!p || p.seg === undefined) return json(400, { error: "bad_path" });
  if (Number(req.headers.get("content-length") ?? 0) > CHUNK_BYTES) return json(413, { error: "too_large" });
  const body = new Uint8Array(await req.arrayBuffer().catch(() => new ArrayBuffer(0)));
  if (!body.length) return json(400, { error: "bad_request" });
  if (body.length > CHUNK_BYTES) return json(413, { error: "too_large" });
  const where = and(eq(recordingChunk.userId, who.id), eq(recordingChunk.talk, p.talk), eq(recordingChunk.seg, p.seg), eq(recordingChunk.seq, p.seq!));
  const [old] = await d.db.select({ bytes: recordingChunk.bytes }).from(recordingChunk).where(where);
  if (!old && (await tooMany(d.db, who.id, p.talk))) return json(409, { error: "too_many_recordings", max: RECORDINGS_MAX });
  if (!old && (await count(d.db, recordingChunk, who.id)) >= CHUNKS_MAX) return json(409, { error: "too_many_chunks", max: CHUNKS_MAX });
  if ((await storageUsed(d.db, who.id)) - (old?.bytes ?? 0) + body.length > d.limit) return json(507, { error: "storage_full", limit: d.limit });
  await d.store.put(chunkKey(who.id, p.talk, p.seg, p.seq!), body, "application/octet-stream");
  // The chunk can arrive before its header (uploads run in the background): its row is made with an empty header.
  await d.db.insert(recording).values({ userId: who.id, talk: p.talk, header: {} }).onConflictDoNothing();
  await d.db.insert(recordingChunk).values({ userId: who.id, talk: p.talk, seg: p.seg, seq: p.seq!, bytes: body.length })
    .onConflictDoUpdate({ target: [recordingChunk.userId, recordingChunk.talk, recordingChunk.seg, recordingChunk.seq], set: { bytes: body.length } });
  await d.db.update(recording).set({ bytes: sql`${recording.bytes} + ${body.length - (old?.bytes ?? 0)}`, updatedAt: new Date() })
    .where(and(eq(recording.userId, who.id), eq(recording.talk, p.talk)));
  return json(200, { seg: p.seg, seq: p.seq });
}

/** GET /api/recordings/<talk>: its header and the chunks the account has; GET .../<seg>/<seq>: one chunk's bytes. */
export async function getRecording(req: Request, who: SignedIn, d: Pick<RecDeps, "db" | "store">): Promise<Response> {
  const p = pathOf(req);
  if (!p) return json(400, { error: "bad_path" });
  if (p.seg === undefined) {
    const [row] = await d.db.select().from(recording).where(and(eq(recording.userId, who.id), eq(recording.talk, p.talk)));
    // No recording yet (a new board asks before its mic has started): nothing, not an error. Someone else's talk reads
    // the same, so this never tells whether a talk exists.
    if (!row) return json(200, { header: null, bytes: 0, chunks: [] });
    const chunks = await d.db.select({ seg: recordingChunk.seg, seq: recordingChunk.seq }).from(recordingChunk)
      .where(and(eq(recordingChunk.userId, who.id), eq(recordingChunk.talk, p.talk))).orderBy(asc(recordingChunk.seg), asc(recordingChunk.seq));
    return json(200, { header: row.header, bytes: row.bytes, chunks });
  }
  if (!d.store) return json(503, { error: "storage_not_configured" });
  const bytes = await d.store.get(chunkKey(who.id, p.talk, p.seg, p.seq!));
  if (!bytes) return json(404, { error: "not_found" });
  return new Response(bytes as BodyInit, { status: 200, headers: { "content-type": "application/octet-stream", "cache-control": "private, max-age=31536000, immutable" } });
}

/** DELETE /api/recordings/<talk>: the recording, its chunks and their files. */
export async function deleteRecording(req: Request, who: SignedIn, d: Pick<RecDeps, "db" | "store">): Promise<Response> {
  const p = pathOf(req);
  if (!p || p.seg !== undefined) return json(400, { error: "bad_path" });
  if (d.store) {
    const keys = await d.store.list(recPrefix(who.id, p.talk));
    if (keys.length) await d.store.remove(keys);
  }
  await d.db.delete(recordingChunk).where(and(eq(recordingChunk.userId, who.id), eq(recordingChunk.talk, p.talk)));
  await d.db.delete(recording).where(and(eq(recording.userId, who.id), eq(recording.talk, p.talk)));
  return json(200, { talk: p.talk });
}
