import { describe, expect, it } from "vitest";
import { testUtils, type TestHelpers } from "better-auth/plugins";
import { createAuth, type SignedIn } from "@/server/auth";
import { app, makeApp } from "@/server/app";
import * as schema from "@/server/db/schema";
import { gated, OWNER_HEADER, UNCOUNTED, type Gate } from "@/server/gate";
import { dayOf, limitsFrom, METERED, Quota } from "@/server/quota";
import { testDb } from "./testDb";

const ada: SignedIn = { id: "u1", name: "Ada", email: "a@x.io", image: null, kind: null };

describe("quota", () => {
  it("counts each call and refuses once today's limit is reached, without counting the refusal", async () => {
    const { db } = await testDb();
    await db.insert(schema.user).values({ id: "u1", name: "Ada", email: "a@x.io" });
    const q = new Quota(db, { ...METERED, decide: 2 }, () => Date.UTC(2026, 10, 29, 23, 0));
    expect([await q.take("u1", "decide"), await q.take("u1", "decide"), await q.take("u1", "decide")]).toEqual([true, true, false]);
    expect((await q.today("u1")).decide).toEqual({ used: 2, limit: 2 });
    expect((await q.today("u1")).asr).toEqual({ used: 0, limit: METERED.asr });
  });

  it("a new UTC day starts from zero; one person's calls never count for another", async () => {
    const { db } = await testDb();
    await db.insert(schema.user).values([{ id: "u1", name: "A", email: "a@x.io" }, { id: "u2", name: "B", email: "b@x.io" }]);
    let t = Date.UTC(2026, 10, 29, 23, 59);
    const q = new Quota(db, { ...METERED, asr: 1 }, () => t);
    expect(await q.take("u1", "asr")).toBe(true);
    expect(await q.take("u1", "asr")).toBe(false);
    expect(await q.take("u2", "asr")).toBe(true);
    t += 2 * 60_000;
    expect(await q.take("u1", "asr")).toBe(true);
  });

  it("twenty calls at once never let more than the limit through", async () => {
    const { db } = await testDb();
    await db.insert(schema.user).values({ id: "u1", name: "A", email: "a@x.io" });
    const q = new Quota(db, { ...METERED, research: 5 });
    const got = await Promise.all(Array.from({ length: 20 }, () => q.take("u1", "research")));
    expect(got.filter(Boolean)).toHaveLength(5);
  });

  it("a call given back is not counted; giving back never goes below zero or touches another day or person", async () => {
    const { db } = await testDb();
    await db.insert(schema.user).values([{ id: "u1", name: "A", email: "a@x.io" }, { id: "u2", name: "B", email: "b@x.io" }]);
    const q = new Quota(db, { ...METERED, decide: 1 });
    expect(await q.take("u1", "decide")).toBe(true);
    await q.giveBack("u1", "decide");
    expect((await q.today("u1")).decide.used).toBe(0);
    expect(await q.take("u1", "decide")).toBe(true);
    await q.giveBack("u2", "decide");
    await q.giveBack("u2", "decide");
    expect((await q.today("u2")).decide.used).toBe(0);
    expect((await q.today("u1")).decide.used).toBe(1);
  });

  it("limits come from LIMIT_<NAME>_PER_DAY, and a bad value keeps the default", () => {
    expect(limitsFrom({ LIMIT_DECIDE_PER_DAY: "10", LIMIT_ASR_PER_DAY: "zero" })).toEqual({ ...METERED, decide: 10 });
    expect(dayOf(Date.UTC(2026, 0, 2, 3))).toBe("2026-01-02");
  });
});

