import { handleAuth } from "@/auth/server/http";
import { authRuntime } from "@/auth/server/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  try {
    return await handleAuth(req, path.join("/"), await authRuntime());
  } catch {
    return Response.json({ error: "auth_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

export const GET = handle;
export const POST = handle;
