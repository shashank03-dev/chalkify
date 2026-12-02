import { briefOf, closingCuesOf, openingCuesOf, teamCuesOf } from "@/demo/pack";
import { checkInline } from "@/setup/demo";
// Logic behind /api/asr/token and /api/board/decide, with injectable deps so it is testable outside Next.
import { z } from "zod";
import { FIXES, SPELLINGS_MAX } from "@/board/plan";
import { INK_WHERE, ITEM_KINDS, LINKS_MAX, PARTS_MAX, SENT } from "@/board/types";
import { decideWithPool } from "./gemini";
import type { LaneEnv, Pool } from "./pool";
import { PACK_NAME, type PackStore } from "./packs";
import { researchTopic, searchFrom } from "./research";
import { traceCode } from "./trace";
import { CODE, TRACE } from "@/board/trace";
import type { TopicNotes } from "@/board/types";
import { guard, RateLimiter, readJson, GUARD } from "./guard";

/** Model keys and settings: see lanesFromEnv (pool.ts). */
export interface Env extends LaneEnv {
  DEEPGRAM_API_KEY?: string;
  /** Tavily (or SearXNG behind its key gate, docker/search). Unset: no topic research. */
  SEARCH_URL?: string;
  SEARCH_KEY?: string;
  /** Asked when the main search fails or finds nothing: SearXNG on the Mac, through a tunnel. */
  SEARCH_FALLBACK_URL?: string;
  SEARCH_FALLBACK_KEY?: string;
}

export interface Deps {
  env: Env;
  fetchFn: typeof fetch;
  limiter: RateLimiter;
  /** Gemini lanes; null when no key is configured. Built once per process so its counters persist. */
  pool?: Pool | null;
  /** Demo Packs (demo-packs/*.json); without it, a pack named in a request is ignored. */
  packs?: PackStore;
  /** Dev decision log: one entry per decide call (what was heard, the model's raw answer, what it became). */
  log?: (entry: DecideLogEntry) => void;
}

export interface DecideLogEntry {
  at: string;
  fresh: string;
  /** FRESH did not end a sentence: a mid-sentence call. */
  midSentence: boolean;
  recent: string;
  board: string[];
  status: number;
  ms?: number;
  via?: string;
  error?: string;
  raw?: string;
  plan?: unknown;
  /** The board as the model saw it (ids and parts), so an answer can be replayed exactly. */
  items?: unknown;
  /** Each lane tried, how it ended and how long it took. */
  tries?: unknown;
}

export const TOKEN_TTL_S = 30;

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** Mints a 30 s Deepgram token for the browser socket (needs a key with the Member role). */
export async function tokenHandler(req: Request, d: Deps): Promise<Response> {
  const blocked = guard(req, d.limiter);
  if (blocked) return blocked;
  if (!d.env.DEEPGRAM_API_KEY) return json(503, { error: "asr_not_configured" });
  try {
    const res = await d.fetchFn("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: { authorization: `Token ${d.env.DEEPGRAM_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ ttl_seconds: TOKEN_TTL_S }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return json(502, { error: "asr_unavailable" });
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) return json(502, { error: "asr_unavailable" });
    return json(200, { token: body.access_token, expiresIn: body.expires_in ?? TOKEN_TTL_S });
  } catch {
    return json(502, { error: "asr_unavailable" });
  }
}

