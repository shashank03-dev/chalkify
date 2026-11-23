import { describe, expect, it, vi } from "vitest";
import { KeyRing } from "@/auth/server/jwt";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));
vi.mock("@tldraw/sync-core", () => ({ DurableObjectSqliteSyncWrapper: class {}, SQLiteSyncStorage: class {}, TLSocketRoom: class {} }));

// Loaded by path so the root (browser) typecheck does not pull in Cloudflare-only types.
const workerPath = "../../workers/sync/index";
const { default: syncWorker } = (await import(/* @vite-ignore */ workerPath)) as { default: { fetch(req: Request, env: unknown): Promise<Response> } };

function env(jwks: unknown) {
  const forwarded: { room: string; url: URL }[] = [];
  return {
    forwarded,
    AUTH_JWKS: JSON.stringify(jwks),
    SYNC_ROOM: {
      idFromName: (name: string) => name,
      get: (room: string) => ({ fetch: async (r: Request) => { forwarded.push({ room, url: new URL(r.url) }); return new Response("ok"); } }),
    },
  };
}

describe("sync worker room routing", () => {
  it("keys rooms by org, strips the token and makes students read-only", async () => {
    const { ring } = await KeyRing.generate();
    const e = env(ring.jwks());
    const a = await ring.sign({ sub: "t1", org_id: "orgA", role: "teacher" });
    const b = await ring.sign({ sub: "s1", org_id: "orgB", role: "student" });
    expect((await syncWorker.fetch(new Request(`https://x/room/lec1?token=${a}`), e as never)).status).toBe(200);
    expect((await syncWorker.fetch(new Request(`https://x/room/lec1?token=${b}`), e as never)).status).toBe(200);
    expect(e.forwarded.map((f) => f.room)).toEqual(["orgA:lec1", "orgB:lec1"]);
    expect(e.forwarded[0]!.url.searchParams.get("token")).toBeNull();
    expect(e.forwarded[0]!.url.searchParams.get("readonly")).toBe("0");
    expect(e.forwarded[1]!.url.searchParams.get("readonly")).toBe("1");
    expect(e.forwarded[0]!.url.searchParams.get("sessionId")).toBeTruthy();
  });
  it("rejects bad paths and bad tokens before reaching a room", async () => {
    const { ring } = await KeyRing.generate();
    const { ring: other } = await KeyRing.generate();
    const e = env(ring.jwks());
    const forged = await other.sign({ sub: "t", org_id: "orgA", role: "teacher" });
    expect((await syncWorker.fetch(new Request("https://x/nope"), e as never)).status).toBe(404);
    expect((await syncWorker.fetch(new Request("https://x/room/lec1"), e as never)).status).toBe(401);
    expect((await syncWorker.fetch(new Request(`https://x/room/lec1?token=${forged}`), e as never)).status).toBe(401);
    expect(e.forwarded).toHaveLength(0);
  });
});
