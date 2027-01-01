import { describe, expect, it, vi } from "vitest";
import { CloudChunks, decodeChunk, encodeChunk, MirroredChunks } from "@/account/recordings";
import { MemoryChunks, type Chunk, type Header } from "@/playback/chunks";
import type { SignedIn } from "@/server/auth";
import * as schema from "@/server/db/schema";
import { storageUsed } from "@/server/doc";
import { CHUNK_BYTES, chunkKey, CHUNKS_MAX, deleteRecording, getRecording, HEADER_BYTES, listRecordings, pathOf, putChunk, putHeader, RECORDINGS_MAX } from "@/server/recordings";
import type { FileStore } from "@/server/storage";
import { testDb } from "./testDb";

const ada: SignedIn = { id: "u1", name: "Ada", email: "a@x.io", image: null, kind: null };
const bo: SignedIn = { ...ada, id: "u2" };
const head = (talk = "t1", more: Partial<Header> = {}): Header => ({ talk, startedAt: 1_000, durationMs: 5_000, segs: [{ seg: 0, at: 0, mime: "audio/webm" }], ...more });
const chunk = (seg: number, seq: number, audio?: number[]): Chunk => ({ talk: "t1", seg, seq, events: [{ t: seq * 5000, k: "line", text: `line ${seq}` }], ...(audio ? { audio: new Uint8Array(audio).buffer } : {}) });

function memStore(): FileStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return { files, put: async (k, b) => void files.set(k, b), get: async (k) => files.get(k) ?? null, remove: async (ks) => ks.forEach((k) => files.delete(k)), list: async (p) => [...files.keys()].filter((k) => k.startsWith(p)) };
}
async function seeded() {
  const { db } = await testDb();
  await db.insert(schema.user).values([{ id: "u1", name: "Ada", email: "a@x.io" }, { id: "u2", name: "Bo", email: "b@x.io" }]);
  return db;
}
const at = (p: string, init?: RequestInit) => new Request(`http://x/api/recordings/${p}`, init);

describe("the chunk on the wire", () => {
  it("round-trips events and audio (bytes or a Blob); a chunk without audio has none", async () => {
    const c = chunk(1, 2, [9, 8, 7]);
    expect(decodeChunk(await encodeChunk(c))).toEqual(c);
    const blob = { ...chunk(0, 0), audio: new Blob([new Uint8Array([1, 2])]) };
    expect(new Uint8Array(decodeChunk(await encodeChunk(blob))!.audio as ArrayBuffer)).toEqual(new Uint8Array([1, 2]));
    expect(decodeChunk(await encodeChunk(chunk(0, 1)))).toEqual(chunk(0, 1));
  });
  it("anything that isn't a chunk reads as null", async () => {
    const good = await encodeChunk(chunk(0, 0));
    for (const bad of [new Uint8Array([1]), new Uint8Array([0, 0, 0, 99, 1]), new Uint8Array([0, 0, 0, 2, 123, 125]), new Uint8Array([0, 0, 0, 1, 120])]) expect(decodeChunk(bad)).toBeNull();
    const wrong = new TextEncoder().encode(JSON.stringify({ talk: 1, seg: 0, seq: 0, events: [] }));
    const w = new Uint8Array(4 + wrong.length); new DataView(w.buffer).setUint32(0, wrong.length); w.set(wrong, 4);
    expect(decodeChunk(w)).toBeNull();
    expect(decodeChunk(good.subarray(0))).not.toBeNull();
  });
});