const Ctx = z.object({
  warm: z.literal(true).optional(),
  recent: z.string().max(4000),
  fresh: z.string().trim().min(1).max(2000),
  unfinished: z.boolean().optional(),
  earlier: z.string().max(2000).optional(),
  pack: z.string().regex(PACK_NAME).optional(),
  /** A pack made in setup, sent whole (at most 24 KB); checked here like a file pack before it is used. */
  inlinePack: z.unknown().optional(),
  notes: z.string().max(1500).optional(),
  board: z.array(z.object({ id: z.string().max(SENT.id), kind: z.enum(ITEM_KINDS), title: z.string().max(SENT.title), heading: z.boolean().optional(), inView: z.boolean().optional(),
    takeOf: z.string().max(SENT.id).optional(), take: z.number().int().min(1).max(2).optional(), copyOf: z.string().max(SENT.id).optional(),
    parts: z.array(z.object({ id: z.string().max(SENT.partId), label: z.string().max(SENT.partLabel) })).max(PARTS_MAX).optional(),
    links: z.array(z.object({ from: z.string().max(SENT.partId), to: z.string().max(SENT.partId) })).max(LINKS_MAX).optional(),
    notes: z.array(z.string().max(SENT.note)).max(SENT.notes).optional() })).max(20),
  ink: z.array(z.object({ id: z.string().max(SENT.id), where: z.enum(INK_WHERE), notes: z.array(z.string().max(SENT.note)).max(SENT.notes).optional() })).max(SENT.ink).optional(),
  older: z.array(z.object({ id: z.string().max(SENT.id), kind: z.enum(ITEM_KINDS), title: z.string().max(SENT.olderTitle), heading: z.boolean().optional() })).max(SENT.older).optional(),
  roadmap: z.array(z.object({ id: z.string().regex(/^r\d{1,2}$/), title: z.string().max(60), state: z.enum(["todo", "now", "done"]) })).max(SENT.roadmap).optional(),
  spellings: z.array(z.object({ wrong: z.string().trim().min(1).max(FIXES.chars), right: z.string().trim().min(1).max(FIXES.chars) })).max(SPELLINGS_MAX).optional(),
});

export async function decideHandler(req: Request, d: Deps): Promise<Response> {
  const blocked = guard(req, d.limiter);
  if (blocked) return blocked;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const ctx = Ctx.safeParse(body.value);
  if (!ctx.success) return json(400, { error: "bad_request" });
  if (!d.pool?.lanes.length) return json(503, { error: "ai_not_configured" });
  // A demo's brief. Live, a pack that is gone or broken means no brief, never a failed request (it was checked at page load).
  const loaded = ctx.data.pack && d.packs ? await d.packs.load(ctx.data.pack) : null;
  const inline = ctx.data.inlinePack !== undefined ? checkInline(ctx.data.inlinePack) : null;
  const demo = loaded?.ok ? { pack: loaded.pack, brief: loaded.brief } : inline?.ok ? { pack: inline.pack, brief: briefOf(inline.pack) } : null;
  const { inlinePack: _inline, ...decideCtx } = ctx.data;
  const r = await decideWithPool(decideCtx, d.pool, { fetchFn: d.fetchFn, ...(demo ? { demo } : {}) });
  const c = ctx.data;
  const entry = (status: number, more: Partial<DecideLogEntry>): DecideLogEntry => ({
    at: new Date().toISOString(), fresh: c.fresh, midSentence: !!c.unfinished, recent: c.recent.slice(-300),
    board: c.board.map((b) => `${b.kind}: ${b.title}`), items: { board: c.board, older: c.older ?? [], roadmap: c.roadmap ?? [], spellings: c.spellings ?? [] }, status, ...more,
  });
  if (!r.ok) {
    const status = r.error === "busy" || r.error === "quota" ? 503 : 502;
    if (!c.warm) d.log?.(entry(status, { error: r.error, tries: r.tries }));
    return json(status, { error: r.error });
  }
  // A warm-up is a real model call: counted like any line (an uncounted one was a way round today's limit), not logged.
  if (!c.warm) d.log?.(entry(200, { ms: r.ms, via: r.via, raw: r.raw, plan: r.plan, tries: r.tries }));
  return json(200, { plan: r.plan, ms: r.ms, via: r.via });
}

/**
 * Researched topics, kept a day (a topic is looked up once, however many boards announce it). No notes is kept only
 * 10 minutes: it can mean nothing was found, or that the model was too slow that once, which must not last a day.
 */
