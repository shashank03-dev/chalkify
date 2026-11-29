// The account: who is signed in, today's usage against the limits, what they use Chalkify for, and a download of
// everything they keep. Sign out and delete account are Better Auth's own endpoints (/api/auth/...).
import { eq } from "drizzle-orm";
import { getTableColumns } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { SignedIn } from "./auth";
import type { Db } from "./db/client";
import * as schema from "./db/schema";
import type { Quota } from "./quota";

/** What a person uses Chalkify for; picks their starter library. */
export const KINDS = ["teacher", "presenter", "demo"] as const;
export type Kind = (typeof KINDS)[number];

export interface MeDeps { db: Db; quota: Pick<Quota, "today"> }

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

/** GET /api/me */
export async function meHandler(who: SignedIn, d: MeDeps): Promise<Response> {
  return json(200, { user: { ...who, kind: await kindOf(d.db, who.id) }, usage: await d.quota.today(who.id) });
}

/** What they use Chalkify for, read fresh (the session's copy is cached up to 5 minutes). */
export async function kindOf(db: Db, userId: string): Promise<Kind | null> {
  const [row] = await db.select({ kind: schema.user.kind }).from(schema.user).where(eq(schema.user.id, userId));
  return (KINDS as readonly string[]).includes(row?.kind ?? "") ? (row!.kind as Kind) : null;
}

const KindBody = z.object({ kind: z.enum(KINDS) });

/** POST /api/me/kind {kind} */
export async function kindHandler(req: Request, who: SignedIn, d: Pick<MeDeps, "db">): Promise<Response> {
  const body = KindBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return json(400, { error: "bad_request" });
  await d.db.update(schema.user).set({ kind: body.data.kind, updatedAt: new Date() }).where(eq(schema.user.id, who.id));
  return json(200, { kind: body.data.kind });
}

/**
 * Every table a person's rows live in, for the export: anything with a user_id, except sign-in secrets (sessions,
 * Google tokens). A table added later is exported without touching this file.
 */
export function exportTables(): [string, PgTable][] {
  const skip = new Set<PgTable>([schema.session, schema.account, schema.user]);
  return Object.entries(schema).filter(([, t]) => !skip.has(t as PgTable) && "userId" in getTableColumns(t as PgTable)) as [string, PgTable][];
}

/** GET /api/me/export: everything they keep, as one JSON file (files in storage are listed by key and size). */
export async function exportHandler(who: SignedIn, d: Pick<MeDeps, "db">, now: () => Date = () => new Date()): Promise<Response> {
  const out: Record<string, unknown> = { exportedAt: now().toISOString(), user: who };
  for (const [name, t] of exportTables()) {
    const userId = (getTableColumns(t) as Record<string, Parameters<typeof eq>[0]>).userId!;
    out[name] = await d.db.select().from(t).where(eq(userId, who.id));
  }
  return json(200, out, { "content-disposition": `attachment; filename="chalkify-${now().toISOString().slice(0, 10)}.json"` });
}
