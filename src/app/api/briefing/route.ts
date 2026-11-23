// Saves a topic map to Supabase: topic_maps (jsonb) + topic_nodes (pgvector). Teacher/admin of the lecture's org only.
import { z } from "zod";
import { verifyAccess } from "@/auth/server/jwt";
import { authRuntime } from "@/auth/server/runtime";

export const runtime = "nodejs";

const Node = z.object({ id: z.string().max(64), title: z.string().max(300), keyterms: z.array(z.string().max(80)).max(20), embedding: z.array(z.number()).length(384).optional() }).passthrough();
const Map = z.object({ lecture_id: z.string().uuid(), subject: z.string(), grade: z.number().int(), nodes: z.array(Node).min(1).max(25) });

export async function POST(req: Request) {
  const rt = await authRuntime().catch(() => null);
  const auth = req.headers.get("authorization");
  const claims = rt && auth?.startsWith("Bearer ") ? await verifyAccess(auth.slice(7), rt.keys.jwks()) : null;
  if (!claims || claims.role === "student") return Response.json({ error: "unauthorized" }, { status: 401 });
  const parsed = Map.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad_request" }, { status: 400 });
  if (!process.env.DATABASE_URL) return Response.json({ error: "db_unavailable" }, { status: 503 });

  const { default: postgres } = await import("postgres");
  const sql = postgres(process.env.DATABASE_URL, { max: 1 });
  try {
    const map = parsed.data;
    const [other] = await sql`select org_id from lectures where id = ${map.lecture_id} and org_id <> ${claims.org_id}`;
    if (other) return Response.json({ error: "unknown_lecture" }, { status: 404 }); // never touch another org's lecture
    // TODO(Chalkify): let the teacher pick the classroom in the briefing instead of using the org's first one [src/app/api/briefing/route.ts]
    const [room] = await sql`select id from classrooms where org_id = ${claims.org_id} order by name limit 1`;
    if (!room) return Response.json({ error: "no_classroom" }, { status: 409 });
    await sql.begin(async (tx) => {
      await tx`insert into lectures (id, org_id, classroom_id, teacher_ids) values (${map.lecture_id}, ${claims.org_id}, ${room.id}, ${[claims.sub]})
        on conflict (id) do nothing`;
      await tx`delete from topic_maps where lecture_id = ${map.lecture_id}`;
      const [tm] = await tx`insert into topic_maps (org_id, lecture_id, nodes) values (${claims.org_id}, ${map.lecture_id}, ${tx.json(map.nodes as never)}) returning id`;
      for (const n of map.nodes) {
        await tx`insert into topic_nodes (org_id, topic_map_id, node_key, embedding) values (${claims.org_id}, ${tm!.id}, ${n.id}, ${n.embedding ? `[${n.embedding.join(",")}]` : null})`;
      }
    });
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "db_error" }, { status: 503 });
  } finally {
    await sql.end();
  }
}
