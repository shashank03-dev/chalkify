// Browser side of the two routes.
import type { Plan } from "./plan";
import type { DecideContext, DecideResult, TopicNotes } from "./types";

export async function fetchAsrToken(f: typeof fetch = fetch): Promise<string> {
  const res = await f("/api/asr/token", { method: "POST" });
  if (!res.ok) throw new Error(`asr token ${res.status}`);
  const body = (await res.json()) as { token?: string };
  if (!body.token) throw new Error("asr token missing");
  return body.token;
}

/** A Demo Pack checked by the server: its name and the keyterms for speech, or every problem when it fails. */
export type PackResult = { ok: true; name: string; product: string; keyterms: string[] } | { ok: false; problems: string[] };

export async function fetchPack(name: string, f: typeof fetch = fetch): Promise<PackResult> {
  try {
    const res = await f(`/api/demo/pack?name=${encodeURIComponent(name)}`);
    const body = (await res.json().catch(() => ({}))) as { name?: string; product?: string; keyterms?: string[]; problems?: string[] };
    if (res.ok && body.name && body.product && Array.isArray(body.keyterms)) return { ok: true, name: body.name, product: body.product, keyterms: body.keyterms };
    return { ok: false, problems: body.problems?.length ? body.problems : [`the server answered ${res.status}`] };
  } catch {
    return { ok: false, problems: ["the server could not be reached"] };
  }
}

/** The topic's notes from the web, or null (nothing found, research not set up, or the server unreachable). */
export async function postResearch(topic: string, f: typeof fetch = fetch): Promise<TopicNotes | null> {
  try {
    const res = await f("/api/board/research", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic }) });
    const body = (await res.json().catch(() => ({}))) as { notes?: TopicNotes | null };
    return res.ok && body.notes && Array.isArray(body.notes.things) ? body.notes : null;
  } catch {
    return null;
  }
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