describe("gated routes", () => {
  const gate = (user: typeof ada | null, allow = true): Gate & { taken: string[]; given: string[] } => {
    const taken: string[] = [], given: string[] = [];
    return { taken, given, user: async () => user, take: async (_id, what) => { taken.push(what); return allow; }, giveBack: async (_id, what) => { given.push(what); } };
  };
  const run = async (_req: Request, who: typeof ada) => Response.json({ hi: who.name });

  it("signed out: 401 and the handler never runs", async () => {
    const g = gate(null);
    const res = await gated(() => g, "decide", run)(new Request("http://x/api"));
    expect([res.status, await res.json(), g.taken]).toEqual([401, { error: "signed_out" }, []]);
  });

  it("over today's limit: 429 naming what ran out", async () => {
    const res = await gated(() => gate(ada, false), "asr", run)(new Request("http://x/api"));
    expect([res.status, await res.json()]).toEqual([429, { error: "daily_limit", what: "asr" }]);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("a save marked as someone else's is refused (409) before it can write; a matching owner goes through", async () => {
    const g = gate(ada);
    const as = (owner: string) => new Request("http://x/api", { method: "PUT", headers: { [OWNER_HEADER]: owner } });
    const r = await gated(() => g, null, run)(as("u2"));
    expect([r.status, await r.json()]).toEqual([409, { error: "wrong_account" }]);
    expect((await gated(() => g, null, run)(as("u1"))).status).toBe(200);
  });

  it("signed in and within the limit: the handler runs as that person; unmetered routes count nothing", async () => {
    const g = gate(ada);
    expect(await (await gated(() => g, "decide", run)(new Request("http://x/api"))).json()).toEqual({ hi: "Ada" });
    expect(await (await gated(() => g, null, run)(new Request("http://x/api"))).json()).toEqual({ hi: "Ada" });
    expect(g.taken).toEqual(["decide"]);
  });

  it("a call that fails (bad request, the AI down, a crash) or that the handler marks as free is given back", async () => {
    const g = gate(ada);
    const answer = (res: Response) => gated(() => g, "decide", async () => res)(new Request("http://x/api"));
    expect((await answer(Response.json({ error: "bad_request" }, { status: 400 }))).status).toBe(400);
    expect((await answer(Response.json({ error: "busy" }, { status: 503 }))).status).toBe(503);
    const warm = await answer(Response.json({ plan: null }, { headers: { [UNCOUNTED]: "1" } }));
    expect([warm.status, warm.headers.get(UNCOUNTED)]).toEqual([200, null]);
    await expect(gated(() => g, "decide", async () => { throw new Error("boom"); })(new Request("http://x/api"))).rejects.toThrow("boom");
    expect((await answer(Response.json({ ok: true }))).status).toBe(200);
    expect([g.taken.length, g.given]).toEqual([5, ["decide", "decide", "decide", "decide"]]);
    // Unmetered routes never give anything back.
    expect((await gated(() => g, null, async () => Response.json({}, { status: 500 }))(new Request("http://x/api"))).status).toBe(500);
    expect(g.given).toHaveLength(4);
  });

  it("the app's gate reads the real session and counts in the database; deleting an account empties their files", async () => {
    const { db } = await testDb();
    const files = new Map<string, Uint8Array>([["u/x/board.gz", new Uint8Array()]]);
    const store = { put: async () => {}, get: async () => null, list: async (p: string) => [...files.keys()].filter((k) => k.startsWith(p)), remove: async (ks: string[]) => { for (const k of ks) files.delete(k); } };
    const env = { BETTER_AUTH_SECRET: "x".repeat(40), BETTER_AUTH_URL: "http://localhost:3000", LIMIT_DECIDE_PER_DAY: "1" };
    const a = makeApp(env, { db, store });
    // The same database and secret as the app, plus testUtils to mint a session (the app itself never has it).
    const t = ((await createAuth({ db, env, plugins: [testUtils()] }).$context) as unknown as { test: TestHelpers }).test;
    const u = t.createUser({ id: "x", email: "e@x.io", name: "Eve" });
    await t.saveUser(u);
    const headers = await t.getAuthHeaders({ userId: u.id });
    const route = gated(() => a.gate, "decide", run);
    const failing = gated(() => a.gate, "decide", async () => Response.json({}, { status: 502 }));
    expect((await failing(new Request("http://x/api", { headers }))).status).toBe(502);
    expect((await route(new Request("http://x/api", { headers }))).status).toBe(200);
    expect((await route(new Request("http://x/api", { headers }))).status).toBe(429);
    expect((await route(new Request("http://x/api"))).status).toBe(401);
    expect(a.store).toBe(store);
    await a.auth.api.deleteUser({ headers, body: {} });
    expect([...files.keys()]).toEqual([]);
  });

  it("with no file store, the app still runs", async () => {
    const { db } = await testDb();
    expect(makeApp({ BETTER_AUTH_SECRET: "x".repeat(40) }, { db, store: null }).store).toBeNull();
    expect(makeApp({ DATABASE_URL: "postgres://u:p@127.0.0.1:1/x", BETTER_AUTH_SECRET: "x".repeat(40) }).store).toBeNull();
  });

  it("app() is made once per process", () => {
    const a = app({ DATABASE_URL: "postgres://u:p@127.0.0.1:1/x", BETTER_AUTH_SECRET: "x".repeat(40) });
    expect(app()).toBe(a);
  });
});
