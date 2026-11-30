// GET /api/health: is this server up, can it reach its database, and is each service it needs configured? For uptime
// checks and the deploy smoke test (scripts/deploy.sh). Says nothing about anyone, and only true or false about keys.
import { sql } from "drizzle-orm";
import type { Db } from "./db/client";
import type { Env } from "./handlers";
import { lanesFromEnv } from "./pool";

export async function healthHandler(d: { db: Db; env: Env }): Promise<Response> {
  const db = await d.db.execute(sql`select 1`).then(() => true, () => false);
  const lanes = lanesFromEnv(d.env);
  const ai = lanes.length > 0;
  const voice = !!d.env.DEEPGRAM_API_KEY?.trim();
  // Not needed to draw: a second key to fall back on when one is busy, and topic research.
  const backup = new Set(lanes.map((l) => l.key)).size > 1;
  const search = !!(d.env.SEARCH_URL?.trim() && d.env.SEARCH_KEY?.trim());
  const ok = db && ai && voice;
  return Response.json({ ok, db, ai, voice, backup, search }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
