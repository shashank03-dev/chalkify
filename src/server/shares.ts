// Share links: a talk's board and recording, read-only, for anyone holding /s/<token>. The owner makes, reads and
// stops the link (signed in); the public reads only through the token, and only that one talk: its title, board and
// recording. Never the talk's log, notes or pack, never who made it. Links are unlisted (no index) and revocable.
import { randomBytes } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { SignedIn } from "./auth";
import type { Db } from "./db/client";
import { doc, recording, recordingChunk, share, talk } from "./db/schema";
import { chunkKey } from "./recordings";
import type { FileStore } from "./storage";
import { TALK_ID } from "./talks";

/** 128 random bits, URL-safe: 22 characters. */
export const newToken = (rand: (n: number) => Buffer = randomBytes) => rand(16).toString("base64url");
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
/** Shared pages and their data must never be indexed. */
export const NOINDEX = { "x-robots-tag": "noindex, nofollow" } as const;

export interface ShareDeps { db: Db; store: FileStore | null }

const json = (status: number, body: unknown, more: Record<string, string> = {}) => Response.json(body, { status, headers: { "cache-control": "no-store", ...more } });
const lastPart = (req: Request) => decodeURIComponent(new URL(req.url).pathname.split("/").at(-1)!);

/** /api/shares/<talk>: GET the link (null when not shared), POST makes it (or gives the one there), DELETE stops it. */
export async function shareHandler(req: Request, who: SignedIn, d: Pick<ShareDeps, "db">, make: () => string = newToken): Promise<Response> {
  const id = lastPart(req);
  if (!TALK_ID.test(id)) return json(400, { error: "bad_id" });
  const mine = and(eq(share.userId, who.id), eq(share.talk, id));
  if (req.method === "DELETE") {
    await d.db.delete(share).where(mine);
    return json(200, { token: null });
  }
  const [have] = await d.db.select({ token: share.token }).from(share).where(mine);
  if (req.method !== "POST" || have) return json(200, { token: have?.token ?? null });
  // Only a talk the account has: nothing else can be shared.
  const [t] = await d.db.select({ id: talk.id }).from(talk).where(and(eq(talk.userId, who.id), eq(talk.id, id)));
  if (!t) return json(404, { error: "not_found" });
  // Two taps at once: the unique (person, talk) keeps one link, and both get it.
  await d.db.insert(share).values({ token: make(), userId: who.id, talk: id }).onConflictDoNothing();
  const [made] = await d.db.select({ token: share.token }).from(share).where(mine);
  return json(200, { token: made!.token });
}

/** The talk behind a token, or null (malformed, stopped, or the talk is gone). */
export async function sharedTalk(db: Db, token: string): Promise<{ userId: string; talk: string; title: string; kind: string; at: Date } | null> {
  if (!TOKEN.test(token)) return null;
  const [row] = await db.select({ userId: share.userId, talk: share.talk, title: talk.title, kind: talk.kind, at: talk.updatedAt })
    .from(share).innerJoin(talk, and(eq(talk.userId, share.userId), eq(talk.id, share.talk))).where(eq(share.token, token));
  return row ?? null;
}

/**
 * Public reads under /api/s/<token>/...: `board` (the gzipped board, 204 when none), `rec` (the recording's header and
 * chunk list, 204 when none) and `rec/<seg>/<seq>` (one chunk's bytes). 404 for anything else or a dead link.
 */
export async function publicHandler(req: Request, d: ShareDeps): Promise<Response> {
  const parts = new URL(req.url).pathname.split("/").slice(3).map(decodeURIComponent); // [token, what, seg?, seq?]
  const [token, what, seg, seq] = parts;
  const gone = () => json(404, { error: "not_found" }, NOINDEX);
  const s = await sharedTalk(d.db, token ?? "");
  if (!s) return gone();
  const none = () => new Response(null, { status: 204, headers: { "cache-control": "no-store", ...NOINDEX } });
  if (what === "board" && parts.length === 2) {
    const [row] = await d.db.select({ file: doc.file }).from(doc).where(and(eq(doc.userId, s.userId), eq(doc.talk, s.talk)));
    const bytes = row && d.store ? await d.store.get(row.file) : null;
    return bytes ? new Response(bytes as BodyInit, { headers: { "content-type": "application/gzip", "cache-control": "no-store", ...NOINDEX } }) : none();
  }
  if (what === "rec" && parts.length === 2) {
    const [row] = await d.db.select({ header: recording.header }).from(recording).where(and(eq(recording.userId, s.userId), eq(recording.talk, s.talk)));
    if (!row || (row.header as { startedAt?: unknown }).startedAt === undefined) return none();
    const chunks = await d.db.select({ seg: recordingChunk.seg, seq: recordingChunk.seq }).from(recordingChunk)
      .where(and(eq(recordingChunk.userId, s.userId), eq(recordingChunk.talk, s.talk))).orderBy(asc(recordingChunk.seg), asc(recordingChunk.seq));
    return json(200, { header: row.header, chunks }, NOINDEX);
  }
  const n = (x: string | undefined) => (x !== undefined && /^\d{1,6}$/.test(x) ? Number(x) : NaN);
  if (what === "rec" && parts.length === 4 && Number.isInteger(n(seg)) && Number.isInteger(n(seq)) && d.store) {
    const bytes = await d.store.get(chunkKey(s.userId, s.talk, n(seg), n(seq)));
    // A chunk never changes once written; a stopped link stops new reads, not what a viewer already has.
    if (bytes) return new Response(bytes as BodyInit, { headers: { "content-type": "application/octet-stream", "cache-control": "private, max-age=3600", ...NOINDEX } });
  }
  return gone();
}
