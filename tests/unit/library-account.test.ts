import { describe, expect, it, vi } from "vitest";
import { LibraryApi, newComponentId, previewSrc, starterGroups, STARTERS } from "@/account/library";
import { resolveComponent } from "@/board/catalog";
import { DOODLES } from "@/library/doodles";
import { ICON_IDS } from "@/library/icons";
import type { SignedIn } from "@/server/auth";
import { COMPONENT_BYTES, COMPONENTS_MAX, deleteComponent, getComponent, LIBRARY_BYTES, listComponents, putComponent, restoreComponent, VERSIONS_KEPT } from "@/server/components";
import * as schema from "@/server/db/schema";
import { testDb } from "./testDb";

const ada: SignedIn = { id: "u1", name: "Ada", email: "a@x.io", image: null, kind: null };
const bo: SignedIn = { ...ada, id: "u2" };
const content = (n = 1) => ({ shapes: Array.from({ length: n }, (_, i) => ({ id: `shape:${i}`, type: "geo" })), rootShapeIds: ["shape:0"], bindings: [], assets: [], schema: { schemaVersion: 2 } });
const item = (name: string, more: object = {}) => ({ name, content: content(), preview: "<svg/>", ...more });
const at = (p: string, init?: RequestInit) => new Request(`http://x/api/components/${p}`, init);
const put = (id: string, body: unknown) => at(id, { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) });

async function seeded() {
  const { db } = await testDb();
  await db.insert(schema.user).values([{ id: "u1", name: "Ada", email: "a@x.io" }, { id: "u2", name: "Bo", email: "b@x.io" }]);
  return db;
}

describe("starter library", () => {
  it("every starter is a real built-in drawing, and each set is a sensible size with no repeats", () => {
    for (const [kind, list] of Object.entries(STARTERS)) {
      expect(list.length, kind).toBeGreaterThanOrEqual(12);
      expect(new Set(list.map((s) => s.key)).size, kind).toBe(list.length);
      for (const s of list) {
        if (s.kind === "component") expect(resolveComponent(s.component, {}), s.key).not.toBeNull();
        else if (s.kind === "doodle") expect(DOODLES.some((d) => d.id === s.doodle), s.key).toBe(true);
        else expect(ICON_IDS.has(s.icon), s.key).toBe(true);
      }
    }
  });
  it("is picked by what they use Chalkify for, any mix, each drawing once; before they say, the teaching set", () => {
    expect(starterGroups(["demo"])).toEqual([{ kind: "demo", starters: STARTERS.demo }]);
    expect(starterGroups(null)).toEqual([{ kind: "teacher", starters: STARTERS.teacher }]);
    expect(starterGroups(["admin"])).toEqual([{ kind: "teacher", starters: STARTERS.teacher }]);
    const both = starterGroups(["demo", "presenter"]);
    expect(both.map((g) => g.kind)).toEqual(["presenter", "demo"]);
    const keys = both.flatMap((g) => g.starters.map((s) => s.key));
    expect(new Set(keys).size).toBe(keys.length);
    // "Note with arrow" is in both sets: shown once, under the first.
    expect(both[0]!.starters.some((s) => s.key === "d:arrow-callout")).toBe(true);
    expect(both[1]!.starters.some((s) => s.key === "d:arrow-callout")).toBe(false);
  });
  it("previews are image sources (data: URIs), never markup; new ids fit the API", () => {
    expect(previewSrc("<svg onload='x'>")).toBe("data:image/svg+xml;charset=utf-8,%3Csvg%20onload%3D'x'%3E");
    expect(newComponentId(() => "1a2b-3c")).toBe("c1a2b3c");
    expect(newComponentId()).toMatch(/^c[A-Za-z0-9]{1,24}$/);
  });
});

