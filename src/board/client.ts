// Browser side of the two routes.
import type { Plan } from "./plan";
import type { DecideContext, DecideResult } from "./types";

export async function fetchAsrToken(f: typeof fetch = fetch): Promise<string> {
  const res = await f("/api/asr/token", { method: "POST" });
  if (!res.ok) throw new Error(`asr token ${res.status}`);
  const body = (await res.json()) as { token?: string };
  if (!body.token) throw new Error("asr token missing");
  return body.token;
}

export async function postDecide(ctx: DecideContext, f: typeof fetch = fetch): Promise<DecideResult> {
  try {
    const res = await f("/api/board/decide", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ctx) });
    const body = (await res.json().catch(() => ({}))) as { plan?: Plan; ms?: number; error?: string };
    if (res.ok && body.plan && Array.isArray(body.plan.steps)) return { ok: true, plan: body.plan, ms: body.ms ?? 0 };
    if (res.status === 429) return { ok: false, error: "limited" };
    return { ok: false, error: body.error === "busy" || body.error === "quota" ? body.error : "failed" };
  } catch {
    return { ok: false, error: "failed" };
  }
}
