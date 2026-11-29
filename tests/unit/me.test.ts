import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { SignedIn } from "@/server/auth";
import * as schema from "@/server/db/schema";
import { healthHandler } from "@/server/health";
import { exportHandler, exportTables, kindHandler, kindOf, meHandler } from "@/server/me";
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
    expect(body.user).toEqual({ ...ada, kind: null });
    expect(body.usage.decide).toEqual({ used: 1, limit: METERED.decide });
  });

  it("sets what they use Chalkify for; anything else is refused and changes nothing", async () => {
    const { db } = await seeded();
    expect(await (await kindHandler(post({ kind: "teacher" }), ada, { db })).json()).toEqual({ kind: "teacher" });
    for (const bad of [{ kind: "admin" }, {}, "not json"]) expect((await kindHandler(post(bad), ada, { db })).status).toBe(400);
    const [u1] = await db.select().from(schema.user).where(eq(schema.user.id, "u1"));
    const [u2] = await db.select().from(schema.user).where(eq(schema.user.id, "u2"));
    expect([u1!.kind, u2!.kind]).toEqual(["teacher", null]);
    // Read fresh, not from the session's cached copy; an unknown stored value or a missing person reads as none.
    expect(await kindOf(db, "u1")).toBe("teacher");
    expect((await (await meHandler(ada, { db, quota: new Quota(db, METERED) })).json()).user.kind).toBe("teacher");
    await db.update(schema.user).set({ kind: "admin" }).where(eq(schema.user.id, "u2"));
    expect([await kindOf(db, "u2"), await kindOf(db, "nobody")]).toEqual([null, null]);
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
  it("is ok when the database answers, 503 when it doesn't", async () => {
    const { db, pg } = await seeded();
    const up = await healthHandler({ db });
    expect([up.status, await up.json()]).toEqual([200, { ok: true, db: true }]);
    await pg.close();
    const down = await healthHandler({ db });
    expect([down.status, await down.json()]).toEqual([503, { ok: false, db: false }]);
  });
});
