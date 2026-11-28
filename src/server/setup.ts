// The demo setup's server side (spec section 6): the analysis that drafts a Demo Pack from the presenter's text (and
// search snippets about their URL), the small edits from their feedback, and the check of a pack made in setup before
// the board uses it. Keys stay on the server; every pack is checked with the same schema and checkPack as a file pack.
import { z } from "zod";
import { KEYTERMS } from "@/board/asr";
import { closingCuesOf, keytermsOf, openingCuesOf, teamCuesOf, type DemoPack } from "@/demo/pack";
import type { OpeningCues } from "@/demo/opening";
import type { TeamCues } from "@/demo/team";
import type { ClosingCues } from "@/demo/closing";
import { applyEdits, checkInline, cleanDemo, DEMO, DRAFT_TOOL, draftPrompt, draftToPack, packBytes, REVISE_TOOL, revisePrompt, urlOf, type Snippet } from "@/setup/demo";
import { brandPalette, type Found } from "@/setup/brand";
import { DROP } from "@/setup/drop";
import { applyLessonEdits, cleanRead, LESSON_EDIT_TOOL, lessonEditPrompt, lessonOf, misfits, READ_TOOL, readPrompt, type LessonPlan, type ReadPiece, type Understood } from "@/setup/understand";
import type { FunctionDeclaration } from "@/board/tools";
import { guard, readJson, type RateLimiter } from "./guard";
import type { Pool } from "./pool";
import { askTools } from "./providers";
import { researchTopic, searchWeb } from "./research";
import { cleanSvg, coloursOf, readSite, type SiteFacts } from "./site";

/** Lanes tried per call, the time each may take, and the output budget (a draft is longer than a board answer). */
export const SETUP = { lanes: 2, timeoutMs: 25_000, draftTokens: 4000, editTokens: 1200, snippets: 5, snippetChars: 300 } as const;

export interface SetupDeps {
  env: { SEARCH_URL?: string; SEARCH_KEY?: string };
  fetchFn: typeof fetch;
  limiter: RateLimiter;
  pool?: Pool | null;
  /** Reads the presenter's own page (site.ts); swapped in tests. */
  site?: (url: string) => Promise<SiteFacts | null>;
}

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** One tool call on the pool's best lanes (two at most); its arguments, or null when no lane answered with it. */
export async function askOne(pool: Pool, fetchFn: typeof fetch, prompt: string, tool: FunctionDeclaration, maxTokens: number): Promise<unknown | null> {
  const tried: ReturnType<Pool["pick"]>[] = [];
  for (let i = 0; i < SETUP.lanes; i++) {
    const lane = pool.pick(tried as never);
    if (!lane) return null;
    tried.push(lane);
    pool.start(lane);
    const t0 = Date.now();
    const t = await askTools(lane, { system: [], user: prompt, tools: [tool], maxTokens }, fetchFn, AbortSignal.timeout(SETUP.timeoutMs));
    const args = t.ok ? t.calls.find((c) => c.name === tool.name)?.args : undefined;
    pool.report(lane, t.ok ? (args ? "ok" : "busy") : t.kind, Date.now() - t0);
    if (args) return args;
  }
  return null;
}

/** What the page and the board need from a pack: its product, the speech keyterms, and the cues the board plays. */
export interface PackLook { product: string; keyterms: string[]; names: { label: string; aliases: string[] }[]; brand: string; topics: string[]; opening: OpeningCues; team: TeamCues | null; closing: ClosingCues | null }
export const packLook = (p: DemoPack): PackLook => ({
  product: p.product.name, keyterms: keytermsOf(p, KEYTERMS), names: (p.system?.parts ?? []).map((x) => ({ label: x.label, aliases: x.aliases ?? [] })), brand: p.product.palette.brand,
  opening: openingCuesOf(p), team: teamCuesOf(p), closing: closingCuesOf(p),
  topics: p.topics.filter((t) => !t.expect.includes("opening") && !t.expect.includes("closing")).map((t) => t.title),
});