describe("components API", () => {
  it("saves, lists (newest first, no bodies), reads back, versions every change, restores, and deletes", async () => {
    const db = await seeded();
    expect(await (await putComponent(put("c1", item("Pump")), ada, { db })).json()).toEqual({ id: "c1", version: 1 });
    await putComponent(put("c2", item("Valve")), ada, { db });
    const list = (await (await listComponents(ada, { db })).json()).components;
    expect(list.map((c: { id: string }) => c.id).sort()).toEqual(["c1", "c2"]);
    expect(list[0]).not.toHaveProperty("content");
    expect(list.find((c: { id: string }) => c.id === "c1")).toMatchObject({ name: "Pump", aliases: [], version: 1, preview: "<svg/>" });
    expect(await (await putComponent(put("c1", { ...item("Pump v2"), content: content(2) }), ada, { db })).json()).toEqual({ id: "c1", version: 2 });
    const got = await (await getComponent(at("c1"), ada, { db })).json();
    expect([got.name, got.version, got.content.shapes.length]).toEqual(["Pump v2", 2, 2]);
    expect((await (await getComponent(at("c1/versions"), ada, { db })).json()).versions.map((v: { version: number; name: string }) => [v.version, v.name])).toEqual([[1, "Pump"]]);
    expect(await (await restoreComponent(at("c1/restore", { method: "POST", body: JSON.stringify({ version: 1 }) }), ada, { db })).json()).toEqual({ id: "c1", version: 3 });
    const back = await (await getComponent(at("c1"), ada, { db })).json();
    expect([back.name, back.version, back.content.shapes.length]).toEqual(["Pump", 3, 1]);
    await deleteComponent(at("c1", { method: "DELETE" }), ada, { db });
    expect((await getComponent(at("c1"), ada, { db })).status).toBe(404);
    expect((await (await getComponent(at("c1/versions"), ada, { db })).json()).versions).toEqual([]);
  });

  it("keeps only the newest earlier versions", async () => {
    const db = await seeded();
    for (let i = 0; i < VERSIONS_KEPT + 5; i++) await putComponent(put("c1", item(`v${i + 1}`)), ada, { db });
    const vs = (await (await getComponent(at("c1/versions"), ada, { db })).json()).versions;
    expect(vs).toHaveLength(VERSIONS_KEPT);
    expect(vs[0].version).toBe(VERSIONS_KEPT + 4);
  });

  it("one person's components are theirs alone", async () => {
    const db = await seeded();
    await putComponent(put("c1", item("Ada's")), ada, { db });
    expect((await getComponent(at("c1"), bo, { db })).status).toBe(404);
    expect((await (await listComponents(bo, { db })).json()).components).toEqual([]);
    await putComponent(put("c1", item("Bo's")), bo, { db });
    await deleteComponent(at("c1", { method: "DELETE" }), bo, { db });
    expect((await (await getComponent(at("c1"), ada, { db })).json()).name).toBe("Ada's");
    expect((await restoreComponent(at("c1/restore", { method: "POST", body: JSON.stringify({ version: 1 }) }), bo, { db })).status).toBe(404);
  });

  it("refuses bad paths, bad bodies, an oversized one, an unsafe preview, a full library and a bad restore", async () => {
    const db = await seeded();
    for (const bad of ["", "a b", "c1/oops", "c1/versions/x"]) expect((await getComponent(at(bad), ada, { db })).status, bad).toBe(400);
    expect((await getComponent(at("c1/restore"), ada, { db })).status).toBe(400);
    expect((await putComponent(put("c1/versions", item("x")), ada, { db })).status).toBe(400);
    expect((await deleteComponent(at("c1/versions", { method: "DELETE" }), ada, { db })).status).toBe(400);
    expect((await restoreComponent(at("c1", { method: "POST", body: "{}" }), ada, { db })).status).toBe(400);
    expect((await putComponent(put("c1", "not json"), ada, { db })).status).toBe(400);
    expect((await putComponent(put("c1", item("")), ada, { db })).status).toBe(400);
    expect((await putComponent(put("c1", { ...item("x"), content: { ...content(), shapes: [] } }), ada, { db })).status).toBe(400);
    expect((await putComponent(put("c1", { ...item("x"), preview: "<script>alert(1)</script>" }), ada, { db })).status).toBe(400);
    expect((await putComponent(put("c1", { ...item("x"), content: { ...content(), pad: "x".repeat(COMPONENT_BYTES) } }), ada, { db })).status).toBe(413);
    const cut = new Request("http://x/api/components/c1", { method: "PUT", body: new ReadableStream({ start(c) { c.error(new Error("cut")); } }), duplex: "half" } as RequestInit);
    expect((await putComponent(cut, ada, { db })).status).toBe(400);
    expect((await restoreComponent(at("c1/restore", { method: "POST", body: "nope" }), ada, { db })).status).toBe(400);
    await putComponent(put("c1", item("x")), ada, { db });
    expect((await restoreComponent(at("c1/restore", { method: "POST", body: JSON.stringify({ version: 9 }) }), ada, { db })).status).toBe(404);
    await db.insert(schema.component).values(Array.from({ length: COMPONENTS_MAX - 1 }, (_, i) => ({ userId: "u1", id: `f${i}`, name: "x", aliases: [], version: 1, body: {}, bytes: 1 })));
    const full = await putComponent(put("c-new", item("x")), ada, { db });
    expect([full.status, await full.json()]).toEqual([409, { error: "too_many_components", max: COMPONENTS_MAX }]);
    expect((await putComponent(put("c1", item("still saves")), ada, { db })).status).toBe(200);
    // A component saved without a preview lists none.
    await db.update(schema.component).set({ body: { content: content() } });
    expect((await (await listComponents(ada, { db })).json()).components[0].preview).toBeNull();
  });

  it("refuses a save or a restore past what one person's library may hold, kept versions counted", async () => {
    const db = await seeded();
    // Ada's library is all but full: one big drawing as saved now...
    await db.insert(schema.component).values({ userId: "u1", id: "big", name: "Big", aliases: [], version: 2, body: {}, bytes: LIBRARY_BYTES - 5_000 });
    expect((await putComponent(put("c1", item("Fits")), ada, { db })).status).toBe(200);
    // ...and the earlier version of it that is kept.
    await db.insert(schema.componentVersion).values({ userId: "u1", id: "big", version: 1, name: "Big", body: { pad: "x".repeat(5_000) } });
    for (const req of [put("c2", item("New")), put("c1", item("Fits v2")), at("big/restore", { method: "POST", body: JSON.stringify({ version: 1 }) })]) {
      const res = await (req.method === "POST" ? restoreComponent : putComponent)(req, ada, { db });
      expect([res.status, await res.json()]).toEqual([507, { error: "library_full", max: LIBRARY_BYTES }]);
    }
    // Bo's library is his own; removing a drawing makes room in Ada's.
    expect((await putComponent(put("c2", item("Bo's")), bo, { db })).status).toBe(200);
    await deleteComponent(at("big", { method: "DELETE" }), ada, { db });
    expect((await putComponent(put("c2", item("New")), ada, { db })).status).toBe(200);
  });
});

