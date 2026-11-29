// Playwright global setup: one signed-in test person for every e2e spec. Their session is made the way Better Auth
// documents for tests (the testUtils plugin, only here, never in the app) in the same local database and with the
// same secret e2e's `next dev` uses (.env.e2e.local), then saved as the browsers' storage state.
// Needs the docker services: pnpm db:up.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { testUtils, type TestHelpers } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { createAuth } from "../../src/server/auth";
import type { Db } from "../../src/server/db/client";
import * as schema from "../../src/server/db/schema";

export const STATE = "tests/e2e/.auth/user.json";
export const E2E_USER = { email: "e2e@chalkify.test", name: "Test Teacher" };

/** The env e2e's server runs with: .env.e2e.local (docker database and storage) first, then the dev files. */
export function devEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of [".env.e2e.local", ".env.local", ".env.development", ".env"]) {
    let text = "";
    try { text = readFileSync(f, "utf8"); } catch { continue; }
    for (const line of text.split("\n")) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m && !(m[1]! in out)) out[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
    }
  }
  return out;
}

/** A person in the local database (made fresh: any earlier one with this email is removed) and their cookies. */
export async function person(who: { email: string; name: string }) {
  const env = { ...devEnv(), ...process.env } as Record<string, string>;
  const client = postgres(env.DATABASE_URL!, { max: 1, prepare: false, onnotice: () => {} });
  try {
    const db = drizzle({ client, schema, casing: "snake_case" });
    await db.delete(schema.user).where(eq(schema.user.email, who.email));
    const auth = createAuth({ db: db as unknown as Db, env, plugins: [testUtils()] });
    const t = ((await auth.$context) as unknown as { test: TestHelpers }).test;
    const u = t.createUser({ ...who, emailVerified: true });
    await t.saveUser(u);
    const cookies = await t.getCookies({ userId: u.id, domain: "localhost" });
    return { id: u.id, cookies: cookies.map((c) => ({ ...c, expires: -1, httpOnly: c.httpOnly ?? true, secure: c.secure ?? false, sameSite: c.sameSite ?? ("Lax" as const) })) };
  } finally {
    await client.end();
  }
}

/** Runs SQL against the local database (tests use it to set up a state, like a used-up daily limit). */
export async function sql<T = unknown>(run: (q: postgres.Sql) => Promise<T>): Promise<T> {
  const client = postgres(({ ...devEnv(), ...process.env } as Record<string, string>).DATABASE_URL!, { max: 1, prepare: false, onnotice: () => {} });
  try { return await run(client); } finally { await client.end(); }
}

export default async function setup() {
  // The schema up to date, and last run's test people gone (their rows; their files in the local s3 are left).
  const client = postgres(({ ...devEnv(), ...process.env } as Record<string, string>).DATABASE_URL!, { max: 1, prepare: false, onnotice: () => {} });
  try {
    await migrate(drizzle({ client }), { migrationsFolder: "drizzle" });
    await client`delete from "user" where email like 'e2e-%@chalkify.test'`;
  } finally {
    await client.end();
  }
  const { cookies } = await person(E2E_USER);
  mkdirSync("tests/e2e/.auth", { recursive: true });
  writeFileSync(STATE, JSON.stringify({ cookies, origins: [] }));
}
