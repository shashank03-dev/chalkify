import { describe, expect, it, vi } from "vitest";
import { boardKey, browserData, claim, OWNER_KEY, RECORDINGS_DB, release, tldrawDb, wipe, type BrowserData } from "@/account/local";
import { collect, fingerprint, hydrate, MARK_KEY, talkKeys, TalkMirror, talkMeta, type Stores } from "@/account/talkSync";
import type { SignedIn } from "@/server/auth";
import * as schema from "@/server/db/schema";
import { deleteTalk, getTalk, listTalks, putTalk, TALK_BYTES, TALK_KEYS, TALKS_MAX } from "@/server/talks";
import { testDb } from "./testDb";
import { eq } from "drizzle-orm";

const ada: SignedIn = { id: "u1", name: "Ada", email: "a@x.io", image: null, kind: null };
const bo: SignedIn = { ...ada, id: "u2", email: "b@x.io" };

async function db2() {
  const { db } = await testDb();
  await db.insert(schema.user).values([{ id: "u1", name: "Ada", email: "a@x.io" }, { id: "u2", name: "Bo", email: "b@x.io" }]);
  return db;
}
const req = (id: string, init?: RequestInit) => new Request(`http://x/api/talks/${encodeURIComponent(id)}`, init);
const put = (id: string, body: unknown) => req(id, { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) });

