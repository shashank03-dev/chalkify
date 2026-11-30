import { describe, expect, it, vi } from "vitest";
import { deviceId, DOC_MARK, DocSaver, gunzip, gzip, incoming, loaded, readMark, writeMark } from "@/account/boardSync";
import type { SignedIn } from "@/server/auth";
import * as schema from "@/server/db/schema";
import { DOC_BYTES, docKey, getDoc, putDoc, removeDoc, storageLimit, storageUsed } from "@/server/doc";
import type { FileStore } from "@/server/storage";
import { testDb } from "./testDb";

const ada: SignedIn = { id: "u1", name: "Ada", email: "a@x.io", image: null, kind: null };

function memStore(): FileStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return { files, put: async (k, b) => void files.set(k, b), get: async (k) => files.get(k) ?? null, remove: async (ks) => ks.forEach((k) => files.delete(k)), list: async (p) => [...files.keys()].filter((k) => k.startsWith(p)) };
}
function marked(version: number, dirty: boolean) {
  const l = local();
  writeMark(l, "u1", "t1", { version, dirty });
  return l;
}
function local(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
async function seeded() {
  const { db } = await testDb();
  await db.insert(schema.user).values({ id: "u1", name: "Ada", email: "a@x.io" });
  return db;
}
const getReq = new Request("http://x/api/board/doc/t1");
const putReq = (body: Uint8Array | string, headers: Record<string, string> = {}) => new Request("http://x/api/board/doc/t1", { method: "PUT", body: body as BodyInit, headers });

describe("board document API", () => {
  it("saves the gzipped board, versions each save, and hands it back with its version and device", async () => {
    const db = await seeded();
    const store = memStore();
    const z = await gzip(JSON.stringify({ store: { "shape:a": {} } }));
    const first = await putDoc(putReq(z, { "x-doc-device": "laptop" }), ada, { db, store, limit: 1e9 });
    expect(await first.json()).toEqual({ version: 1 });
    expect(await (await putDoc(putReq(z, { "x-doc-device": "phone" }), ada, { db, store, limit: 1e9 })).json()).toEqual({ version: 2 });
    expect(store.files.has(docKey("u1", "t1"))).toBe(true);
    const got = await getDoc(getReq, ada, { db, store });
    expect([got.status, got.headers.get("x-doc-version"), got.headers.get("x-doc-device")]).toEqual([200, "2", "phone"]);
    expect(JSON.parse(await gunzip(new Uint8Array(await got.arrayBuffer())))).toEqual({ store: { "shape:a": {} } });
    expect(await storageUsed(db, "u1")).toBe(z.length);
  });

  it("each talk has its own board: saved, versioned and read apart; a bad talk id is refused; removing one leaves the other", async () => {
    const db = await seeded();
    const store = memStore();
    const at = (talk: string, init?: RequestInit) => new Request(`http://x/api/board/doc/${talk}`, init);
    const a = await gzip(JSON.stringify({ store: { "shape:a": {} } })), b = await gzip(JSON.stringify({ store: { "shape:b": {} } }));
    expect(await (await putDoc(at("t1", { method: "PUT", body: a as BodyInit }), ada, { db, store, limit: 1e9 })).json()).toEqual({ version: 1 });
    expect(await (await putDoc(at("t2", { method: "PUT", body: b as BodyInit }), ada, { db, store, limit: 1e9 })).json()).toEqual({ version: 1 });
    expect([...store.files.keys()].sort()).toEqual([docKey("u1", "t1"), docKey("u1", "t2")]);
    const read = async (talk: string) => JSON.parse(await gunzip(new Uint8Array(await (await getDoc(at(talk), ada, { db, store })).arrayBuffer())));
    expect([await read("t1"), await read("t2")]).toEqual([{ store: { "shape:a": {} } }, { store: { "shape:b": {} } }]);
    expect(await storageUsed(db, "u1")).toBe(a.length + b.length);
    expect((await getDoc(at("..%2Fx"), ada, { db, store })).status).toBe(400);
    expect((await putDoc(at("a%20b", { method: "PUT", body: a as BodyInit }), ada, { db, store, limit: 1e9 })).status).toBe(400);
    await removeDoc("u1", "t1", { db, store });
    await removeDoc("u1", "nope", { db, store });
    await removeDoc("u1", "t2", { db, store: null }); // no file store: the row still goes
    expect([(await getDoc(at("t1"), ada, { db, store })).status, [...store.files.keys()]]).toEqual([204, [docKey("u1", "t2")]]);
  });

  it("a board from before boards were per talk is read and saved at its old file", async () => {
    const db = await seeded();
    const store = memStore();
    const old = await gzip(JSON.stringify({ store: { "shape:old": {} } }));
    store.files.set("u/u1/board.json.gz", old);
    await db.insert(schema.doc).values({ userId: "u1", talk: "t1", file: "u/u1/board.json.gz", version: 4, bytes: old.length, device: "x" });
    expect((await getDoc(getReq, ada, { db, store })).headers.get("x-doc-version")).toBe("4");
    await putDoc(putReq(old), ada, { db, store, limit: 1e9 });
    expect([...store.files.keys()]).toEqual(["u/u1/board.json.gz"]);
  });

  it("nothing saved yet, or the file gone, is 204 (not an error); no file store is 503", async () => {
    const db = await seeded();
    const store = memStore();
    expect((await getDoc(getReq, ada, { db, store })).status).toBe(204);
    await db.insert(schema.doc).values({ userId: "u1", talk: "t1", file: "u/u1/board/t1.json.gz", version: 3, bytes: 10, device: "x" });
    expect((await getDoc(getReq, ada, { db, store })).status).toBe(204);
    expect((await getDoc(getReq, ada, { db, store: null })).status).toBe(503);
    expect((await putDoc(putReq(await gzip("{}")), ada, { db, store: null, limit: 1e9 })).status).toBe(503);
  });

  it("refuses what isn't gzip, a board over 4 MB (by header or by bytes), and one that would overfill their storage", async () => {
    const db = await seeded();
    const store = memStore();
    expect((await putDoc(putReq("{plain json}"), ada, { db, store, limit: 1e9 })).status).toBe(400);
    expect((await putDoc(putReq(await gzip("{}"), { "content-length": String(DOC_BYTES + 1) }), ada, { db, store, limit: 1e9 })).status).toBe(413);
    const big = new Uint8Array(DOC_BYTES + 10); big[0] = 0x1f; big[1] = 0x8b;
    expect((await putDoc(new Request("http://x/api/board/doc/t1", { method: "PUT", body: big }), ada, { db, store, limit: 1e10 })).status).toBe(413);
    await db.insert(schema.recording).values({ userId: "u1", talk: "t", header: {}, bytes: 990 });
    const z = await gzip("x".repeat(50));
    const full = await putDoc(putReq(z), ada, { db, store, limit: 1000 });
    expect([full.status, (await full.json()).error]).toEqual([507, "storage_full"]);
    expect(store.files.size).toBe(0);
    const cut = new Request("http://x/api/board/doc/t1", { method: "PUT", body: new ReadableStream({ start(c) { c.error(new Error("cut")); } }), duplex: "half" } as RequestInit);
    expect((await putDoc(cut, ada, { db, store, limit: 1e9 })).status).toBe(400);
  });

  it("replacing the board counts only the new size against the limit; the device name is capped", async () => {
    const db = await seeded();
    const store = memStore();
    const z = await gzip("y".repeat(10));
    await putDoc(putReq(z, { "x-doc-device": "d".repeat(100) }), ada, { db, store, limit: z.length });
    expect((await putDoc(putReq(z), ada, { db, store, limit: z.length })).status).toBe(200);
    const [row] = await db.select().from(schema.doc);
    expect(row!.device).toBe("unknown");
    expect(storageLimit({})).toBe(250_000_000);
    expect(storageLimit({ STORAGE_LIMIT_MB: "10" })).toBe(10_000_000);
  });
});

describe("board sync (browser)", () => {
  const res = (doc: unknown, version: string | null, ok = true) => vi.fn(async () => {
    const body = doc === undefined ? new Uint8Array() : typeof doc === "string" ? await gzip(doc) : await gzip(JSON.stringify(doc));
    return new Response(body as BodyInit, { status: ok ? 200 : 404, headers: version === null ? {} : { "x-doc-version": version } });
  }) as unknown as typeof fetch;

  it("a fresh browser takes the account's board; its version is remembered only once the board loaded it", async () => {
    const l = local();
    expect(await incoming("u1", "t1", l, res({ store: {} }, "4"))).toEqual({ document: { store: {} }, version: 4 });
    expect(readMark(l, "u1", "t1")).toBeNull();
    // Asked twice before loading (React runs effects twice in dev): still offered.
    expect(await incoming("u1", "t1", l, res({ store: {} }, "4"))).toEqual({ document: { store: {} }, version: 4 });
    loaded(l, "u1", "t1", 4);
    expect(readMark(l, "u1", "t1")).toEqual({ version: 4, dirty: false });
    expect(await incoming("u1", "t1", l, res({ store: {} }, "4"))).toBeNull();
  });

  it("keeps this browser's board when it has unsaved changes, is already as new, or the account has none or garbage", async () => {
    const dirty = marked(1, true);
    expect(await incoming("u1", "t1", dirty, res({}, "5"))).toBeNull();
    const same = marked(5, false);
    expect(await incoming("u1", "t1", same, res({}, "5"))).toBeNull();
    expect(await incoming("u1", "t1", local(), res({}, null, false))).toBeNull();
    expect(await incoming("u1", "t1", local(), vi.fn(async () => new Response(null, { status: 204 })) as unknown as typeof fetch)).toBeNull();
    expect(await incoming("u1", "t1", local(), res({}, "x"))).toBeNull();
    expect(await incoming("u1", "t1", local(), res("not json", "2"))).toBeNull();
    expect(await incoming("u1", "t1", local(), res("7", "2"))).toBeNull();
    expect(await incoming("u1", "t1", local(), vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "x-doc-version": "2" } })) as unknown as typeof fetch)).toBeNull();
    expect(await incoming("u1", "t1", local(), vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toBeNull();
    // An older account copy than this browser's: kept.
    const newer = marked(9, false);
    expect(await incoming("u1", "t1", newer, res({}, "5"))).toBeNull();
  });

  it("marks are per person and per talk, and survive bad storage", () => {
    const l = local({ [DOC_MARK("u1", "t1")]: "{broken" });
    expect(readMark(l, "u1", "t1")).toBeNull();
    writeMark(l, "u2", "t1", { version: 1, dirty: true });
    writeMark(l, "u1", "t2", { version: 5, dirty: false });
    expect([readMark(l, "u2", "t1"), readMark(l, "u1", "t1"), readMark(l, "u1", "t2")]).toEqual([{ version: 1, dirty: true }, null, { version: 5, dirty: false }]);
    expect(readMark(local({ [DOC_MARK("u1", "t1")]: JSON.stringify({ dirty: true }) }), "u1", "t1")).toBeNull();
    const full = { getItem: () => null, setItem: () => { throw new Error("full"); } };
    expect(() => writeMark(full, "u1", "t1", { version: 1, dirty: false })).not.toThrow();
  });

  it("the device id is made once and kept", () => {
    const l = local();
    const a = deviceId(l, () => "dev-1");
    expect([a, deviceId(l, () => "dev-2")]).toEqual(["dev-1", "dev-1"]);
    expect(deviceId({ getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } }, () => "x")).toBe("x");
    expect(deviceId(local())).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("saves a pause after the last change, marks it saved, and says nothing is unsaved after", async () => {
    vi.useFakeTimers();
    try {
      const l = local();
      const sent: { body: Uint8Array; headers: Record<string, string> }[] = [];
      const f = vi.fn(async (_u: string, init: RequestInit) => { sent.push({ body: init.body as Uint8Array, headers: init.headers as Record<string, string> }); return Response.json({ version: sent.length }); }) as unknown as typeof fetch;
      const problems: unknown[] = [];
      const s = new DocSaver("u1", "t1", l, () => ({ n: sent.length }), (p) => problems.push(p), f, 1000);
      s.changed(); s.changed();
      expect(readMark(l, "u1", "t1")).toEqual({ version: 0, dirty: true });
      await vi.advanceTimersByTimeAsync(999);
      expect(sent).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(10);
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      await vi.waitFor(() => expect(readMark(l, "u1", "t1")).toEqual({ version: 1, dirty: false }));
      expect(JSON.parse(await gunzip(sent[0]!.body))).toEqual({ n: 0 });
      expect(sent[0]!.headers["x-chalkify-owner"]).toBe("u1");
      expect(problems).toEqual([null]);
      expect(await s.save()).toBe(false); // nothing unsaved
      s.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a change while a save is on its way stays unsaved, and a second call waits for the first", async () => {
    const l = local();
    let finish!: () => void;
    const f = vi.fn(() => new Promise<Response>((ok) => { finish = () => ok(Response.json({ version: 7 })); })) as unknown as typeof fetch;
    const s = new DocSaver("u1", "t1", l, () => ({}), undefined, f, 60_000);
    s.changed();
    const first = s.save();
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    s.changed();
    const second = s.save();
    finish();
    expect([await first, await second]).toEqual([true, false]);
    expect(readMark(l, "u1", "t1")).toEqual({ version: 7, dirty: true });
    s.stop();
  });

  it("too big or storage full is reported; other failures and offline just leave it unsaved", async () => {
    const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    for (const [status, body, want] of [[413, { error: "too_large" }, ["too_large"]], [507, { error: "storage_full" }, ["storage_full"]], [500, { error: "x" }, []], [200, "nope", []]] as const) {
      const l = local();
      const problems: unknown[] = [];
      const s = new DocSaver("u1", "t1", l, () => ({}), (p) => problems.push(p), answer(status, body));
      s.changed(); s.stop();
      expect(await s.save()).toBe(false);
      expect(problems).toEqual(want);
      expect(readMark(l, "u1", "t1")!.dirty).toBe(true);
    }
    const html = new DocSaver("u1", "t1", local(), () => ({}), undefined, vi.fn(async () => new Response("<html>", { status: 502 })) as unknown as typeof fetch);
    html.changed(); html.stop();
    expect(await html.save()).toBe(false); // a proxy's error page, not JSON
    const quiet = new DocSaver("u1", "t1", local(), () => ({}), undefined, answer(413, { error: "too_large" }));
    quiet.changed(); quiet.stop();
    expect(await quiet.save()).toBe(false); // no one listening for problems: still no throw
    const l = local();
    const s = new DocSaver("u1", "t1", l, () => ({}), undefined, vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch);
    s.changed(); s.stop();
    expect(await s.save()).toBe(false);
  });

  it("two boards on one browser (React's dev double mount): an old one never clears what the live one changed", async () => {
    const l = local();
    const sent: string[] = [];
    const f = vi.fn(async (_u: string, init: RequestInit) => { sent.push(await gunzip(init.body as Uint8Array)); return Response.json({ version: sent.length }); }) as unknown as typeof fetch;
    let t = 1000;
    const old = new DocSaver("u1", "t1", l, () => "old", undefined, f, 60_000, () => t);
    const live = new DocSaver("u1", "t1", l, () => "live", undefined, f, 60_000, () => t);
    old.changed();
    const oldSave = old.save();   // the old board reads its copy now...
    t += 5;
    live.changed();               // ...and the live board changes while that save is on its way
    expect(await oldSave).toBe(true);
    expect(readMark(l, "u1", "t1")!.dirty).toBe(true); // the live change is still unsaved
    old.dispose();
    old.changed();                // a late event for the old board: ignored
    expect(await old.save()).toBe(false);
    expect(await live.save()).toBe(true);
    expect(sent.map((x) => JSON.parse(x))).toEqual(["old", "live"]);
    expect(readMark(l, "u1", "t1")).toEqual({ version: 2, dirty: false });
    live.dispose();
  });

  it("changes in the same millisecond still count as after a save that read earlier", async () => {
    const l = local();
    const f = vi.fn(async () => Response.json({ version: 1 })) as unknown as typeof fetch;
    const s = new DocSaver("u1", "t1", l, () => ({}), undefined, f, 60_000, () => 42);
    s.changed();
    const p = s.save();
    s.changed();
    await p;
    expect(readMark(l, "u1", "t1")!.dirty).toBe(true);
    s.dispose();
  });

  it("the mark wiped while a save is on its way (signed out): the save still lands, marked saved", async () => {
    const l = local();
    let finish!: () => void;
    const f = vi.fn(() => new Promise<Response>((ok) => { finish = () => ok(Response.json({ version: 4 })); })) as unknown as typeof fetch;
    const s = new DocSaver("u1", "t1", l, () => ({}), undefined, f, 60_000);
    s.changed();
    const p = s.save();
    await vi.waitFor(() => expect(f).toHaveBeenCalled());
    l.m.clear();
    finish();
    expect(await p).toBe(true);
    expect(readMark(l, "u1", "t1")).toEqual({ version: 4, dirty: false });
    s.dispose();
  });

  it("a mark written by an older build (no times) reads as saved", () => {
    expect(readMark(local({ [DOC_MARK("u1", "t1")]: JSON.stringify({ version: 3, dirty: true }) }), "u1", "t1")).toEqual({ version: 3, dirty: false });
  });

  it("flush saves at once instead of waiting; the default fetch is the browser's, called properly", async () => {
    const real = vi.fn(function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(Response.json({ version: 1 }));
    });
    vi.stubGlobal("fetch", real);
    try {
      const l = local();
      const s = new DocSaver("u1", "t1", l, () => ({}));
      s.changed();
      s.flush();
      await vi.waitFor(() => expect(readMark(l, "u1", "t1")).toEqual({ version: 1, dirty: false }));
      expect(await incoming("u1", "t1", local())).toBeNull(); // the stub sends no version header
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