/** Search snippets about their URL (only with search set up): titles and text only, shortened, never the pages. */
async function snippetsFor(url: string | null, d: SetupDeps): Promise<Snippet[]> {
  if (!url || !d.env.SEARCH_URL || !d.env.SEARCH_KEY) return [];
  const host = new URL(url).hostname;
  const hits = await searchWeb(host, { searchUrl: d.env.SEARCH_URL, searchKey: d.env.SEARCH_KEY, fetchFn: d.fetchFn }).catch(() => []);
  return hits.slice(0, SETUP.snippets).map((h) => ({ title: h.title.slice(0, 120), url: h.url, content: h.content.slice(0, SETUP.snippetChars) }));
}

const Piece = z.object({ name: z.string().trim().min(1).max(300), kind: z.enum(["typed", "text", "slides", "doc", "pdf", "logo", "link"]), text: z.string().max(DROP.pieceChars) });
const Drop = z.object({ pieces: z.array(Piece).min(1).max(DROP.files + DROP.links + 1) });

/** The site's page as a piece the model reads (title, description, its words). */
const sitePiece = (s: SiteFacts): ReadPiece => ({ name: s.url, kind: "site", text: [s.title, s.description, s.text].filter(Boolean).join("\n") });

/**
 * POST /api/setup/understand {pieces}: everything dropped (read in the browser, src/setup/drop.ts). Reads the sites
 * they linked, asks the model what the talk is, and returns a lesson plan (roadmap and notes) or a demo brief (a
 * checked Demo Pack in their brand colours), with the pieces that don't belong to it. Never invents.
 */
export async function understandHandler(req: Request, d: SetupDeps): Promise<Response> {
  const blocked = guard(req, d.limiter);
  if (blocked) return blocked;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const p = Drop.safeParse(body.value);
  if (!p.success) return json(400, { error: "bad_request" });
  if (!d.pool?.lanes.length) return json(503, { error: "ai_not_configured" });
  const pieces = p.data.pieces;
  const links = pieces.filter((x) => x.kind === "link").slice(0, DROP.links);
  const sites = (await Promise.all(links.map((l) => (d.site ?? readSite)(l.text).catch(() => null)))).filter((x): x is SiteFacts => !!x);
  const reading: ReadPiece[] = [...pieces.filter((x) => x.kind !== "link"), ...sites.map(sitePiece)];
  if (!reading.length) return json(422, { error: "nothing_to_read" });
  const read = cleanRead(await askOne(d.pool, d.fetchFn, readPrompt(reading), READ_TOOL, SETUP.editTokens * 2));
  if (!read) return json(502, { error: "analysis_failed" });
  const warnings = misfits(read, [...pieces, ...sites.map((x) => ({ name: x.url, kind: "site" }))]);
  const text = reading.filter((x) => x.kind !== "logo").map((x) => `${x.name}:\n${x.text}`).join("\n\n");
  if (read.kind === "lesson") {
    // Too little in the material to draw from (a typed line): the topic is looked up, as the board would.
    const needs = !read.things.length && d.env.SEARCH_URL && d.env.SEARCH_KEY;
    const research = needs ? await researchTopic(read.title, { searchUrl: d.env.SEARCH_URL!, searchKey: d.env.SEARCH_KEY!, fetchFn: d.fetchFn, pool: d.pool }) : null; // never throws
    const out: Understood = { kind: "lesson", title: read.title, summary: read.summary, warnings, lesson: lessonOf(read, research) };
    return json(200, out);
  }
  const form = cleanDemo({ product: read.title, oneLiner: read.one_liner ?? read.summary, audience: read.audience ?? "", minutes: read.minutes ? String(read.minutes) : "", script: text, url: sites[0]?.url ?? links[0]?.text ?? "" });
  const snippets: Snippet[] = [...sites.map((x) => ({ title: x.title, url: x.url, content: [x.description, x.text].filter(Boolean).join(" ").slice(0, 1500) })), ...(await snippetsFor(urlOf(form), d))];
  const raw = await askOne(d.pool, d.fetchFn, draftPrompt(form, snippets), DRAFT_TOOL, SETUP.draftTokens);
  if (!raw) return json(502, { error: "analysis_failed" });
  const r = draftToPack(raw, form);
  // Their brand: a logo they dropped beats the site's; its colours come first (brand-palette skill, order of trust).
  const dropped = pieces.find((x) => x.kind === "logo"), logo = (dropped && cleanSvg(dropped.text)) ?? sites.find((x) => x.logo)?.logo ?? null;
  const found: Found[] = [...(logo ? coloursOfLogo(logo) : []), ...sites.flatMap((x) => x.colours)].filter((f, i, all) => all.findIndex((g) => g.hex === f.hex) === i);
  const brand = brandPalette(found);
  r.pack.product.palette = brand.palette;
  if (logo && packBytes({ ...r.pack, product: { ...r.pack.product, logoSvg: logo } }) <= DEMO.packMax) r.pack.product.logoSvg = logo;
  const inline = checkInline(r.pack);
  const out: Understood = {
    kind: "demo", title: read.title, summary: read.summary, warnings,
    demo: { pack: r.pack, pending: r.pending, ...(inline.ok ? {} : { problems: inline.problems }) },
    ...(brand.checked.length ? { brand: brand.checked.map((c) => ({ from: c.from, input: c.input, use: c.use, verdict: c.verdict })) } : {}),
  };
  return json(200, out);
}

