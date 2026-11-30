// A person's own components: drawings they saved from the board to use again, with every earlier version kept so a
// change can be taken back. The body is tldraw's own copy of the selection (shapes, arrows' bindings, assets),
// placed back the way tldraw pastes; the preview is an SVG shown as an image (never put into the page as markup).
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { SignedIn } from "./auth";
import type { Db } from "./db/client";
import { component, componentVersion } from "./db/schema";

export const COMPONENTS_MAX = 200;
/** One component at most, its preview included. */
export const COMPONENT_BYTES = 600_000;
export const PREVIEW_BYTES = 200_000;
/** Earlier versions kept per component (older ones go). */
export const VERSIONS_KEPT = 20;
/**
 * Everything one person's library may hold, kept versions included. The library lives in the shared database, and
 * 200 components with 20 versions each at the size limit would be gigabytes from one account.
 */
export const LIBRARY_BYTES = 50_000_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

const Body = z.object({
  name: z.string().trim().min(1).max(60),
  aliases: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
  /** tldraw content: { shapes, bindings, rootShapeIds, assets, schema }. Checked by tldraw when placed. */
  content: z.object({ shapes: z.array(z.unknown()).min(1).max(400), rootShapeIds: z.array(z.string()).min(1), bindings: z.array(z.unknown()).optional(), assets: z.array(z.unknown()).optional(), schema: z.unknown() }).passthrough(),
  preview: z.string().max(PREVIEW_BYTES).startsWith("<svg").optional(),
});

/** /api/components/<id>[/versions|/restore] */
function partsOf(req: Request): { id: string; sub?: "versions" | "restore" } | null {
  const [id, sub, ...rest] = new URL(req.url).pathname.split("/").slice(3).map(decodeURIComponent);
  if (!id || !ID.test(id) || rest.length || (sub !== undefined && sub !== "versions" && sub !== "restore")) return null;
  return { id, ...(sub ? { sub: sub as "versions" | "restore" } : {}) };
}

/** GET /api/components: their components (no bodies), newest first. */
export async function listComponents(who: SignedIn, d: { db: Db }): Promise<Response> {
  const rows = await d.db.select({ id: component.id, name: component.name, aliases: component.aliases, version: component.version, body: component.body, updatedAt: component.updatedAt })
    .from(component).where(eq(component.userId, who.id)).orderBy(desc(component.updatedAt));
  return json(200, { components: rows.map((r) => ({ id: r.id, name: r.name, aliases: r.aliases, version: r.version, preview: (r.body as { preview?: string }).preview ?? null, updatedAt: r.updatedAt.toISOString() })) });
}

/** GET /api/components/<id>: its current body; .../versions: its earlier versions (names and times). */
export async function getComponent(req: Request, who: SignedIn, d: { db: Db }): Promise<Response> {
  const p = partsOf(req);
  if (!p || p.sub === "restore") return json(400, { error: "bad_path" });
  if (p.sub === "versions") {
    const rows = await d.db.select({ version: componentVersion.version, name: componentVersion.name, createdAt: componentVersion.createdAt }).from(componentVersion)
      .where(and(eq(componentVersion.userId, who.id), eq(componentVersion.id, p.id))).orderBy(desc(componentVersion.version));
    return json(200, { versions: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) });
  }
  const [row] = await d.db.select().from(component).where(and(eq(component.userId, who.id), eq(component.id, p.id)));
  if (!row) return json(404, { error: "not_found" });
  return json(200, { id: row.id, name: row.name, aliases: row.aliases, version: row.version, ...(row.body as object) });
}

async function readBody(req: Request) {
  const text = await req.text().catch(() => "");
  if (new TextEncoder().encode(text).length > COMPONENT_BYTES) return { error: json(413, { error: "too_large", max: COMPONENT_BYTES }) };
  let raw: unknown = null;
  try { raw = JSON.parse(text); } catch { /* refused below */ }
  const b = Body.safeParse(raw);
  return b.success ? { body: b.data, bytes: text.length } : { error: json(400, { error: "bad_request" }) };
}

