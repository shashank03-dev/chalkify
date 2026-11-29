// GET /api/health: is this server up and can it reach its database? For uptime checks. Says nothing about anyone.
import { sql } from "drizzle-orm";
import type { Db } from "./db/client";

export async function healthHandler(d: { db: Db }): Promise<Response> {
  const db = await d.db.execute(sql`select 1`).then(() => true, () => false);
  return Response.json({ ok: db, db }, { status: db ? 200 : 503, headers: { "cache-control": "no-store" } });
}
