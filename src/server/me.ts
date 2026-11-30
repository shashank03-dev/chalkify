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

/** What a person uses Chalkify for (any mix); picks their starter library. */
export const KINDS = ["teacher", "presenter", "demo"] as const;
export type Kind = (typeof KINDS)[number];

export interface MeDeps { db: Db; quota: Pick<Quota, "today"> }

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

/** GET /api/me */
export async function meHandler(who: SignedIn, d: MeDeps): Promise<Response> {
  return json(200, { user: { ...who, kinds: await kindsOf(d.db, who.id) }, usage: await d.quota.today(who.id) });
}

/**
 * What they use Chalkify for, any mix (stored as "teacher,demo" in the one column; an older single value reads the
 * same way). Known kinds only, each once, in KINDS order.
 */
export const parseKinds = (v: string | null | undefined): Kind[] => KINDS.filter((k) => (v ?? "").split(",").includes(k));

/** Read fresh (the session's copy is cached up to 5 minutes). */
export async function kindsOf(db: Db, userId: string): Promise<Kind[]> {
  const [row] = await db.select({ kind: schema.user.kind }).from(schema.user).where(eq(schema.user.id, userId));
  return parseKinds(row?.kind);
}

const KindsBody = z.object({ kinds: z.array(z.enum(KINDS)).max(KINDS.length) });

/** POST /api/me/kind {kinds}: the whole set (none is allowed: the teaching drawings are the default). */
export async function kindHandler(req: Request, who: SignedIn, d: Pick<MeDeps, "db">): Promise<Response> {
  const body = KindsBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return json(400, { error: "bad_request" });
  const kinds = parseKinds(body.data.kinds.join(","));
  await d.db.update(schema.user).set({ kind: kinds.length ? kinds.join(",") : null, updatedAt: new Date() }).where(eq(schema.user.id, who.id));
  return json(200, { kinds });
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
