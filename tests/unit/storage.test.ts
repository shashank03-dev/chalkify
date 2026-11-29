import { describe, expect, it } from "vitest";
import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { removeUserFiles, S3Store, userPrefix, type S3Like } from "@/server/storage";

/** An in-memory S3 that answers the four commands S3Store sends, the way S3 does. */
function fakeS3(pageSize = 1000) {
  const files = new Map<string, Uint8Array>();
  const sent: unknown[] = [];
  const s3: S3Like = {
    async send(c) {
      sent.push(c);
      if (c instanceof PutObjectCommand) { files.set(c.input.Key!, c.input.Body as Uint8Array); return {}; }
      if (c instanceof GetObjectCommand) {
        const f = files.get(c.input.Key!);
        if (!f) throw Object.assign(new Error("gone"), { name: "NoSuchKey" });
        return { Body: { transformToByteArray: async () => f } };
      }
      if (c instanceof DeleteObjectsCommand) { for (const o of c.input.Delete!.Objects!) files.delete(o.Key!); return {}; }
      if (c instanceof ListObjectsV2Command) {
        const all = [...files.keys()].filter((k) => k.startsWith(c.input.Prefix!)).sort();
        const from = Number(c.input.ContinuationToken ?? 0);
        const page = all.slice(from, from + pageSize);
        return { Contents: page.map((Key) => ({ Key })), NextContinuationToken: from + pageSize < all.length ? String(from + pageSize) : undefined };
      }
      throw new Error("unexpected command");
    },
  };
  return { s3, files, sent };
}

describe("S3Store", () => {
  it("puts, gets and removes a file; a missing file is null", async () => {
    const { s3, sent } = fakeS3();
    const st = new S3Store(s3, "b");
    await st.put("u/a/x.bin", new Uint8Array([1, 2]), "application/octet-stream");
    expect(sent[0]).toBeInstanceOf(PutObjectCommand);
    expect((sent[0] as PutObjectCommand).input).toMatchObject({ Bucket: "b", Key: "u/a/x.bin", ContentType: "application/octet-stream" });
    expect(await st.get("u/a/x.bin")).toEqual(new Uint8Array([1, 2]));
    await st.remove(["u/a/x.bin"]);
    expect(await st.get("u/a/x.bin")).toBeNull();
  });

  it("a 404 is null too; any other failure is thrown, never read as empty", async () => {
    const notFound = new S3Store({ send: async () => { throw Object.assign(new Error("x"), { $metadata: { httpStatusCode: 404 } }); } }, "b");
    expect(await notFound.get("k")).toBeNull();
    const down = new S3Store({ send: async () => { throw Object.assign(new Error("down"), { $metadata: { httpStatusCode: 500 } }); } }, "b");
    await expect(down.get("k")).rejects.toThrow("down");
    const noBody = new S3Store({ send: async () => ({}) }, "b");
    expect(await noBody.get("k")).toBeNull();
  });

  it("lists across pages and removes in batches of 1000", async () => {
    const { s3, files, sent } = fakeS3(400);
    const st = new S3Store(s3, "b");
    for (let i = 0; i < 1500; i++) files.set(`u/a/${String(i).padStart(4, "0")}`, new Uint8Array());
    files.set("u/b/keep", new Uint8Array());
    const keys = await st.list("u/a/");
    expect(keys).toHaveLength(1500);
    await st.remove(keys);
    expect(sent.filter((c) => c instanceof DeleteObjectsCommand)).toHaveLength(2);
    expect([...files.keys()]).toEqual(["u/b/keep"]);
    expect(await st.list("u/none/")).toEqual([]);
    expect(await new S3Store({ send: async () => ({}) }, "b").list("u/x/")).toEqual([]);
    expect(await new S3Store({ send: async () => ({ Contents: [{}, { Key: "u/x/a" }] }) }, "b").list("u/x/")).toEqual(["u/x/a"]);
  });

  it("removes every file one person owns and no one else's; nothing to remove sends nothing", async () => {
    const { s3, files, sent } = fakeS3();
    const st = new S3Store(s3, "b");
    files.set("u/abc/board.gz", new Uint8Array()).set("u/abc/rec/t/0-1", new Uint8Array()).set("u/abcd/board.gz", new Uint8Array());
    await removeUserFiles(st, "abc");
    expect([...files.keys()]).toEqual(["u/abcd/board.gz"]);
    sent.length = 0;
    await removeUserFiles(st, "nobody");
    expect(sent.some((c) => c instanceof DeleteObjectsCommand)).toBe(false);
  });

  it("a user id that could climb out of its folder is refused", () => {
    expect(userPrefix("Ab_1-z")).toBe("u/Ab_1-z/");
    for (const bad of ["", "../x", "a/b", "a.b", "x".repeat(65)]) expect(() => userPrefix(bad)).toThrow("bad user id");
  });

  it("is made from the environment only when all four storage values are set", () => {
    const env = { STORAGE_ENDPOINT: "http://127.0.0.1:9191", STORAGE_BUCKET: "b", STORAGE_ACCESS_KEY_ID: "k", STORAGE_SECRET_ACCESS_KEY: "s" };
    expect(S3Store.fromEnv(env)).toBeInstanceOf(S3Store);
    for (const k of Object.keys(env)) expect(S3Store.fromEnv({ ...env, [k]: "" })).toBeNull();
  });
});
