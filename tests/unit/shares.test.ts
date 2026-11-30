import { describe, expect, it } from "vitest";
import type { SignedIn } from "@/server/auth";
import * as schema from "@/server/db/schema";
import { chunkKey } from "@/server/recordings";
import { newToken, publicHandler, shareHandler, sharedTalk } from "@/server/shares";
import type { FileStore } from "@/server/storage";
import { deleteTalk } from "@/server/talks";
import { testDb } from "./testDb";

const ada: SignedIn = { id: "u1", name: "Ada", email: "a@x.io", image: null, kind: null };
const bo: SignedIn = { id: "u2", name: "Bo", email: "b@x.io", image: null, kind: null };

function memStore(files = new Map<string, Uint8Array>()): FileStore & { files: Map<string, Uint8Array> } {
  return { files, put: async (k, b) => void files.set(k, b), get: async (k) => files.get(k) ?? null, remove: async (ks) => ks.forEach((k) => files.delete(k)), list: async () => [] };
}
async function seeded() {
  const { db } = await testDb();
  await db.insert(schema.user).values([{ id: "u1", name: "Ada", email: "a@x.io" }, { id: "u2", name: "Bo", email: "b@x.io" }]);
  await db.insert(schema.talk).values([
    { userId: "u1", id: "t1", title: "Water cycle", kind: "lesson", data: { keys: { "chalkify:log:t1": "secret words said" } } },
    { userId: "u1", id: "t2", title: "Private one", kind: "lesson", data: {} },
  ]);
  return db;
}
const own = (method: string, talk = "t1") => new Request(`http://x/api/shares/${talk}`, { method });
const pub = (path: string) => new Request(`http://x/api/s/${path}`);
let n = 0;
const tokens = () => `tok${String(n++).padStart(19, "0")}`;

describe("share links", () => {
  it("a token is 22 URL-safe characters from 128 random bits", () => {
    expect(newToken()).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(newToken(() => Buffer.alloc(16, 255))).toBe("_____________________w");
    expect(newToken()).not.toBe(newToken());
  });

  it("the owner makes one link per talk (asking again or twice at once gives the same), reads it, and stops it", async () => {
    const db = await seeded();
    expect(await (await shareHandler(own("GET"), ada, { db }, tokens)).json()).toEqual({ token: null });
    const [a, b] = await Promise.all([shareHandler(own("POST"), ada, { db }, tokens), shareHandler(own("POST"), ada, { db }, tokens)]);
    const t = (await a.json()).token as string;
    expect((await b.json()).token).toBe(t);
    expect(await (await shareHandler(own("GET"), ada, { db }, tokens)).json()).toEqual({ token: t });
    expect(await sharedTalk(db, t)).toMatchObject({ userId: "u1", talk: "t1", title: "Water cycle" });
    await shareHandler(own("DELETE"), ada, { db }, tokens);
    expect(await sharedTalk(db, t)).toBeNull();
    // A new link is a new address: the old one stays dead.
    const again = (await (await shareHandler(own("POST"), ada, { db }, tokens)).json()).token;
    expect(again).not.toBe(t);
  });

  it("only a talk the account has can be shared; someone else's talk is not theirs to share or stop; bad ids refused", async () => {
    const db = await seeded();
    expect((await shareHandler(own("POST", "nope"), ada, { db }, tokens)).status).toBe(404);
    const t = (await (await shareHandler(own("POST"), ada, { db }, tokens)).json()).token;
    expect((await shareHandler(own("POST"), bo, { db }, tokens)).status).toBe(404);
    await shareHandler(own("DELETE"), bo, { db }, tokens);
    expect(await sharedTalk(db, t)).not.toBeNull();
    expect((await shareHandler(own("GET", "a%20b"), ada, { db }, tokens)).status).toBe(400);
  });

  it("the public reads that talk's board and recording through the token, nothing else, never indexed", async () => {
    const db = await seeded();
    const store = memStore(new Map([["u/u1/board/t1.json.gz", new Uint8Array([31, 139, 1])], ["u/u1/board/t2.json.gz", new Uint8Array([9])], [chunkKey("u1", "t1", 0, 1), new Uint8Array([7, 7])]]));
    await db.insert(schema.doc).values([{ userId: "u1", talk: "t1", file: "u/u1/board/t1.json.gz", version: 1, bytes: 3, device: "d" }, { userId: "u1", talk: "t2", file: "u/u1/board/t2.json.gz", version: 1, bytes: 1, device: "d" }]);
    await db.insert(schema.recording).values({ userId: "u1", talk: "t1", header: { talk: "t1", startedAt: 5, durationMs: 9, segs: [] }, bytes: 2 });
    await db.insert(schema.recordingChunk).values({ userId: "u1", talk: "t1", seg: 0, seq: 1, bytes: 2 });
    const t = (await (await shareHandler(own("POST"), ada, { db }, tokens)).json()).token;

    const board = await publicHandler(pub(`${t}/board`), { db, store });
    expect([board.status, [...new Uint8Array(await board.arrayBuffer())], board.headers.get("x-robots-tag")]).toEqual([200, [31, 139, 1], "noindex, nofollow"]);
    const rec = await publicHandler(pub(`${t}/rec`), { db, store });
    expect(await rec.json()).toEqual({ header: { talk: "t1", startedAt: 5, durationMs: 9, segs: [] }, chunks: [{ seg: 0, seq: 1 }] });
    const chunk = await publicHandler(pub(`${t}/rec/0/1`), { db, store });
    expect([chunk.status, [...new Uint8Array(await chunk.arrayBuffer())]]).toEqual([200, [7, 7]]);
    // Nothing that isn't board or recording (the log, notes), no other talk, no path tricks.
    for (const p of [`${t}/log`, `${t}`, `${t}/rec/0`, `${t}/rec/0/2`, `${t}/rec/x/1`, `${t}/board/extra`, `${t}/../t2/board`, "short/board", `${"A".repeat(22)}/board`]) {
      expect((await publicHandler(pub(p), { db, store })).status, p).toBe(404);
    }
    expect((await publicHandler(pub(`${t}/rec/0/1`), { db, store: null })).status).toBe(404);
    expect((await publicHandler(new Request("http://x/api/s"), { db, store })).status).toBe(404);
  });

  it("a shared talk with no board or recording yet answers 204; removing the talk kills its link; a deleted account's links die", async () => {
    const db = await seeded();
    const store = memStore();
    const t = (await (await shareHandler(own("POST"), ada, { db }, tokens)).json()).token;
    expect((await publicHandler(pub(`${t}/board`), { db, store })).status).toBe(204);
    expect((await publicHandler(pub(`${t}/board`), { db, store: null })).status).toBe(204);
    await db.insert(schema.recording).values({ userId: "u1", talk: "t1", header: {}, bytes: 0 }); // chunks came before the header
    expect((await publicHandler(pub(`${t}/rec`), { db, store })).status).toBe(204);
    await deleteTalk(new Request("http://x/api/talks/t1", { method: "DELETE" }), ada, { db, store });
    expect((await publicHandler(pub(`${t}/board`), { db, store })).status).toBe(404);

    const t2 = (await (await shareHandler(own("POST", "t2"), ada, { db }, tokens)).json()).token;
    await db.delete(schema.user).where((await import("drizzle-orm")).eq(schema.user.id, "u1"));
    expect(await sharedTalk(db, t2)).toBeNull();
  });
});
