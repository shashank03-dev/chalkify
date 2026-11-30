// A person's talks, kept in their account so a talk made on one device opens on another. A talk is the browser keys
// setup and the board keep for it (its roadmap, notes, demo pack and drawn-live log), saved together.
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { SignedIn } from "./auth";
import type { Db } from "./db/client";
import { share, talk, user } from "./db/schema";
import { LOG_KEY, summarize } from "@/board/talkLog";
import { removeDoc } from "./doc";
import type { FileStore } from "./storage";

/** The keys a talk is made of, for talk `t` (see src/setup/bowl.ts, demo.ts, src/board/roadmapStore.ts). */
export const TALK_KEYS = (t: string) => [`chalkify:roadmap:${t}`, `chalkify:notes:${t}`, `chalkify:pack:${t}`, `chalkify:live:${t}`, `chalkify:log:${t}`];

export const TALK_ID = /^[A-Za-z0-9_-]{1,80}$/;
export const TALKS_MAX = 500;
/** A talk at most: a 24 KB pack, its notes and roadmap, and the drawn-live log fit well under this. */
export const TALK_BYTES = 200_000;

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

const Body = z.object({
  title: z.string().trim().max(120),
  kind: z.enum(["lesson", "demo", "board"]),
  keys: z.record(z.string(), z.string()),
});

const idOf = (req: Request) => decodeURIComponent(new URL(req.url).pathname.split("/").at(-1)!);

/** GET /api/talks: their talks, newest first (id, title, kind, when, and what was covered and drawn). */
export async function listTalks(who: SignedIn, d: { db: Db }): Promise<Response> {
  const rows = await d.db.select({ id: talk.id, title: talk.title, kind: talk.kind, data: talk.data, updatedAt: talk.updatedAt }).from(talk)
    .where(eq(talk.userId, who.id)).orderBy(desc(talk.updatedAt)).limit(TALKS_MAX);
  return json(200, {
    talks: rows.map(({ data, ...r }) => {
      const keys = (data as { keys?: Record<string, string> }).keys ?? {};
      return { ...r, updatedAt: r.updatedAt.toISOString(), summary: summarize(keys[`chalkify:roadmap:${r.id}`], keys[LOG_KEY(r.id)]) };
    }),
  });
}

/** GET /api/talks/:id: one talk's keys, or 204 when the account has none yet (a new talk: not an error). */
export async function getTalk(req: Request, who: SignedIn, d: { db: Db }): Promise<Response> {
  const id = idOf(req);
  if (!TALK_ID.test(id)) return json(400, { error: "bad_id" });
  const [row] = await d.db.select().from(talk).where(and(eq(talk.userId, who.id), eq(talk.id, id)));
  if (!row) return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  return json(200, { id, title: row.title, kind: row.kind, keys: (row.data as { keys?: Record<string, string> }).keys ?? {}, updatedAt: row.updatedAt.toISOString() });
}

/** PUT /api/talks/:id {title, kind, keys}: saves the talk whole. Only the talk's own keys are kept. */
export async function putTalk(req: Request, who: SignedIn, d: { db: Db }, now: () => Date = () => new Date()): Promise<Response> {
  const id = idOf(req);
  if (!TALK_ID.test(id)) return json(400, { error: "bad_id" });
  const text = await req.text().catch(() => "");
  if (new TextEncoder().encode(text).length > TALK_BYTES) return json(413, { error: "too_large" });
  let raw: unknown = null;
  try { raw = JSON.parse(text); } catch { /* refused below */ }
  const body = Body.safeParse(raw);
  if (!body.success) return json(400, { error: "bad_request" });
  const allowed = new Set(TALK_KEYS(id));
  const keys = Object.fromEntries(Object.entries(body.data.keys).filter(([k]) => allowed.has(k)));
  const at = now();
  const fresh = await d.db.select({ n: sql<number>`count(*)::int` }).from(talk).where(eq(talk.userId, who.id));
  const exists = await d.db.select({ id: talk.id }).from(talk).where(and(eq(talk.userId, who.id), eq(talk.id, id)));
  if (!exists.length && fresh[0]!.n >= TALKS_MAX) return json(409, { error: "too_many_talks", max: TALKS_MAX });
  await d.db.insert(talk).values({ userId: who.id, id, title: body.data.title, kind: body.data.kind, data: { keys }, updatedAt: at })
    .onConflictDoUpdate({ target: [talk.userId, talk.id], set: { title: body.data.title, kind: body.data.kind, data: { keys }, updatedAt: at } });
  // Not said yet what they use Chalkify for: their first lesson or demo says it (they can change it on Account).
  const said = body.data.kind === "lesson" ? "teacher" : body.data.kind === "demo" ? "demo" : null;
  if (said) await d.db.update(user).set({ kind: said }).where(and(eq(user.id, who.id), isNull(user.kind)));
  return json(200, { id, updatedAt: at.toISOString() });
}

/** DELETE /api/talks/:id: the talk and its board. */
export async function deleteTalk(req: Request, who: SignedIn, d: { db: Db; store?: FileStore | null }): Promise<Response> {
  const id = idOf(req);
  if (!TALK_ID.test(id)) return json(400, { error: "bad_id" });
  await removeDoc(who.id, id, { db: d.db, store: d.store ?? null });
  await d.db.delete(share).where(and(eq(share.userId, who.id), eq(share.talk, id)));
  await d.db.delete(talk).where(and(eq(talk.userId, who.id), eq(talk.id, id)));
  return json(200, { id });
}