describe("library (browser)", () => {
  async function account() {
    const db = await seeded();
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      const req = new Request(`http://x${url}`, init);
      if (url === "/api/components") return listComponents(ada, { db });
      if (req.method === "GET") return getComponent(req, ada, { db });
      if (req.method === "PUT") return putComponent(req, ada, { db });
      if (req.method === "POST") return restoreComponent(req, ada, { db });
      return deleteComponent(req, ada, { db });
    }) as unknown as typeof fetch;
    return { f, api: new LibraryApi("u1", f) };
  }

  it("saves, lists, reads, versions, restores and removes through the API, saying whose writes they are", async () => {
    const { f, api } = await account();
    expect(await api.save("c1", { name: "Pump", content: content() })).toEqual({ id: "c1", version: 1 });
    await api.save("c1", { name: "Pump 2", aliases: ["p"], content: content(2), preview: "<svg/>" });
    expect((await api.list()).map((m) => [m.id, m.name, m.version])).toEqual([["c1", "Pump 2", 2]]);
    expect((await api.get("c1")).content.shapes).toHaveLength(2);
    expect((await api.versions("c1")).map((v) => v.version)).toEqual([1]);
    expect(await api.restore("c1", 1)).toEqual({ id: "c1", version: 3 });
    await api.remove("c1");
    expect(await api.list()).toEqual([]);
    const writes = (f as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls.filter((c) => c[1]?.method && c[1].method !== "GET");
    expect(writes.every((c) => (c[1]!.headers as Record<string, string>)["x-chalkify-owner"] === "u1")).toBe(true);
  });

  it("a refusal throws with the server's reason; a reply that isn't JSON still throws", async () => {
    const { api } = await account();
    await expect(api.get("nope")).rejects.toMatchObject({ code: "not_found", status: 404 });
    const html = new LibraryApi("u1", vi.fn(async () => new Response("<html>", { status: 502 })) as unknown as typeof fetch);
    await expect(html.list()).rejects.toMatchObject({ code: "failed", status: 502, message: "library 502" });
  });

  it("the default fetch is the browser's, called properly", async () => {
    vi.stubGlobal("fetch", vi.fn(function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(Response.json({ components: [] }));
    }));
    try {
      expect(await new LibraryApi("u1").list()).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