describe("recordings API", () => {
  it("reads its path: a talk, or a talk with a chunk", () => {
    expect(pathOf(at("t1"))).toEqual({ talk: "t1" });
    expect(pathOf(at("t1/0/12"))).toEqual({ talk: "t1", seg: 0, seq: 12 });
    for (const bad of ["", "t1/0", "t1/0/1/2", "t%2F1", "t1/x/1", "t1/1/1234567", "a b"]) expect(pathOf(at(bad)), bad).toBeNull();
  });

  it("saves a header and chunks, lists and plays them back, counts their bytes, and deletes them with their files", async () => {
    const db = await seeded();
    const store = memStore();
    expect((await putHeader(at("t1", { method: "PUT", body: JSON.stringify(head()) }), ada, { db })).status).toBe(200);
    const bytes = await encodeChunk(chunk(0, 0, [1, 2, 3]));
    expect(await (await putChunk(at("t1/0/0", { method: "PUT", body: (bytes) as BodyInit }), ada, { db, store, limit: 1e9 })).json()).toEqual({ seg: 0, seq: 0 });
    await putChunk(at("t1/0/1", { method: "PUT", body: (await encodeChunk(chunk(0, 1))) as BodyInit }), ada, { db, store, limit: 1e9 });
    // The same chunk again replaces it, and its bytes aren't counted twice.
    await putChunk(at("t1/0/0", { method: "PUT", body: (bytes) as BodyInit }), ada, { db, store, limit: 1e9 });
    const meta = await (await getRecording(at("t1"), ada, { db, store })).json();
    expect(meta.header).toEqual(head());
    expect(meta.chunks).toEqual([{ seg: 0, seq: 0 }, { seg: 0, seq: 1 }]);
    expect(await storageUsed(db, "u1")).toBe(meta.bytes);
    const one = await getRecording(at("t1/0/0"), ada, { db, store });
    expect(decodeChunk(new Uint8Array(await one.arrayBuffer()))).toEqual(chunk(0, 0, [1, 2, 3]));
    expect((await (await listRecordings(ada, { db })).json()).recordings).toEqual([{ ...head(), bytes: meta.bytes }]);
    await deleteRecording(at("t1", { method: "DELETE" }), ada, { db, store });
    expect(await (await getRecording(at("t1"), ada, { db, store })).json()).toEqual({ header: null, bytes: 0, chunks: [] });
    expect(store.files.size).toBe(0);
    expect(await storageUsed(db, "u1")).toBe(0);
  });

  it("a new board asks for its recording before the mic starts: an empty answer (200), not a 404", async () => {
    const db = await seeded();
    const res = await getRecording(at("fresh-talk"), ada, { db, store: memStore() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ header: null, bytes: 0, chunks: [] });
  });

  it("the list can be scoped to one talk: only that talk's recording comes back", async () => {
    const db = await seeded();
    await putHeader(at("t1", { method: "PUT", body: JSON.stringify(head()) }), ada, { db });
    await putHeader(at("t2", { method: "PUT", body: JSON.stringify({ ...head(), talk: "t2" }) }), ada, { db });
    expect((await (await listRecordings(ada, { db })).json()).recordings).toHaveLength(2);
    expect((await (await listRecordings(ada, { db }, "t2")).json()).recordings.map((h: { talk: string }) => h.talk)).toEqual(["t2"]);
  });

  it("a chunk can come before its header; it isn't listed until the header comes", async () => {
    const db = await seeded();
    const store = memStore();
    await putChunk(at("t1/0/0", { method: "PUT", body: (await encodeChunk(chunk(0, 0))) as BodyInit }), ada, { db, store, limit: 1e9 });
    expect((await (await listRecordings(ada, { db })).json()).recordings).toEqual([]);
    await putHeader(at("t1", { method: "PUT", body: JSON.stringify(head()) }), ada, { db });
    expect((await (await listRecordings(ada, { db })).json()).recordings).toHaveLength(1);
  });

  it("one person's recordings are theirs alone", async () => {
    const db = await seeded();
    const store = memStore();
    await putHeader(at("t1", { method: "PUT", body: JSON.stringify(head()) }), ada, { db });
    await putChunk(at("t1/0/0", { method: "PUT", body: (await encodeChunk(chunk(0, 0))) as BodyInit }), ada, { db, store, limit: 1e9 });
    // Someone else's talk reads exactly like one with no recording yet: nothing, and no hint that it exists.
    expect(await (await getRecording(at("t1"), bo, { db, store })).json()).toEqual({ header: null, bytes: 0, chunks: [] });
    expect((await (await listRecordings(bo, { db }, "t1")).json()).recordings).toEqual([]);
    expect((await getRecording(at("t1/0/0"), bo, { db, store })).status).toBe(404);
    await deleteRecording(at("t1", { method: "DELETE" }), bo, { db, store });
    expect((await getRecording(at("t1"), ada, { db, store })).status).toBe(200);
    expect(store.files.has(chunkKey("u1", "t1", 0, 0))).toBe(true);
  });

  it("a person keeps at most RECORDINGS_MAX recordings and CHUNKS_MAX chunks: one more is refused, what they have still saves", async () => {
    const { db, pg } = await testDb();
    await db.insert(schema.user).values({ id: "u1", name: "Ada", email: "a@x.io" });
    const store = memStore();
    // Rows straight in: tiny chunks or bare headers cost almost no storage, so only a count keeps the database whole.
    await pg.query(`insert into recording (user_id, talk, header) select 'u1', 'r' || g, '{}'::jsonb from generate_series(1, ${RECORDINGS_MAX}) g`);
    const one = await putHeader(at("t1", { method: "PUT", body: JSON.stringify(head()) }), ada, { db });
    expect([one.status, (await one.json()).error]).toEqual([409, "too_many_recordings"]);
    const first = await putChunk(at("t1/0/0", { method: "PUT", body: "x" }), ada, { db, store, limit: 1e9 });
    expect([first.status, (await first.json()).error]).toEqual([409, "too_many_recordings"]);
    expect((await putHeader(at("r1", { method: "PUT", body: JSON.stringify(head("r1")) }), ada, { db })).status).toBe(200);
    await pg.query(`insert into recording_chunk (user_id, talk, seg, seq, bytes) select 'u1', 'r1', 0, g, 1 from generate_series(1, ${CHUNKS_MAX}) g`);
    const more = await putChunk(at("r1/1/0", { method: "PUT", body: "x" }), ada, { db, store, limit: 1e9 });
    expect([more.status, (await more.json()).error]).toEqual([409, "too_many_chunks"]);
    expect((await putChunk(at("r1/0/1", { method: "PUT", body: "y" }), ada, { db, store, limit: 1e9 })).status).toBe(200); // a chunk they have, sent again
    expect(store.files.size).toBe(1);
  });

  it("refuses bad paths, bad headers, empty or oversized chunks, chunks that would overfill storage, and works without storage only for headers", async () => {
    const db = await seeded();
    const store = memStore();
    expect((await putHeader(at("t1/0/0", { method: "PUT", body: "{}" }), ada, { db })).status).toBe(400);
    expect((await putHeader(at("t1", { method: "PUT", body: "x".repeat(HEADER_BYTES + 1) }), ada, { db })).status).toBe(413);
    expect((await putHeader(at("t1", { method: "PUT", body: "not json" }), ada, { db })).status).toBe(400);
    expect((await putHeader(at("t1", { method: "PUT", body: JSON.stringify(head("t2")) }), ada, { db })).status).toBe(400);
    const cut = (p: string) => new Request(`http://x/api/recordings/${p}`, { method: "PUT", body: new ReadableStream({ start(c) { c.error(new Error("cut")); } }), duplex: "half" } as RequestInit);
    expect((await putHeader(cut("t1"), ada, { db })).status).toBe(400);
    expect((await putChunk(at("t1", { method: "PUT", body: "x" }), ada, { db, store, limit: 1e9 })).status).toBe(400);
    expect((await putChunk(at("t1/0/0", { method: "PUT", body: "" }), ada, { db, store, limit: 1e9 })).status).toBe(400);
    expect((await putChunk(cut("t1/0/0"), ada, { db, store, limit: 1e9 })).status).toBe(400);
    expect((await putChunk(at("t1/0/0", { method: "PUT", body: "x", headers: { "content-length": String(CHUNK_BYTES + 1) } }), ada, { db, store, limit: 1e9 })).status).toBe(413);
    expect((await putChunk(at("t1/0/0", { method: "PUT", body: new Uint8Array(CHUNK_BYTES + 1) }), ada, { db, store, limit: 1e10 })).status).toBe(413);
    const full = await putChunk(at("t1/0/0", { method: "PUT", body: new Uint8Array(500) }), ada, { db, store, limit: 100 });
    expect([full.status, (await full.json()).error]).toEqual([507, "storage_full"]);
    expect((await putChunk(at("t1/0/0", { method: "PUT", body: "x" }), ada, { db, store: null, limit: 1e9 })).status).toBe(503);
    expect((await getRecording(at("t1/0/0"), ada, { db, store: null })).status).toBe(503);
    expect((await getRecording(at("t1/0/9"), ada, { db, store })).status).toBe(404);
    expect((await getRecording(at("a b"), ada, { db, store })).status).toBe(400);
    expect((await deleteRecording(at("t1/0/0", { method: "DELETE" }), ada, { db, store })).status).toBe(400);
    expect((await deleteRecording(at("t1", { method: "DELETE" }), ada, { db, store: null })).status).toBe(200);
  });
});