export class NotesCache {
  private m = new Map<string, { at: number; notes: TopicNotes | null }>();
  constructor(private readonly now: () => number = Date.now, private readonly ttlMs = 24 * 3600_000, private readonly max = 100, private readonly emptyMs = 10 * 60_000) {}
  get(topic: string): TopicNotes | null | undefined {
    const hit = this.m.get(topic.toLowerCase());
    return hit && this.now() - hit.at < (hit.notes ? this.ttlMs : this.emptyMs) ? hit.notes : undefined;
  }
  set(topic: string, notes: TopicNotes | null) {
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value!);
    this.m.set(topic.toLowerCase(), { at: this.now(), notes });
  }
}

const Topic = z.object({ topic: z.string().trim().min(2).max(80) });

/**
 * POST /api/board/research {topic}: the topic's notes from the web, or null when nothing usable was found. Only the
 * topic leaves the server (to SearXNG; only its snippets are used). 503 when research is not set up.
 */
export async function researchHandler(req: Request, d: Pick<Deps, "env" | "fetchFn" | "limiter" | "pool"> & { cache: NotesCache; research?: typeof researchTopic }): Promise<Response> {
  const blocked = guard(req, d.limiter);
  if (blocked) return blocked;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const t = Topic.safeParse(body.value);
  if (!t.success) return json(400, { error: "bad_request" });
  const search = searchFrom(d.env);
  if (!search || !d.pool?.lanes.length) return json(503, { error: "research_not_configured" });
  const cached = d.cache.get(t.data.topic);
  if (cached !== undefined) return json(200, { notes: cached });
  const notes = await (d.research ?? researchTopic)(t.data.topic, { ...search, fetchFn: d.fetchFn, pool: d.pool });
  d.cache.set(t.data.topic, notes);
  return json(200, { notes });
}

const TraceBody = z.object({
  language: z.string().max(CODE.language),
  lines: z.array(z.string().max(CODE.maxCols)).min(1).max(CODE.maxLines).refine((ls) => ls.some((l) => l.trim())),
  said: z.string().max(TRACE.said),
});

/**
 * POST /api/board/trace {language, lines, said}: how a code drawing runs, step by step (src/server/trace.ts). 502 when
 * no lane gave a run that checks out (today's count is given back), 503 when no model is set up.
 */
export async function traceHandler(req: Request, d: Pick<Deps, "limiter" | "fetchFn" | "pool"> & { trace?: typeof traceCode }): Promise<Response> {
  const blocked = guard(req, d.limiter);
  if (blocked) return blocked;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const t = TraceBody.safeParse(body.value);
  if (!t.success) return json(400, { error: "bad_request" });
  if (!d.pool?.lanes.length) return json(503, { error: "ai_not_configured" });
  const trace = await (d.trace ?? traceCode)(t.data, { fetchFn: d.fetchFn, pool: d.pool });
  return trace ? json(200, { trace }) : json(502, { error: "no_trace" });
}

/** GET /api/demo/pack?name=: loads and checks a Demo Pack for the board, with every problem listed when it fails. */
export async function packHandler(req: Request, d: Pick<Deps, "limiter" | "packs">): Promise<Response> {
  const blocked = guard(req, d.limiter);
  if (blocked) return blocked;
  const name = new URL(req.url).searchParams.get("name") ?? "";
  if (!d.packs) return json(503, { error: "packs_not_configured" });
  const r = await d.packs.load(name);
  if (!r.ok) return json(r.status, { error: r.status === 404 ? "not_found" : r.status === 400 ? "bad_name" : "bad_pack", problems: r.problems });
  // The part names and brand colour drive the board's background motion (a part named again rings in the brand).
  const names = (r.pack.system?.parts ?? []).map((x) => ({ label: x.label, aliases: x.aliases ?? [] }));
  return json(200, { name: r.name, product: r.pack.product.name, keyterms: r.keyterms, names, brand: r.pack.product.palette.brand, opening: openingCuesOf(r.pack), team: teamCuesOf(r.pack), closing: closingCuesOf(r.pack) });
}

export { GUARD };
