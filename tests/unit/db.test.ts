import { describe, expect, it, vi } from "vitest";
import { getSchema } from "better-auth/db";
import { testUtils, type TestHelpers } from "better-auth/plugins";
import { getTableColumns, eq } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { createAuth, userOf, type AuthEnv } from "@/server/auth";
import { db } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { assertEnv, envProblems, intFrom, REQUIRED } from "@/server/env";
import { testDb } from "./testDb";

const ENV: AuthEnv = { BETTER_AUTH_SECRET: "x".repeat(40), BETTER_AUTH_URL: "http://localhost:3000", GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" };

async function signedIn(removeFiles?: (id: string) => Promise<void>) {
  const { db: d } = await testDb();
  const auth = createAuth({ db: d, env: ENV, removeFiles, plugins: [testUtils()] });
  const t = ((await auth.$context) as unknown as { test: TestHelpers }).test;
  const u = t.createUser({ email: "ada@example.com", name: "Ada" });
  await t.saveUser(u);
  const headers = await t.getAuthHeaders({ userId: u.id });
  return { d, auth, t, u, headers };
}

describe("schema", () => {
  it("has every table and column Better Auth reads and writes", async () => {
    const { auth } = await signedIn();
    const want = getSchema((await auth.$context).options);
    const tables = { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification, rateLimit: schema.rateLimit } as const;
    for (const [model, t] of Object.entries(want)) {
      const ours = tables[model as keyof typeof tables];
      expect(ours, model).toBeDefined();
      expect(Object.keys(getTableColumns(ours)).sort(), model).toEqual(expect.arrayContaining(Object.keys(t.fields).sort()));
    }
  });
});

describe("ownership", () => {
  it("every Chalkify table and every auth table but user hangs off a user, deleted with them", () => {
    const owned = (Object.values(schema) as PgTable[]).filter((t) => t !== schema.user && t !== schema.verification && t !== schema.rateLimit);
    for (const t of owned) {
      const fk = getTableConfig(t).foreignKeys;
      expect(fk.map((f) => [getTableConfig(f.reference().foreignTable).name, f.onDelete]), getTableConfig(t).name).toEqual([["user", "cascade"]]);
    }
  });
});

describe("auth", () => {
  it("knows who is signed in from the session cookie, and nobody without one", async () => {
    const { auth, u, headers } = await signedIn();
    expect(await userOf(auth, headers)).toEqual({ id: u.id, name: "Ada", email: "ada@example.com", image: null, kind: null });
    expect(await userOf(auth, new Headers())).toBeNull();
    expect(await userOf(auth, new Headers({ cookie: "better-auth.session_token=forged.sig" }))).toBeNull();
  });

  it("a session that throws reads as signed out", async () => {
    expect(await userOf({ api: { getSession: () => Promise.reject(new Error("db down")) } } as never, new Headers())).toBeNull();
  });

  it("offers Google only when both its keys are set, and no password sign-in", async () => {
    const { db: d } = await testDb();
    expect((await createAuth({ db: d, env: ENV }).$context).socialProviders.map((p) => p.id)).toEqual(["google"]);
    expect((await createAuth({ db: d, env: { ...ENV, GOOGLE_CLIENT_SECRET: "" } }).$context).socialProviders).toEqual([]);
    expect((await createAuth({ db: d, env: ENV }).$context).options.emailAndPassword?.enabled).toBe(false);
  });

  it("rate limits only in production, in the database", async () => {
    const { db: d } = await testDb();
    const prod = (await createAuth({ db: d, env: { ...ENV, NODE_ENV: "production" } }).$context).options.rateLimit!;
    expect([prod.enabled, prod.storage]).toEqual([true, "database"]);
    expect((await createAuth({ db: d, env: ENV }).$context).options.rateLimit!.enabled).toBe(false);
  });

  it("deleting an account removes their files first, then every row they own", async () => {
    const removed: string[] = [];
    const { d, auth, u, headers } = await signedIn(async (id) => { removed.push(id); });
    await d.insert(schema.usage).values({ userId: u.id, day: "2026-11-29", what: "decide", n: 3 });
    await d.insert(schema.talk).values({ userId: u.id, id: "t1", title: "Water", kind: "lesson", data: {} });
    await auth.api.deleteUser({ headers, body: {} });
    expect(removed).toEqual([u.id]);
    expect(await d.select().from(schema.user).where(eq(schema.user.id, u.id))).toEqual([]);
    expect(await d.select().from(schema.usage)).toEqual([]);
    expect(await d.select().from(schema.talk)).toEqual([]);
    expect(await d.select().from(schema.session)).toEqual([]);
  });

  it("deleting works when there is no file store", async () => {
    const { d, auth, headers } = await signedIn();
    await auth.api.deleteUser({ headers, body: {} });
    expect(await d.select().from(schema.user)).toEqual([]);
  });
});

describe("db()", () => {
  it("needs DATABASE_URL, then hands back the same database every time", () => {
    expect(() => db("")).toThrow("DATABASE_URL is not set");
    const first = db("postgres://u:p@127.0.0.1:1/x"); // postgres.js connects on the first query, not here
    expect(db()).toBe(first);
  });
});

describe("env", () => {
  const good = { DATABASE_URL: "postgres://x", BETTER_AUTH_SECRET: "s".repeat(32), BETTER_AUTH_URL: "https://chalkify.app", GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b",
    STORAGE_ENDPOINT: "https://acc.r2.cloudflarestorage.com", STORAGE_BUCKET: "chalkify", STORAGE_ACCESS_KEY_ID: "k", STORAGE_SECRET_ACCESS_KEY: "s", NODE_ENV: "production" };

  it("a full production environment has no problems", () => {
    expect(envProblems(good)).toEqual([]);
    expect(() => assertEnv(good)).not.toThrow();
  });

  it("names every missing value at once (blank counts as missing), never their values", () => {
    expect(envProblems({})).toEqual(REQUIRED.map((k) => `${k} is not set`));
    expect(envProblems({ ...good, GOOGLE_CLIENT_ID: "  " })).toEqual(["GOOGLE_CLIENT_ID is not set"]);
    expect(() => assertEnv({ ...good, DATABASE_URL: undefined })).toThrow("Chalkify can't start:\n- DATABASE_URL is not set");
  });

  it("a short secret, a bad URL, and plain http in production are refused; http on localhost is fine", () => {
    expect(envProblems({ ...good, BETTER_AUTH_SECRET: "short" })).toEqual(["BETTER_AUTH_SECRET must be at least 32 characters"]);
    expect(envProblems({ ...good, BETTER_AUTH_URL: "not a url" })).toEqual(["BETTER_AUTH_URL must be an http(s) URL"]);
    expect(envProblems({ ...good, STORAGE_ENDPOINT: "ftp://x.y" })).toEqual(["STORAGE_ENDPOINT must be an http(s) URL"]);
    expect(envProblems({ ...good, BETTER_AUTH_URL: "http://chalkify.app" })).toEqual(["BETTER_AUTH_URL must use https"]);
    expect(envProblems({ ...good, BETTER_AUTH_URL: "http://localhost:3000", STORAGE_ENDPOINT: "http://127.0.0.1:9191" })).toEqual([]);
    expect(envProblems({ ...good, NODE_ENV: "development", BETTER_AUTH_URL: "http://dev.box" })).toEqual([]);
  });

  it("limits from the environment are positive whole numbers, else the default", () => {
    expect(intFrom("50", 10)).toBe(50);
    for (const bad of [undefined, "", "0", "-3", "2.5", "abc"]) expect(intFrom(bad, 10)).toBe(10);
  });
});

vi.setConfig({ testTimeout: 30_000 });