/** A Storage in memory. */
function mem(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("talks API", () => {
  it("saves a talk with only its own keys, reads it back, lists newest first, and deletes it", async () => {
    const db = await db2();
    const keys = { "chalkify:roadmap:t1": "{\"title\":\"Water\"}", "chalkify:pack:t1": "{}", "chalkify:roadmap:other": "x", "evil": "y" };
    let t = new Date("2026-11-29T10:00:00Z");
    const now = () => t;
    expect((await putTalk(put("t1", { title: "Water", kind: "lesson", keys }), ada, { db }, now)).status).toBe(200);
    t = new Date("2026-11-29T11:00:00Z");
    await putTalk(put("t2", { title: "Demo", kind: "demo", keys: {} }), ada, { db }, now);
    const got = await (await getTalk(req("t1"), ada, { db })).json();
    expect(got).toEqual({ id: "t1", title: "Water", kind: "lesson", keys: { "chalkify:roadmap:t1": "{\"title\":\"Water\"}", "chalkify:pack:t1": "{}" }, updatedAt: "2026-11-29T10:00:00.000Z" });
    expect((await (await listTalks(ada, { db })).json()).talks.map((x: { id: string }) => x.id)).toEqual(["t2", "t1"]);
    // The list says what each talk covered and drew (from its roadmap and log); a row saved with no keys says nothing.
    await putTalk(put("t3", { title: "", kind: "board", keys: {
      "chalkify:roadmap:t3": JSON.stringify({ title: "", items: [{ title: "Lava", state: "done" }] }),
      "chalkify:log:t3": JSON.stringify([{ at: 1, said: "lava flows", drew: ["volcano", "lava"] }]),
    } }), ada, { db }, now);
    await db.insert(schema.talk).values({ userId: ada.id, id: "t4", title: "Old", kind: "board", data: {}, updatedAt: new Date("2020-01-01T00:00:00Z") });
    const listed = (await (await listTalks(ada, { db })).json()).talks as { id: string; summary: unknown }[];
    expect(listed.find((x) => x.id === "t3")!.summary).toEqual({ topics: ["Lava"], drawn: 2, first: "volcano" });
    expect(listed.find((x) => x.id === "t4")!.summary).toEqual({ topics: [], drawn: 0, first: null });
    // Saving again replaces it.
    await putTalk(put("t1", { title: "Water 2", kind: "lesson", keys: {} }), ada, { db }, now);
    expect((await (await getTalk(req("t1"), ada, { db })).json()).title).toBe("Water 2");
    // Removing it removes its board too (row and file), not another talk's.
    const files = new Map<string, Uint8Array>([["u/u1/board/t1.json.gz", new Uint8Array(1)], ["u/u1/board/t3.json.gz", new Uint8Array(1)]]);
    const store = { put: async () => {}, get: async () => null, list: async () => [], remove: async (ks: string[]) => { for (const k of ks) files.delete(k); } };
    await db.insert(schema.doc).values([{ userId: ada.id, talk: "t1", file: "u/u1/board/t1.json.gz", version: 1, bytes: 1, device: "d" }, { userId: ada.id, talk: "t3", file: "u/u1/board/t3.json.gz", version: 1, bytes: 1, device: "d" }]);
    await deleteTalk(req("t1", { method: "DELETE" }), ada, { db, store });
    expect((await getTalk(req("t1"), ada, { db })).status).toBe(204);
    expect([[...files.keys()], (await db.select().from(schema.doc)).map((r) => r.talk)]).toEqual([["u/u1/board/t3.json.gz"], ["t3"]]);
  });

  it("a first lesson or demo says what they use Chalkify for, but never changes what they picked", async () => {
    const db = await db2();
    const kindOf = async (id: string) => (await db.select({ k: schema.user.kind }).from(schema.user).where(eq(schema.user.id, id)))[0]!.k;
    await putTalk(put("b1", { title: "x", kind: "board", keys: {} }), ada, { db });
    expect(await kindOf("u1")).toBeNull();
    await putTalk(put("d1", { title: "x", kind: "demo", keys: {} }), ada, { db });
    expect(await kindOf("u1")).toBe("demo");
    await putTalk(put("l1", { title: "x", kind: "lesson", keys: {} }), ada, { db });
    expect(await kindOf("u1")).toBe("demo");
    await putTalk(put("l2", { title: "x", kind: "lesson", keys: {} }), bo, { db });
    expect(await kindOf("u2")).toBe("teacher");
  });

  it("one person never sees, changes or deletes another's talk", async () => {
    const db = await db2();
    await putTalk(put("t1", { title: "Ada's", kind: "lesson", keys: {} }), ada, { db });
    expect((await getTalk(req("t1"), bo, { db })).status).toBe(204);
    expect((await (await listTalks(bo, { db })).json()).talks).toEqual([]);
    await putTalk(put("t1", { title: "Bo's", kind: "lesson", keys: {} }), bo, { db });
    await deleteTalk(req("t1", { method: "DELETE" }), bo, { db });
    expect((await (await getTalk(req("t1"), ada, { db })).json()).title).toBe("Ada's");
  });

  it("refuses a bad id, a bad body, a body over the size cap, and a new talk past the cap", async () => {
    const db = await db2();
    for (const bad of ["../x", "a b", "x".repeat(81)]) {
      expect((await getTalk(req(bad), ada, { db })).status).toBe(400);
      expect((await putTalk(put(bad, { title: "x", kind: "lesson", keys: {} }), ada, { db })).status).toBe(400);
      expect((await deleteTalk(req(bad, { method: "DELETE" }), ada, { db })).status).toBe(400);
    }
    expect((await putTalk(put("t1", "not json"), ada, { db })).status).toBe(400);
    expect((await putTalk(put("t1", { title: "x", kind: "party", keys: {} }), ada, { db })).status).toBe(400);
    expect((await putTalk(put("t1", { title: "x", kind: "lesson", keys: { k: "v".repeat(TALK_BYTES) } }), ada, { db })).status).toBe(413);
    expect((await putTalk(new Request("http://x/api/talks/t1", { method: "PUT", body: new ReadableStream({ start(c) { c.error(new Error("cut")); } }), duplex: "half" } as RequestInit), ada, { db })).status).toBe(400);
    await db.insert(schema.talk).values(Array.from({ length: TALKS_MAX }, (_, i) => ({ userId: "u1", id: `full${i}`, title: "x", kind: "lesson", data: {} })));
    const over = await putTalk(put("t-new", { title: "x", kind: "lesson", keys: {} }), ada, { db });
    expect([over.status, await over.json()]).toEqual([409, { error: "too_many_talks", max: TALKS_MAX }]);
    expect((await putTalk(put("full3", { title: "still saves", kind: "lesson", keys: {} }), ada, { db })).status).toBe(200);
  });

  it("an old row with no keys reads as none; an empty path is a bad id", async () => {
    const db = await db2();
    await db.insert(schema.talk).values({ userId: "u1", id: "old", title: "x", kind: "lesson", data: {} });
    expect((await (await getTalk(req("old"), ada, { db })).json()).keys).toEqual({});
    expect((await getTalk(new Request("http://x/"), ada, { db })).status).toBe(400);
    expect(TALK_KEYS("t")).toEqual(Object.keys(talkKeys("t")));
  });
});

describe("talk sync (browser)", () => {
  const stores = (session: Record<string, string> = {}, local: Record<string, string> = {}) => ({ session: mem(session), local: mem(local) });
  const server = (body: unknown, ok = true) => vi.fn(async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 })) as unknown as typeof fetch;

  it("collects the talk's keys from where each lives, and names it for the list", () => {
    const s = stores({ "chalkify:roadmap:t": JSON.stringify({ title: "Water cycle" }), "chalkify:roadmap:u": "x" }, { "chalkify:pack:t": JSON.stringify({ product: { name: "Acme" } }) });
    const keys = collect("t", s);
    expect(Object.keys(keys).sort()).toEqual(["chalkify:pack:t", "chalkify:roadmap:t"]);
    expect(talkMeta("t", keys)).toEqual({ title: "Water cycle", kind: "demo" });
    expect(talkMeta("t", { "chalkify:pack:t": JSON.stringify({ product: { name: "Acme" } }) })).toEqual({ title: "Acme", kind: "demo" });
    expect(talkMeta("t", { "chalkify:roadmap:t": JSON.stringify({ title: "  " }) })).toEqual({ title: "Untitled talk", kind: "lesson" });
    expect(talkMeta("t", { "chalkify:roadmap:t": "{broken" })).toEqual({ title: "Untitled talk", kind: "board" });
    expect(talkMeta("t", { "chalkify:roadmap:t": JSON.stringify({ title: "x".repeat(200) }) }).title).toHaveLength(120);
    const blocked = { session: { ...mem(), getItem: () => { throw new Error("blocked"); } }, local: mem() };
    expect(collect("t", blocked)).toEqual({});
  });

  it("the fingerprint changes with any value and not with key order", () => {
    expect(fingerprint({ a: "1", b: "2" })).toBe(fingerprint({ b: "2", a: "1" }));
    expect(fingerprint({ a: "1" })).not.toBe(fingerprint({ a: "2" }));
    expect(fingerprint({})).toBe(fingerprint({}));
  });

  it("a browser with nothing takes the account's copy (keys put back where they live)", async () => {
    const s = stores();
    const f = server({ keys: { "chalkify:roadmap:t": "R", "chalkify:pack:t": "P" }, updatedAt: "2026-11-29T10:00:00.000Z" });
    expect(await hydrate("t", s, f)).toBe("taken");
    expect([s.session.m.get("chalkify:roadmap:t"), s.local.m.get("chalkify:pack:t")]).toEqual(["R", "P"]);
    expect(JSON.parse(s.local.m.get(MARK_KEY("t"))!).at).toBe("2026-11-29T10:00:00.000Z");
    expect(f).toHaveBeenCalledWith("/api/talks/t");
  });

  it("an untouched copy takes a newer account copy (keys the account dropped go too); a changed copy is kept", async () => {
    const s = stores({ "chalkify:roadmap:t": "R1", "chalkify:notes:t": "N1" });
    s.local.setItem(MARK_KEY("t"), JSON.stringify({ at: "2026-11-29T10:00:00.000Z", hash: fingerprint(collect("t", s)) }));
    expect(await hydrate("t", s, server({ keys: { "chalkify:roadmap:t": "R2" }, updatedAt: "2026-11-29T11:00:00.000Z" }))).toBe("taken");
    expect([s.session.m.get("chalkify:roadmap:t"), s.session.m.has("chalkify:notes:t")]).toEqual(["R2", false]);
    // Same time again: nothing newer.
    expect(await hydrate("t", s, server({ keys: { "chalkify:roadmap:t": "R3" }, updatedAt: "2026-11-29T11:00:00.000Z" }))).toBe("kept");
    // Changed here since: this browser's copy stays (and wins on its next save).
    s.session.setItem("chalkify:roadmap:t", "R-local");
    expect(await hydrate("t", s, server({ keys: { "chalkify:roadmap:t": "R4" }, updatedAt: "2026-11-29T12:00:00.000Z" }))).toBe("kept");
    expect(s.session.m.get("chalkify:roadmap:t")).toBe("R-local");
    // Something here but never saved before: kept.
    const fresh = stores({ "chalkify:roadmap:t": "mine" });
    expect(await hydrate("t", fresh, server({ keys: {}, updatedAt: "2026-11-29T12:00:00.000Z" }))).toBe("kept");
  });

  it("the account missing, failing, unreachable or odd never blocks: this browser's copy is kept", async () => {
    const s = stores();
    expect(await hydrate("t", s, server({ error: "not_found" }, false))).toBe("kept");
    expect(await hydrate("t", s, vi.fn(async () => new Response(null, { status: 204 })) as unknown as typeof fetch)).toBe("kept");
    expect(await hydrate("t", s, vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toBe("kept");
    expect(await hydrate("t", s, vi.fn(async () => new Response("<html>")) as unknown as typeof fetch)).toBe("kept");
    expect(await hydrate("t", s, server({ keys: {} }))).toBe("kept");
    s.local.setItem(MARK_KEY("t"), "{broken");
    expect(await hydrate("t", s, server({ keys: { "chalkify:roadmap:t": "R" }, updatedAt: "2026-11-29T12:00:00.000Z" }))).toBe("taken");
  });

  it("the mirror saves only when the talk changed, keeps a small body alive as the page closes, and retries after a failure", async () => {
    const s = stores({ "chalkify:roadmap:t": JSON.stringify({ title: "Water" }) });
    const calls: { url: string; init: RequestInit }[] = [];
    let ok = true;
    const f = vi.fn(async (url: string, init: RequestInit) => { calls.push({ url, init }); return ok ? Response.json({ updatedAt: "2026-11-29T10:00:00.000Z" }) : new Response("", { status: 500 }); }) as unknown as typeof fetch;
    const m = new TalkMirror("t", s, "u1", f);
    expect(await m.tick()).toBe(true);
    expect(calls[0]!.url).toBe("/api/talks/t");
    expect((calls[0]!.init.headers as Record<string, string>)["x-chalkify-owner"]).toBe("u1");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ title: "Water", kind: "lesson", keys: { "chalkify:roadmap:t": JSON.stringify({ title: "Water" }) } });
    expect(await m.tick()).toBe(false); // unchanged
    s.session.setItem("chalkify:roadmap:t", JSON.stringify({ title: "Water 2" }));
    ok = false;
    expect(await m.tick()).toBe(false);
    ok = true;
    expect(await m.tick(true)).toBe(true);
    expect(calls.at(-1)!.init.keepalive).toBe(true);
    s.local.setItem("chalkify:pack:t", "p".repeat(70_000));
    await m.tick(true);
    expect(calls.at(-1)!.init.keepalive).toBe(false); // too big to send while leaving
  });

  it("an empty talk sends nothing; a save already running is not doubled; an answer without a time still marks it", async () => {
    const f = vi.fn(async () => new Response("{}")) as unknown as typeof fetch;
    expect(await new TalkMirror("t", stores(), "u1", f).tick()).toBe(false);
    let release!: () => void;
    const slow = vi.fn(() => new Promise<Response>((ok) => { release = () => ok(new Response("not json")); })) as unknown as typeof fetch;
    const s = stores({ "chalkify:notes:t": "n" });
    const m = new TalkMirror("t", s, "u1", slow);
    const first = m.tick();
    expect(await m.tick()).toBe(false);
    release();
    expect(await first).toBe(true);
    expect(JSON.parse(s.local.m.get(MARK_KEY("t"))!).at).toMatch(/^\d{4}-/);
    const off = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    s.session.setItem("chalkify:notes:t", "n2");
    expect(await new TalkMirror("t", s, "u1", off).tick()).toBe(false);
  });

  it("the default fetch is the browser's, called the way the browser requires (not as a method)", async () => {
    const real = vi.fn(function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(Response.json({ updatedAt: "2026-11-29T10:00:00.000Z" }));
    });
    vi.stubGlobal("fetch", real);
    try {
      expect(await new TalkMirror("t", stores({ "chalkify:notes:t": "n" }), "u1").tick()).toBe(true);
      expect(await hydrate("t", stores())).toBe("kept");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("start ticks on its interval until stop; starting twice runs one timer", async () => {
    vi.useFakeTimers();
    try {
      const s = stores({ "chalkify:notes:t": "n" });
      const f = vi.fn(async () => Response.json({ updatedAt: "2026-11-29T10:00:00.000Z" })) as unknown as typeof fetch;
      const m = new TalkMirror("t", s, "u1", f, 1000);
      m.start(); m.start();
      await vi.advanceTimersByTimeAsync(1000);
      expect(f).toHaveBeenCalledTimes(1);
      m.stop(); m.stop();
      s.session.setItem("chalkify:notes:t", "n2");
      await vi.advanceTimersByTimeAsync(3000);
      expect(f).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("this browser belongs to one person", () => {
  const browser = (local: Record<string, string> = {}, session: Record<string, string> = {}) => {
    const dropped: string[] = [];
    const dbs = ["TLDRAW_DOCUMENT_v2chalkify-board:u1", "TLDRAW_DOCUMENT_v2chalkify-board:u1:talk-a", "TLDRAW_DOCUMENT_v2chalkify-board:u1:talk-b", "TLDRAW_DOCUMENT_v2chalkify-board:u12:talk-a", "chalkify-playback"];
    const b: BrowserData & { dropped: string[]; l: ReturnType<typeof mem>; s: ReturnType<typeof mem> } = { l: mem(local), s: mem(session), dropped, local: null!, session: null!, dropDb: async (n) => { dropped.push(n); }, dbNames: async () => dbs };
    b.local = b.l; b.session = b.s;
    return b;
  };

  it("each person has a board store per talk", () => {
    expect(boardKey("u1", "talk-a")).toBe("chalkify-board:u1:talk-a");
    expect(boardKey(null, "talk-a")).toBe("chalkify-board::talk-a");
    expect(tldrawDb(boardKey("u1", "talk-a"))).toBe("TLDRAW_DOCUMENT_v2chalkify-board:u1:talk-a");
  });

  it("the first person to use this browser keeps everything", async () => {
    const b = browser({ "chalkify:pack:t": "p" });
    expect(await claim(b, "u1")).toBe(false);
    expect([b.l.m.get(OWNER_KEY), b.l.m.has("chalkify:pack:t"), b.dropped]).toEqual(["u1", true, []]);
    expect(await claim(b, "u1")).toBe(false);
  });

  it("someone else signing in here: the last person's talks and recordings go, other sites' keys stay", async () => {
    const b = browser({ [OWNER_KEY]: "u1", "chalkify:pack:t": "p", "chalkify:synced:t": "m", "other-app": "keep" }, { "chalkify:roadmap:t": "r", "x": "keep" });
    expect(await claim(b, "u2")).toBe(true);
    expect([...b.l.m.keys()].sort()).toEqual([OWNER_KEY, "other-app"]);
    expect([...b.s.m.keys()]).toEqual(["x"]);
    expect(b.l.m.get(OWNER_KEY)).toBe("u2");
    expect(b.dropped).toEqual([RECORDINGS_DB]);
  });

  it("signing out takes their data and their board store off this browser", async () => {
    const b = browser({ [OWNER_KEY]: "u1", "chalkify:live:t": "l" });
    await release(b, "u1");
    expect([...b.l.m.keys()]).toEqual([]);
    // Every one of their talk boards, and the old one-per-person store; never another person's (u12 is not u1).
    expect(b.dropped).toEqual([RECORDINGS_DB, "TLDRAW_DOCUMENT_v2chalkify-board:u1", "TLDRAW_DOCUMENT_v2chalkify-board:u1:talk-a", "TLDRAW_DOCUMENT_v2chalkify-board:u1:talk-b"]);
    const nobody = browser();
    await wipe(nobody, null);
    expect(nobody.dropped).toEqual([RECORDINGS_DB]);
  });
});

describe("the real browser", () => {
  it("uses localStorage, sessionStorage and IndexedDB, and a delete resolves however it ends", async () => {
    const reqs: Record<string, (() => void) | null>[] = [];
    vi.stubGlobal("window", { localStorage: mem(), sessionStorage: mem() });
    vi.stubGlobal("indexedDB", { deleteDatabase: () => { const r = { onsuccess: null, onerror: null, onblocked: null }; reqs.push(r); return r; }, databases: async () => [{ name: "a" }, {}] });
    try {
      const b = browserData();
      expect(b.local).toBe(window.localStorage);
      expect(b.session).toBe(window.sessionStorage);
      const p = b.dropDb("x");
      reqs[0]!.onblocked!();
      await expect(p).resolves.toBeUndefined();
      expect(await b.dbNames()).toEqual(["a"]);
      // A browser that can't list them (or fails to): none, nothing breaks.
      vi.stubGlobal("indexedDB", { databases: () => Promise.reject(new Error("no")) });
      expect(await b.dbNames()).toEqual([]);
      vi.stubGlobal("indexedDB", {});
      expect(await b.dbNames()).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

void ({} as Stores);
