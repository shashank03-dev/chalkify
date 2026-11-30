import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { SignedIn } from "@/server/auth";
import * as schema from "@/server/db/schema";
import { healthHandler } from "@/server/health";
import { exportHandler, exportTables, kindHandler, kindsOf, meHandler, parseKinds } from "@/server/me";
import { METERED, Quota } from "@/server/quota";
import { testDb } from "./testDb";

const ada: SignedIn = { id: "u1", name: "Ada", email: "a@x.io", image: null, kind: null };

async function seeded() {
  const { db, pg } = await testDb();
  await db.insert(schema.user).values([{ id: "u1", name: "Ada", email: "a@x.io" }, { id: "u2", name: "Bo", email: "b@x.io" }]);
  return { db, pg };
}

const post = (body: unknown) => new Request("http://x/api/me/kind", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

describe("/api/me", () => {
  it("is who is signed in and today's use against each limit", async () => {
    const { db } = await seeded();
    const quota = new Quota(db, METERED);
    await quota.take("u1", "decide");
    const res = await meHandler(ada, { db, quota });
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.user).toEqual({ ...ada, kinds: [] });
    expect(body.usage.decide).toEqual({ used: 1, limit: METERED.decide });
  });

  it("sets what they use Chalkify for, any mix; anything else is refused and changes nothing", async () => {
    const { db } = await seeded();
    expect(await (await kindHandler(post({ kinds: ["demo", "teacher", "demo"] }), ada, { db })).json()).toEqual({ kinds: ["teacher", "demo"] });
    for (const bad of [{ kinds: ["admin"] }, { kind: "teacher" }, {}, { kinds: ["teacher", "demo", "presenter", "teacher"] }, "not json"]) expect((await kindHandler(post(bad), ada, { db })).status).toBe(400);
    const [u1] = await db.select().from(schema.user).where(eq(schema.user.id, "u1"));
    const [u2] = await db.select().from(schema.user).where(eq(schema.user.id, "u2"));
    expect([u1!.kind, u2!.kind]).toEqual(["teacher,demo", null]);
    // Read fresh, not from the session's cached copy.
    expect(await kindsOf(db, "u1")).toEqual(["teacher", "demo"]);
    expect((await (await meHandler(ada, { db, quota: new Quota(db, METERED) })).json()).user.kinds).toEqual(["teacher", "demo"]);
    // None at all is allowed (the teaching drawings are the default), stored as nothing.
    expect(await (await kindHandler(post({ kinds: [] }), ada, { db })).json()).toEqual({ kinds: [] });
    const [again] = await db.select().from(schema.user).where(eq(schema.user.id, "u1"));
    expect(again!.kind).toBeNull();
    // An older single value, an unknown one, or a missing person.
    await db.update(schema.user).set({ kind: "presenter" }).where(eq(schema.user.id, "u2"));
    expect(await kindsOf(db, "u2")).toEqual(["presenter"]);
    await db.update(schema.user).set({ kind: "admin" }).where(eq(schema.user.id, "u2"));
    expect([await kindsOf(db, "u2"), await kindsOf(db, "nobody")]).toEqual([[], []]);
    expect([parseKinds(null), parseKinds(""), parseKinds("demo,x,teacher")]).toEqual([[], [], ["teacher", "demo"]]);
  });
});

describe("/api/me/export", () => {
  it("covers every table a person owns, and never their sessions or Google tokens", () => {
    const names = exportTables().map(([n]) => n);
    expect(names).toEqual(expect.arrayContaining(["usage", "talk", "doc", "recording", "recordingChunk", "component", "componentVersion"]));
    for (const secret of ["session", "account", "user", "verification", "rateLimit"]) expect(names).not.toContain(secret);
  });

  it("downloads only their own rows, as a dated JSON file", async () => {
    const { db } = await seeded();
    await db.insert(schema.talk).values([{ userId: "u1", id: "t1", title: "Water", kind: "lesson", data: { a: 1 } }, { userId: "u2", id: "t9", title: "Not yours", kind: "lesson", data: {} }]);
    await db.insert(schema.session).values({ id: "s1", token: "secret-token", userId: "u1", expiresAt: new Date(Date.now() + 1e6) });
    const res = await exportHandler(ada, { db }, () => new Date("2026-11-29T10:00:00Z"));
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="chalkify-2026-11-29.json"');
    const text = await res.clone().text();
    const body = await res.json();
    expect(body.exportedAt).toBe("2026-11-29T10:00:00.000Z");
    expect(body.user).toEqual(ada);
    expect(body.talk.map((t: { id: string }) => t.id)).toEqual(["t1"]);
    expect(body.component).toEqual([]);
    expect(text).not.toContain("secret-token");
    expect(text).not.toContain("Not yours");
  });

  it("uses today's date when none is given", async () => {
    const { db } = await seeded();
    expect((await (await exportHandler(ada, { db })).json()).exportedAt.slice(0, 4)).toBe(String(new Date().getUTCFullYear()));
  });
});

describe("/api/health", () => {
  const ENV = { OPENAI_API_KEY: "o", OPENAI_BASE_URL: "https://x.test/v1", OPENAI_MODELS: "m", DEEPGRAM_API_KEY: "d" };

  it("is ok when the database answers and a model and voice are set, 503 when any is missing", async () => {
    const { db, pg } = await seeded();
    const up = await healthHandler({ db, env: ENV });
    expect([up.status, await up.json()]).toEqual([200, { ok: true, db: true, ai: true, voice: true, backup: false, search: false }]);
    const full = await healthHandler({ db, env: { ...ENV, GEMINI_API_KEYS: "g1,g2", SEARCH_URL: "https://s.test", SEARCH_KEY: "k" } });
    expect(await full.json()).toMatchObject({ ok: true, backup: true, search: true });
    for (const env of [{ ...ENV, DEEPGRAM_API_KEY: " " }, { DEEPGRAM_API_KEY: "d" }]) {
      const bad = await healthHandler({ db, env });
      expect([bad.status, (await bad.json()).ok]).toEqual([503, false]);
    }
    await pg.close();
    const down = await healthHandler({ db, env: ENV });
    expect([down.status, await down.json()]).toMatchObject([503, { ok: false, db: false }]);
  });
});