/** A logo's own colours, most used first. */
function coloursOfLogo(svg: string): Found[] {
  return coloursOf("", "", svg);
}

const ReviseLesson = z.object({ kind: z.literal("lesson"), lesson: z.object({ title: z.string().max(80), roadmap: z.object({ title: z.string(), items: z.array(z.object({ id: z.string(), title: z.string(), from: z.enum(["plan", "added"]), state: z.enum(["todo", "now", "done"]) })).max(20) }).passthrough(), notes: z.unknown(), audience: z.string().max(80).optional(), minutes: z.number().optional() }).passthrough(), feedback: z.string().trim().min(1).max(500) });
const Revise = z.object({ pack: z.unknown(), feedback: z.string().trim().min(1).max(500) });

/** POST /api/setup/revise {pack, feedback}: the pack with the small edits the feedback asked for, and what changed. */
export async function reviseHandler(req: Request, d: SetupDeps): Promise<Response> {
  const blocked = guard(req, d.limiter);
  if (blocked) return blocked;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const lesson = ReviseLesson.safeParse(body.value);
  if (lesson.success) {
    if (!d.pool?.lanes.length) return json(503, { error: "ai_not_configured" });
    const l = lesson.data.lesson as unknown as LessonPlan;
    const raw = await askOne(d.pool, d.fetchFn, lessonEditPrompt(l, lesson.data.feedback), LESSON_EDIT_TOOL, SETUP.editTokens);
    if (!raw) return json(502, { error: "revise_failed" });
    const out = applyLessonEdits(l, raw);
    return json(200, { lesson: out.lesson, applied: out.applied });
  }
  const r = Revise.safeParse(body.value);
  if (!r.success) return json(400, { error: "bad_request" });
  const c = checkInline(r.data.pack);
  if (!c.ok) return json(422, { error: "bad_pack", problems: c.problems });
  if (!d.pool?.lanes.length) return json(503, { error: "ai_not_configured" });
  const raw = await askOne(d.pool, d.fetchFn, revisePrompt(c.pack, r.data.feedback), REVISE_TOOL, SETUP.editTokens);
  if (!raw) return json(502, { error: "revise_failed" });
  const out = applyEdits(c.pack, raw);
  const after = checkInline(out.pack);
  // An edit that breaks the pack is not kept: the presenter gets the pack as it was, and why.
  return after.ok ? json(200, { pack: out.pack, applied: out.applied }) : json(200, { pack: c.pack, applied: [], problems: after.problems });
}

/** POST /api/demo/pack/check {pack}: a pack made in setup, checked like a file pack (and at most 24 KB), for the board. */
export async function inlinePackHandler(req: Request, d: Pick<SetupDeps, "limiter">): Promise<Response> {
  const blocked = guard(req, d.limiter);
  if (blocked) return blocked;
  const body = await readJson(req);
  if (!body.ok) return body.res;
  const c = checkInline((body.value as { pack?: unknown } | null)?.pack);
  return c.ok ? json(200, packLook(c.pack)) : json(422, { error: "bad_pack", problems: c.problems });
}
