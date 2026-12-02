// Browser side of the two routes.
import type { ClosingCues } from "@/demo/closing";
import type { OpeningCues } from "@/demo/opening";
import { safePhoto, type TeamCues } from "@/demo/team";
import type { DemoLook, TraceRequest } from "./session";
import { cleanTrace, type Trace } from "./trace";
import type { Plan } from "./plan";
import type { DecideContext, DecideResult, TopicNotes } from "./types";

/**
 * A 401 means the session is gone (expired, signed out elsewhere, account deleted): go to sign-in and come back to
 * this exact page. `go` is the browser's navigation; tests pass their own.
 */
export function whenSignedOut(res: Response, go: (to: string) => void = (to) => window.location.assign(to)): void {
  if (res.status !== 401) return;
  go(`/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
}

export async function fetchAsrToken(f: typeof fetch = fetch): Promise<string> {
  const res = await f("/api/asr/token", { method: "POST" });
  whenSignedOut(res);
  if (!res.ok) throw new Error(`asr token ${res.status}`);
  const body = (await res.json()) as { token?: string };
  if (!body.token) throw new Error("asr token missing");
  return body.token;
}

/**
 * A Demo Pack checked by the server: its name, the keyterms for speech and what the background motion needs (part
 * names, brand colour), or every problem when it fails.
 */
export type PackResult = { ok: true; name: string; product: string; keyterms: string[]; look: DemoLook } | { ok: false; problems: string[] };

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const HEX = /^#[0-9A-Fa-f]{6}$/;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);

/** The opening's words, when the pack sent well-formed ones (a name and a #RRGGBB brand at least). */
function openingOf(v: unknown): OpeningCues | undefined {
  const o = (v ?? {}) as Record<string, unknown>;
  const product = str(o.product), brand = str(o.brand);
  if (!product || !brand || !HEX.test(brand)) return undefined;
  const next = (o.next ?? {}) as Record<string, unknown>, title = str(next.title);
  const opt = (k: string, x: string | undefined) => (x ? { [k]: x } : {});
  return {
    product, brand, lineCues: strings(o.lineCues), ...opt("saidAs", str(o.saidAs)), ...opt("problem", str(o.problem)), ...opt("line", str(o.line)), ...opt("logo", str(o.logo)),
    ...(title ? { next: { title, cues: strings(next.cues) } } : {}),
  };
}

/** The team, when the pack sent a well-formed one: a name, a #RRGGBB brand and at least one named member. */
function teamOf(v: unknown): TeamCues | undefined {
  const o = (v ?? {}) as Record<string, unknown>;
  const product = str(o.product), brand = str(o.brand);
  const members = (Array.isArray(o.members) ? o.members : []).flatMap((m: Record<string, unknown> | null) => {
    const name = str(m?.name);
    if (!name) return [];
    const photo = safePhoto(str(m!.photo)), saidAs = str(m!.saidAs), role = str(m!.role);
    return [{ name, ...(saidAs ? { saidAs } : {}), ...(role ? { role } : {}), ...(photo ? { photo } : {}) }];
  });
  if (!product || !brand || !HEX.test(brand) || !members.length) return undefined;
  const logo = str(o.logo);
  return { product, brand, members, ...(logo ? { logo } : {}) };
}

/** The closing, when the pack sent a well-formed one: a name, a #RRGGBB brand and a call to action. */
function closingOf(v: unknown): ClosingCues | undefined {
  const o = (v ?? {}) as Record<string, unknown>;
  const product = str(o.product), brand = str(o.brand), cta = str(o.cta), logo = str(o.logo);
  if (!product || !brand || !HEX.test(brand) || !cta) return undefined;
  const parts = new Set(["opening", "talk", "closing"]);
  const topics = (Array.isArray(o.topics) ? o.topics : []).flatMap((t: Record<string, unknown> | null) => {
    const title = str(t?.title), part = t?.part;
    return title && typeof part === "string" && parts.has(part) ? [{ title, cues: strings(t!.cues), part: part as ClosingCues["topics"][number]["part"] }] : [];
  });
  return { product, brand, cta, cues: strings(o.cues), topics, ...(logo ? { logo } : {}) };
}

/** Only well-formed names, a #RRGGBB brand, opening, team and closing are kept (colours and photos go into SVG). */
function lookOf(body: { names?: unknown; brand?: unknown; opening?: unknown; team?: unknown; closing?: unknown }): DemoLook {
  const names = (Array.isArray(body.names) ? body.names : []).flatMap((n: { label?: unknown; aliases?: unknown }) => (typeof n?.label === "string" ? [{ label: n.label, aliases: strings(n.aliases) }] : []));
  const opening = openingOf(body.opening), team = teamOf(body.team), closing = closingOf(body.closing);
  return { names, ...(typeof body.brand === "string" && HEX.test(body.brand) ? { brand: body.brand } : {}), ...(opening ? { opening } : {}), ...(team ? { team } : {}), ...(closing ? { closing } : {}) };
}

export async function fetchPack(name: string, f: typeof fetch = fetch): Promise<PackResult> {
  try {
    const res = await f(`/api/demo/pack?name=${encodeURIComponent(name)}`);
    const body = (await res.json().catch(() => ({}))) as { name?: string; product?: string; keyterms?: string[]; problems?: string[]; names?: unknown; brand?: unknown; opening?: unknown; team?: unknown; closing?: unknown };
    if (res.ok && body.name && body.product && Array.isArray(body.keyterms)) return { ok: true, name: body.name, product: body.product, keyterms: body.keyterms, look: lookOf(body) };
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

/** How a code drawing runs, step by step, checked against its lines; null when it couldn't be worked out. */
export async function postTrace(r: TraceRequest, f: typeof fetch = fetch): Promise<Trace | null> {
  try {
    const res = await f("/api/board/trace", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(r) });
    whenSignedOut(res);
    const body = (await res.json().catch(() => ({}))) as { trace?: unknown };
    return res.ok ? cleanTrace(body.trace, r.lines) : null;
  } catch {
    return null;
  }
}

/**
 * One small call when the mic starts, so the model (and the connection to it) is warm before the first real line:
 * the first call of a talk took 3 s cold in the 2026-11-30 logs. Its answer is thrown away; a failure changes nothing.
 */
export const WARM_UP: DecideContext = { warm: true, recent: "Hello everyone.", fresh: "Hello everyone.", board: [] };
export function warmUp(f: typeof fetch = fetch): Promise<void> {
  return postDecide(WARM_UP, f).then(() => undefined); // postDecide never throws: a failure is just an answer
}

export async function postDecide(ctx: DecideContext, f: typeof fetch = fetch): Promise<DecideResult> {
  try {
    const res = await f("/api/board/decide", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ctx) });
    const body = (await res.json().catch(() => ({}))) as { plan?: Plan; ms?: number; error?: string };
    if (res.ok && body.plan && Array.isArray(body.plan.steps)) return { ok: true, plan: body.plan, ms: body.ms ?? 0 };
    whenSignedOut(res);
    // Today's limit for this person: like the model's own daily quota, it won't come back in seconds.
    if (res.status === 429) return { ok: false, error: body.error === "daily_limit" ? "quota" : "limited" };
    return { ok: false, error: body.error === "busy" || body.error === "quota" ? body.error : "failed" };
  } catch {
    return { ok: false, error: "failed" };
  }
}

/** A pack made in setup (kept in this browser), checked by the server like a file pack; named "inline" on the board. */
export async function fetchInlinePack(pack: unknown, f: typeof fetch = fetch): Promise<PackResult> {
  try {
    const res = await f("/api/demo/pack/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pack }) });
    const body = (await res.json().catch(() => ({}))) as { product?: string; keyterms?: string[]; problems?: string[]; names?: unknown; brand?: unknown; opening?: unknown; team?: unknown; closing?: unknown };
    if (res.ok && body.product && Array.isArray(body.keyterms)) return { ok: true, name: "inline", product: body.product, keyterms: body.keyterms, look: lookOf(body) };
    return { ok: false, problems: body.problems?.length ? body.problems : [`the server answered ${res.status}`] };
  } catch {
    return { ok: false, problems: ["the server could not be reached"] };
  }
}