/** Bytes their library holds now: each component as saved, and each kept version. */
async function libraryBytes(db: Db, userId: string): Promise<number> {
  const [c] = await db.select({ n: sql<number>`coalesce(sum(${component.bytes}), 0)::bigint` }).from(component).where(eq(component.userId, userId));
  const [v] = await db.select({ n: sql<number>`coalesce(sum(octet_length(${componentVersion.body}::text)), 0)::bigint` }).from(componentVersion).where(eq(componentVersion.userId, userId));
  return Number(c!.n) + Number(v!.n);
}

const full = async (db: Db, userId: string, bytes: number) => (await libraryBytes(db, userId)) + bytes > LIBRARY_BYTES;
const libraryFull = () => json(507, { error: "library_full", max: LIBRARY_BYTES });

/** Keeps the old version, then makes `next` the current one. */
async function bump(db: Db, userId: string, row: typeof component.$inferSelect, next: { name: string; aliases: string[]; body: unknown; bytes: number }) {
  await db.insert(componentVersion).values({ userId, id: row.id, version: row.version, name: row.name, body: row.body }).onConflictDoNothing();
  await db.update(component).set({ ...next, version: row.version + 1, updatedAt: new Date() }).where(and(eq(component.userId, userId), eq(component.id, row.id)));
  // Only the newest VERSIONS_KEPT earlier versions stay.
  await db.delete(componentVersion).where(and(eq(componentVersion.userId, userId), eq(componentVersion.id, row.id), sql`${componentVersion.version} <= ${row.version - VERSIONS_KEPT}`));
}

/** PUT /api/components/<id> {name, aliases, content, preview}: saves it (a new component, or its next version). */
export async function putComponent(req: Request, who: SignedIn, d: { db: Db }): Promise<Response> {
  const p = partsOf(req);
  if (!p || p.sub) return json(400, { error: "bad_path" });
  const r = await readBody(req);
  if (r.error) return r.error;
  const { name, aliases, ...body } = r.body;
  const [row] = await d.db.select().from(component).where(and(eq(component.userId, who.id), eq(component.id, p.id)));
  // A new version keeps the current one too, so it is counted like a new component.
  if (await full(d.db, who.id, r.bytes)) return libraryFull();
  if (row) {
    await bump(d.db, who.id, row, { name, aliases, body, bytes: r.bytes });
    return json(200, { id: p.id, version: row.version + 1 });
  }
  const [{ n }] = (await d.db.select({ n: sql<number>`count(*)::int` }).from(component).where(eq(component.userId, who.id))) as [{ n: number }];
  if (n >= COMPONENTS_MAX) return json(409, { error: "too_many_components", max: COMPONENTS_MAX });
  await d.db.insert(component).values({ userId: who.id, id: p.id, name, aliases, version: 1, body, bytes: r.bytes });
  return json(200, { id: p.id, version: 1 });
}

const Restore = z.object({ version: z.number().int().min(1) });

/** POST /api/components/<id>/restore {version}: an earlier version becomes the current one (as a new version). */
export async function restoreComponent(req: Request, who: SignedIn, d: { db: Db }): Promise<Response> {
  const p = partsOf(req);
  if (!p || p.sub !== "restore") return json(400, { error: "bad_path" });
  const v = Restore.safeParse(await req.json().catch(() => null));
  if (!v.success) return json(400, { error: "bad_request" });
  const [row] = await d.db.select().from(component).where(and(eq(component.userId, who.id), eq(component.id, p.id)));
  const [old] = await d.db.select().from(componentVersion).where(and(eq(componentVersion.userId, who.id), eq(componentVersion.id, p.id), eq(componentVersion.version, v.data.version)));
  if (!row || !old) return json(404, { error: "not_found" });
  const bytes = JSON.stringify(old.body).length;
  if (await full(d.db, who.id, bytes)) return libraryFull();
  await bump(d.db, who.id, row, { name: old.name, aliases: row.aliases, body: old.body, bytes });
  return json(200, { id: p.id, version: row.version + 1 });
}

/** DELETE /api/components/<id>: the component and every version of it. */
export async function deleteComponent(req: Request, who: SignedIn, d: { db: Db }): Promise<Response> {
  const p = partsOf(req);
  if (!p || p.sub) return json(400, { error: "bad_path" });
  await d.db.delete(componentVersion).where(and(eq(componentVersion.userId, who.id), eq(componentVersion.id, p.id)));
  await d.db.delete(component).where(and(eq(component.userId, who.id), eq(component.id, p.id)));
  return json(200, { id: p.id });
}