/** A fake account: the real handlers on a test database, reached through fetch. */
async function account(who: SignedIn = ada) {
  const db = await seeded();
  const store = memStore();
  const d = { db, store, limit: 1e9 };
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const req = new Request(`http://x${url}`, init);
    if (url === "/api/recordings") return listRecordings(who, d);
    if (req.method === "GET") return getRecording(req, who, d);
    if (req.method === "DELETE") return deleteRecording(req, who, d);
    return pathOf(req)?.seg === undefined ? putHeader(req, who, d) : putChunk(req, who, d);
  }) as unknown as typeof fetch;
  return { f, db, store };
}

describe("recordings in the account (browser)", () => {
  it("the account as a chunk store: header, chunks, list, remove; writes say whose they are", async () => {
    const { f } = await account();
    const cloud = new CloudChunks("u1", f);
    await cloud.putHeader(head());
    await cloud.putChunk(chunk(0, 1, [5]));
    await cloud.putChunk(chunk(0, 0));
    expect(await cloud.header("t1")).toEqual(head());
    expect(await cloud.chunks("t1")).toEqual([chunk(0, 0), chunk(0, 1, [5])]);
    expect((await cloud.talks()).map((h) => h.talk)).toEqual(["t1"]);
    expect(((f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls.find((c) => c[1]?.method === "PUT")![1].headers as Record<string, string>)["x-chalkify-owner"]).toBe("u1");
    await cloud.remove("t1");
    expect(await cloud.header("t1")).toBeNull();
    expect(await cloud.list("t1")).toEqual([]);
  });

  it("the account failing or odd reads as empty; refused writes throw with the status", async () => {
    const down = new CloudChunks("u1", vi.fn(async () => new Response("<html>", { status: 502 })) as unknown as typeof fetch);
    expect([await down.header("t"), await down.list("t"), await down.talks()]).toEqual([null, [], []]);
    await expect(down.putHeader(head())).rejects.toMatchObject({ status: 502 });
    await expect(down.remove("t")).rejects.toThrow("account 502");
    const offline = new CloudChunks("u1", vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch);
    expect([await offline.header("t"), await offline.list("t"), await offline.talks(), await offline.chunks("t")]).toEqual([null, [], [], []]);
    const odd = new CloudChunks("u1", vi.fn(async () => new Response("not json")) as unknown as typeof fetch);
    expect([await odd.header("t"), await odd.list("t"), await odd.talks()]).toEqual([null, [], []]);
    const noStart = new CloudChunks("u1", vi.fn(async () => Response.json({ header: {} })) as unknown as typeof fetch);
    expect(await noStart.header("t")).toBeNull();
    // A listed chunk whose bytes are gone or broken is skipped, not a failed playback.
    const holes = new CloudChunks("u1", vi.fn(async (u: string) => (u.endsWith("/t") ? Response.json({ chunks: [{ seg: 0, seq: 0 }, { seg: 0, seq: 1 }] }) : u.endsWith("/0/0") ? new Response("", { status: 404 }) : new Response(new Uint8Array([1])))) as unknown as typeof fetch);
    expect(await holes.chunks("t")).toEqual([]);
    const dropped = new CloudChunks("u1", vi.fn(async (u: string) => { if (u.endsWith("/t")) return Response.json({ chunks: [{ seg: 0, seq: 0 }] }); throw new Error("offline mid-way"); }) as unknown as typeof fetch);
    expect(await dropped.chunks("t")).toEqual([]);
  });

  it("the mirror writes here first and the account behind it; reads join both", async () => {
    const { f } = await account();
    const local = new MemoryChunks();
    const m = new MirroredChunks(local, new CloudChunks("u1", f));
    await m.putHeader(head());
    await m.putChunk(chunk(0, 0));
    expect(await local.header("t1")).toEqual(head());
    await m.settled();
    expect(m.failed).toBe(0);
    // Another device carried the talk on: its chunk is only in the account.
    await new CloudChunks("u1", f).putChunk(chunk(1, 0, [3]));
    expect(await m.chunks("t1")).toEqual([chunk(0, 0), chunk(1, 0, [3])]);
    // A browser that has nothing reads the account's.
    const fresh = new MirroredChunks(new MemoryChunks(), new CloudChunks("u1", f));
    expect(await fresh.header("t1")).toEqual(head());
    expect((await fresh.talks()).map((h) => h.talk)).toEqual(["t1"]);
    await local.putHeader(head("t0", { startedAt: 500 }));
    expect((await m.talks()).map((h) => h.talk)).toEqual(["t1", "t0"]);
    await m.remove("t1");
    expect([await local.header("t1"), await new CloudChunks("u1", f).header("t1")]).toEqual([null, null]);
  });

  it("account writes failing never fail the recording; full storage is said; resync sends what's missing", async () => {
    const { f } = await account();
    let up = false;
    const flaky = vi.fn(async (u: string, init?: RequestInit) => (up || init?.method !== "PUT" ? f(u, init) : new Response("{}", { status: 503 }))) as unknown as typeof fetch;
    const local = new MemoryChunks();
    const full = vi.fn();
    const m = new MirroredChunks(local, new CloudChunks("u1", flaky), full);
    await m.putHeader(head());
    await m.putChunk(chunk(0, 0));
    await m.putChunk(chunk(0, 1));
    await m.settled();
    expect(m.failed).toBe(3);
    expect(full).not.toHaveBeenCalled();
    up = true;
    expect(await m.resync()).toBe(2);
    expect(await new CloudChunks("u1", f).chunks("t1")).toEqual([chunk(0, 0), chunk(0, 1)]);
    expect(await m.resync()).toBe(0);
    const fullUp = new MirroredChunks(new MemoryChunks(), new CloudChunks("u1", vi.fn(async () => new Response("{}", { status: 507 })) as unknown as typeof fetch), full);
    await fullUp.putChunk(chunk(0, 0));
    await fullUp.settled();
    expect(full).toHaveBeenCalledTimes(1);
    await fullUp.local.putHeader(head());
    expect(await fullUp.resync()).toBe(0);
    expect(full).toHaveBeenCalledTimes(2);
    const down = new MirroredChunks(local, new CloudChunks("u1", vi.fn(async () => new Response("{}", { status: 500 })) as unknown as typeof fetch));
    expect(await down.resync()).toBe(0);
    expect(await down.chunks("t1")).toHaveLength(2);
    const quiet = new MirroredChunks(new MemoryChunks(), new CloudChunks("u1", vi.fn(async () => new Response("{}", { status: 507 })) as unknown as typeof fetch));
    await quiet.putChunk(chunk(0, 0));
    await quiet.settled();
    expect(quiet.failed).toBe(1);
  });

  it("asking the account for a header gives up after a moment, so recording never starts late", async () => {
    const slow = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_ok, fail) => { init!.signal!.addEventListener("abort", () => fail(new DOMException("timed out", "TimeoutError"))); })) as unknown as typeof fetch;
    const t = Date.now();
    expect(await new CloudChunks("u1", slow).header("t1", 50)).toBeNull();
    expect(Date.now() - t).toBeLessThan(1000);
    expect((slow as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal);
    // The board's recorder asks through the mirror with the short wait; it starts a new recording when time is up.
    const m = new MirroredChunks(new MemoryChunks(), new CloudChunks("u1", slow), undefined, 50);
    expect(await m.header("t1")).toBeNull();
  });

  it("the board asks ahead: the mic finds the account's header ready, or starts at once if it hasn't come", async () => {
    const { f } = await account();
    await new CloudChunks("u1", f).putHeader(head());
    const m = new MirroredChunks(new MemoryChunks(), new CloudChunks("u1", f), undefined, 1500, 30);
    m.prefetch("t1");
    m.prefetch("t1"); // asked once
    expect(await m.header("t1")).toEqual(head());
    const never = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const slow = new MirroredChunks(new MemoryChunks(), new CloudChunks("u1", never), undefined, 1500, 30);
    slow.prefetch("t9");
    const t = Date.now();
    expect(await slow.header("t9")).toBeNull();
    expect(Date.now() - t).toBeLessThan(500);
    // This browser's own header always wins, asked ahead or not.
    const local = new MemoryChunks();
    await local.putHeader(head("t9", { startedAt: 7 }));
    const mine = new MirroredChunks(local, new CloudChunks("u1", never), undefined, 1500, 30);
    mine.prefetch("t9");
    expect((await mine.header("t9"))!.startedAt).toBe(7);
  });

  it("the account down while reading: this browser's copy still plays", async () => {
    const local = new MemoryChunks();
    await local.putHeader(head());
    await local.putChunk(chunk(0, 0));
    const broken = new CloudChunks("u1");
    vi.spyOn(broken, "chunks").mockRejectedValue(new Error("down"));
    vi.spyOn(broken, "talks").mockRejectedValue(new Error("down"));
    const m = new MirroredChunks(local, broken);
    expect(await m.chunks("t1")).toEqual([chunk(0, 0)]);
    expect((await m.talks()).map((h) => h.talk)).toEqual(["t1"]);
  });

  it("the default fetch is the browser's, called properly", async () => {
    vi.stubGlobal("fetch", vi.fn(function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(Response.json({ recordings: [] }));
    }));
    try {
      expect(await new CloudChunks("u1").talks()).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
