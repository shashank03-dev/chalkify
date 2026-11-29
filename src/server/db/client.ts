// One database connection per server process. Neon's pooled address (the "-pooler" host) takes many short
// serverless connections; postgres.js keeps a small pool per instance. Tests pass a PGlite database instead.
import { drizzle } from "drizzle-orm/postgres-js";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

let shared: Db | null = null;

/** The app's database, made on first use from DATABASE_URL. */
export function db(url = process.env.DATABASE_URL): Db {
  if (shared) return shared;
  if (!url) throw new Error("DATABASE_URL is not set");
  // prepare: false: Neon's pooler (PgBouncer, transaction mode) can't keep prepared statements across calls.
  const client = postgres(url, { max: 5, prepare: false, idle_timeout: 20, connect_timeout: 10 });
  shared = drizzle({ client, schema, casing: "snake_case" }) as unknown as Db;
  return shared;
}

export { schema };
