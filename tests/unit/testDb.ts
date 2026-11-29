// A fresh Postgres per test file: PGlite (Postgres compiled to WASM, in memory) with the real migrations applied,
// so unit tests run the same SQL as production without Docker.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Db } from "@/server/db/client";
import * as schema from "@/server/db/schema";

export async function testDb(): Promise<{ db: Db; pg: PGlite }> {
  const pg = new PGlite();
  const d = drizzle({ client: pg, schema, casing: "snake_case" });
  await migrate(d, { migrationsFolder: "drizzle" });
  return { db: d as unknown as Db, pg };
}
