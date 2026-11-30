import { describe, expect, it, vi } from "vitest";
import { encodeChunk } from "@/account/recordings";
import { SharedChunks } from "@/playback/shared";

const head = { talk: "t1", startedAt: 5, durationMs: 9000, segs: [] };

describe("a shared recording", () => {
  it("reads the header and every chunk through the link, in order, asking for the list once", async () => {
    const a = await encodeChunk({ talk: "t1", seg: 0, seq: 1, events: [] }), b = await encodeChunk({ talk: "t1", seg: 0, seq: 0, events: [] });
    const f = vi.fn(async (u: string) => {
      if (u === "/api/s/tok/rec") return Response.json({ header: head, chunks: [{ seg: 0, seq: 1 }, { seg: 0, seq: 0 }, { seg: 0, seq: 2 }] });
      if (u.endsWith("/0/1")) return new Response(a as BodyInit);
      if (u.endsWith("/0/0")) return new Response(b as BodyInit);
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const s = new SharedChunks("tok", f);
    expect(await s.header()).toEqual(head);
    expect(await s.talks()).toEqual([head]);
    expect((await s.chunks()).map((c) => c.seq)).toEqual([0, 1]); // a chunk that fails is left out
    expect((f as unknown as { mock: { calls: string[][] } }).mock.calls.filter((c) => c[0] === "/api/s/tok/rec")).toHaveLength(1);
  });

  it("no recording (204), a dead link or no network: nothing to play; it can never write", async () => {
    for (const f of [async () => new Response(null, { status: 204 }), async () => Response.json({}, { status: 404 }), async () => { throw new Error("offline"); }, async () => Response.json({ header: { talk: "t" }, chunks: [] })]) {
      const s = new SharedChunks("tok", f as unknown as typeof fetch);
      expect([await s.header(), await s.talks(), await s.chunks()]).toEqual([null, [], []]);
    }
    const s = new SharedChunks("tok");
    await expect(s.putHeader()).rejects.toThrow("read-only");
    await expect(s.putChunk()).rejects.toThrow("read-only");
    await expect(s.remove()).rejects.toThrow("read-only");
    const real = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", real);
    try { expect(await new SharedChunks("a b").header()).toBeNull(); } finally { vi.unstubAllGlobals(); }
    expect(real).toHaveBeenCalledWith("/api/s/a%20b/rec", undefined);
  });
});
