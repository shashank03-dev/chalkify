// The Demo Pack: what we know about a product before its demo (written in prep by the product-demo skill, as
// demo-packs/<name>.json). Knowledge, never drawings: nothing in it is on the board until the presenter says it.
// checkPack runs every load-time check from the spec and lists every problem, so a bad pack fails in prep, never
// live. briefOf turns a good pack into the DEMO BRIEF the live model reads; keytermsOf gives Deepgram its names.
import { z } from "zod";
import { doodleCatalog } from "@/library/doodles";
import { ICON_IDS } from "@/library/icons";
import { buildSketch, SKETCH } from "@/library/sketch";
import type { DiagramEdge, DiagramNode, Plan, Step } from "@/board/plan";
import { normText, type BoardItem } from "@/board/types";
import type { OpeningCues } from "./opening";
import type { ClosingCues } from "./closing";
import { safePhoto, type TeamCues } from "./team";

export const PACK_LIMITS = { glossary: 60, team: 12, groups: 5, parts: 24, links: 40, flows: 12, topics: 30, facts: 80, inventory: 60, labelWords: 3, labelChars: 24, headingWords: 5, cues: 8 } as const;

/** The board's paper: brand, accent and ring colours must stand out on it (WCAG 3:1 for graphics and large text). */
export const PAPER = "#FCFBF7";

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, "ids are lowercase letters, digits, - and _ (at most 32)");
const text = (max: number) => z.string().trim().min(1).max(max);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "a colour is #RRGGBB");
const cues = z.array(text(80)).max(PACK_LIMITS.cues);

const Pack = z.object({
  schema: z.literal(1),
  pack: z.object({ version: z.number().int().min(1), locked: z.boolean() }).strict(),
  product: z.object({
    name: text(40), saidAs: text(60).optional(), oneLiner: text(160), logoSvg: z.string().max(100_000).optional(),
    palette: z.object({ brand: hex, accent: hex.optional(), fill: hex, ring: hex.optional() }).strict(),
  }).strict(),
  talk: z.object({ minutes: z.number().positive().max(180), explainShare: z.number().min(0).max(1), audience: text(80), opening: text(160).optional(), problem: text(40).optional(), cta: text(160).optional() }).strict(),
  glossary: z.array(z.object({ term: text(40), aliases: z.array(text(40)).max(8), meaning: text(120) }).strict()).max(PACK_LIMITS.glossary),
  facts: z.array(z.object({ id, text: text(200), source: text(300), kind: z.enum(["given", "found", "inferred"]), approved: z.boolean() }).strict()).max(PACK_LIMITS.facts),
  team: z.array(z.object({ name: text(40), saidAs: text(60).optional(), role: text(40).optional(), photo: z.string().max(300).optional() }).strict()).max(PACK_LIMITS.team).optional(),
  system: z.object({
    groups: z.array(z.object({ id, label: text(40) }).strict()).max(PACK_LIMITS.groups),
    parts: z.array(z.object({ id, label: text(40), aliases: z.array(text(40)).max(8).optional(), picture: text(40), group: id.optional(), does: text(120).optional(), facts: z.array(id).optional() }).strict()).max(PACK_LIMITS.parts),
    links: z.array(z.object({ from: id, to: id, style: z.enum(["sync", "async"]).optional(), label: text(30).optional() }).strict()).max(PACK_LIMITS.links),
  }).strict().optional(),
  flows: z.array(z.object({ id, title: text(60), cues, path: z.array(id).min(2).max(12) }).strict()).max(PACK_LIMITS.flows).optional(),
  topics: z.array(z.object({
    id, title: text(60), cues,
    expect: z.array(z.enum(["opening", "team", "system", "flow", "screen", "metric", "closing", "concept"])).max(8),
    parts: z.array(id).optional(), flow: id.optional(), facts: z.array(id).optional(),
    screen: z.object({ image: z.string().max(300), callouts: z.array(z.object({ id, label: text(40), box: z.tuple([z.number(), z.number(), z.number(), z.number()]) }).strict()).max(12) }).strict().optional(),
  }).strict()).max(PACK_LIMITS.topics),
  inventory: z.array(z.object({ picture: text(40), status: z.enum(["exists", "needed"]) }).strict()).max(PACK_LIMITS.inventory),
  /**
   * A part no doodle or icon shows, drawn once in setup as a sketch (the draw_sketch mini-language), so the live board
   * draws the same picture every time. Its part's picture is "sketch".
   */
  sketches: z.record(id, z.object({ title: text(60), parts: z.array(z.object({ id: z.string().max(40), label: z.string().max(80), draw: z.string().max(4000), fill: z.string().max(20).optional() }).strict()).min(1).max(SKETCH.maxParts) }).strict()).optional(),
}).strict();

/** A part's picture when it is the pack's own sketch. */
export const SKETCH_PICTURE = "sketch";

export type DemoPack = z.infer<typeof Pack>;
export type PackCheck = { ok: true; pack: DemoPack } | { ok: false; problems: string[] };

const DOODLE_IDS = new Set(doodleCatalog().map((d) => d.id));
/** A picture the board can draw today: a doodle or an icon. */
export const pictureExists = (p: string) => DOODLE_IDS.has(p) || ICON_IDS.has(p);

/** WCAG contrast ratio of two #RRGGBB colours. */
export function contrast(a: string, b: string): number {
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** Labels are read from the back of the room: a few words (demo-visuals text budget). */
const longLabel = (s: string) => s.trim().split(/\s+/).length > PACK_LIMITS.labelWords || s.length > PACK_LIMITS.labelChars;

/** Every problem with a pack, or the pack. Schema first; the cross-checks need a well-formed pack. */
export function checkPack(raw: unknown): PackCheck {
  const parsed = Pack.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((i) => `${i.path.join(".") || "pack"}: ${i.message}`) };
  const p = parsed.data;
  const problems: string[] = [];
  const unique = (what: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const x of ids) {
      if (seen.has(x)) problems.push(`${what}: id "${x}" is used twice`);
      seen.add(x);
    }
    return seen;
  };
  const sys = p.system ?? { groups: [], parts: [], links: [] };
  const groups = unique("system.groups", sys.groups.map((g) => g.id));
  const parts = unique("system.parts", sys.parts.map((x) => x.id));
  const flows = unique("flows", (p.flows ?? []).map((f) => f.id));
  unique("topics", p.topics.map((t) => t.id));
  const facts = new Map(p.facts.map((f) => [f.id, f]));
  unique("facts", p.facts.map((f) => f.id));

  for (const part of sys.parts) {
    if (part.group && !groups.has(part.group)) problems.push(`system.parts.${part.id}: group "${part.group}" does not exist`);
    if (part.picture === SKETCH_PICTURE) {
      const sk = p.sketches?.[part.id];
      if (!sk || !buildSketch(sk.title, sk.parts)) problems.push(`system.parts.${part.id}: picture "sketch" needs a sketch in sketches.${part.id} that draws`);
    } else if (!pictureExists(part.picture)) problems.push(`system.parts.${part.id}: picture "${part.picture}" does not exist; use the closest existing picture and list the missing one in inventory as needed`);
    if (longLabel(part.label)) problems.push(`system.parts.${part.id}: label "${part.label}" is over the text budget (${PACK_LIMITS.labelWords} words, ${PACK_LIMITS.labelChars} characters)`);
  }
  const linked = new Set<string>();
  for (const l of sys.links) {
    for (const end of [l.from, l.to]) if (!parts.has(end)) problems.push(`system.links: part "${end}" does not exist`);
    if (l.from === l.to) problems.push(`system.links: "${l.from}" links to itself`);
    linked.add(`${l.from}>${l.to}`).add(`${l.to}>${l.from}`);
  }
  for (const f of p.flows ?? []) {
    for (const step of f.path) if (!parts.has(step)) problems.push(`flows.${f.id}: part "${step}" does not exist`);
    f.path.slice(1).forEach((to, i) => { if (!linked.has(`${f.path[i]}>${to}`)) problems.push(`flows.${f.id}: no link between "${f.path[i]}" and "${to}"`); });
  }
  for (const t of p.topics) {
    for (const x of t.parts ?? []) if (!parts.has(x)) problems.push(`topics.${t.id}: part "${x}" does not exist`);
    if (t.flow && !flows.has(t.flow)) problems.push(`topics.${t.id}: flow "${t.flow}" does not exist`);
  }
  // A fact used anywhere must exist, and an inferred one must be approved by the presenter before it can be drawn.
  const uses = [...sys.parts.map((x) => [`system.parts.${x.id}`, x.facts ?? []] as const), ...p.topics.map((t) => [`topics.${t.id}`, t.facts ?? []] as const)];
  for (const [where, ids] of uses) {
    for (const f of ids) {
      const fact = facts.get(f);
      if (!fact) problems.push(`${where}: fact "${f}" does not exist`);
      else if (fact.kind === "inferred" && !fact.approved) problems.push(`${where}: fact "${f}" is inferred and not approved by the presenter`);
    }
  }
  for (const item of p.inventory) {
    const has = pictureExists(item.picture);
    if (item.status === "exists" && !has) problems.push(`inventory: "${item.picture}" is marked exists but is not a doodle or icon`);
    if (item.status === "needed" && has) problems.push(`inventory: "${item.picture}" is marked needed but already exists`);
  }
  const over = (s: string, max: number) => s.trim().split(/\s+/).length > max;
  for (const m of p.team ?? []) {
    if (m.role && over(m.role, PACK_LIMITS.labelWords)) problems.push(`team.${m.name}: role "${m.role}" is over the text budget (${PACK_LIMITS.labelWords} words)`);
    if (m.photo && !safePhoto(m.photo)) problems.push(`team.${m.name}: photo "${m.photo}" must be a web address (https://...) or a path on the site (/team/asha.jpg)`);
  }
  // The opening writes these big on the board (demo-visuals text budget).
  if (p.talk.problem && over(p.talk.problem, PACK_LIMITS.labelWords)) problems.push(`talk.problem: "${p.talk.problem}" is over the text budget (${PACK_LIMITS.labelWords} words)`);
  if (p.talk.cta && over(p.talk.cta, PACK_LIMITS.headingWords)) problems.push(`talk.cta: "${p.talk.cta}" is over the text budget (${PACK_LIMITS.headingWords} words)`);
  if (p.talk.opening && over(p.talk.opening, PACK_LIMITS.headingWords)) problems.push(`talk.opening: "${p.talk.opening}" is over the text budget (${PACK_LIMITS.headingWords} words)`);
  const pal = p.product.palette;
  for (const [name, c] of [["brand", pal.brand], ["accent", pal.accent], ["ring", pal.ring]] as const) {
    if (c && contrast(c, PAPER) < 3) problems.push(`product.palette.${name}: ${c} is too light on the paper (contrast ${contrast(c, PAPER).toFixed(2)}, needs 3)`);
  }
  return problems.length ? { ok: false, problems } : { ok: true, pack: p };
}

/** Facts the board may use: given or found, or inferred and approved. */
const usable = (p: DemoPack) => p.facts.filter((f) => f.kind !== "inferred" || f.approved);

/**
 * The DEMO BRIEF for the live model: the demo's own rules, then the product, parts, links, flows, topics, team,
 * glossary and usable facts, compactly. It goes after the shared prompt, so a board with no pack sends the shared
 * prompt alone, unchanged.
 */
export function briefOf(p: DemoPack): string {
  const sys = p.system;
  const lines = [
    "DEMO BRIEF: this is a product demo. Everything below is prepared knowledge, NOT drawings: nothing here is on the board until the presenter says it.",
    "RULES FOR THIS DEMO",
    "- When FRESH names PARTS (their labels or aliases), draw every part it names, each with its picture and its label (diagram node id = the part id, icon = its picture). No system diagram on BOARD yet: draw_diagram with all the parts FRESH names and the LINKS between them. Already on BOARD: add_to it, with the LINKS below whose other end is already there. A part whose picture is a DOODLE: draw_picture.",
    "- Only parts they have named. Never add a part, link or step from this brief before they say it.",
    "- A FLOW described (its cues, or the path in their words): animate flow on the system diagram, after add_to of any part of its path not on BOARD yet that they named.",
    "- Words that sound like a GLOSSARY term or alias mean that term: write the term.",
    "- Numbers, customers and claims: only what FRESH says or FACTS lists.",
    "- TEAM: the board draws each teammate itself as they are named (name, portrait, role). Never write or draw a teammate's name or role.",
    ...(p.talk.cta ? [`- CLOSING: the board draws the closing itself (a recap, the call to action "${p.talk.cta}", the name). Never write or draw them.`] : []),
    `- OPENING: the board writes the opening itself (${[p.talk.problem && `the problem "${p.talk.problem}"`, `the name "${p.product.name}"`, p.talk.opening && `the tagline "${p.talk.opening}"`, `"Up next: <first topic>"`].filter(Boolean).join(", ")}). Never write, draw or picture any of them; for a line that only says them, call nothing. The BOARD lists it as kind opening.`,
    `PRODUCT: ${p.product.name}${p.product.saidAs ? ` (said "${p.product.saidAs}")` : ""}: ${p.product.oneLiner} Audience: ${p.talk.audience}.`,
  ];
  if (sys?.parts.length) {
    const group = new Map(sys.groups.map((g) => [g.id, g.label]));
    lines.push("PARTS (id: label [picture] group: what it does | aliases):");
    for (const x of sys.parts) lines.push(`- ${x.id}: ${x.label} [${x.picture === SKETCH_PICTURE ? "sketch: its own picture; drawn alone, draw_sketch titled with its label (the board draws the prepared one)" : x.picture}]${x.group ? ` ${group.get(x.group)}` : ""}${x.does ? `: ${x.does}` : ""}${x.aliases?.length ? ` | ${x.aliases.join(", ")}` : ""}`);
    if (sys.links.length) lines.push(`LINKS: ${sys.links.map((l) => `${l.from} -> ${l.to}${l.label ? ` (${l.label})` : ""}`).join("; ")}`);
  }
  if (p.flows?.length) {
    lines.push("FLOWS:");
    for (const f of p.flows) lines.push(`- ${f.title}: ${f.path.join(" -> ")}${f.cues.length ? ` | cues: ${f.cues.join("; ")}` : ""}`);
  }
  if (p.topics.length) lines.push(`TOPICS (talk order): ${p.topics.map((t) => t.title).join("; ")}`);
  if (p.team?.length) lines.push(`TEAM: ${p.team.map((m) => `${m.name}${m.role ? ` (${m.role})` : ""}`).join("; ")}`);
  if (p.glossary.length) lines.push(`GLOSSARY: ${p.glossary.map((g) => `${g.term}${g.aliases.length ? ` (${g.aliases.join(", ")})` : ""}: ${g.meaning}`).join("; ")}`);
  const facts = usable(p);
  if (facts.length) lines.push(`FACTS: ${facts.map((f) => f.text).join(" | ")}`);
  return lines.join("\n");
}

/** Deepgram's cap is 500 tokens for all keyterms, and going over can stop the stream: we stay well under it. */
export const KEYTERM_BUDGET = 350;
/** Conservative token count for a keyterm (more than any real tokenizer gives for plain words). */
export const keytermTokens = (t: string) => t.split(/\s+/).reduce((n, w) => n + Math.ceil(w.length / 3), 0) + 1;

/**
 * Names to boost in speech recognition, most important first: the board's own orders (`fixed`, always kept), the
 * product, teammates, glossary terms and their aliases, then part labels and aliases. Duplicates dropped; stops
 * before the budget.
 */
export function keytermsOf(p: DemoPack, fixed: readonly string[]): string[] {
  const all = [...fixed, p.product.name, ...(p.product.saidAs ? [p.product.saidAs] : []), ...(p.team ?? []).flatMap((m) => [m.name, ...(m.saidAs ? [m.saidAs] : [])]),
    ...p.glossary.flatMap((g) => [g.term, ...g.aliases]), ...(p.system?.parts ?? []).flatMap((x) => [x.label, ...(x.aliases ?? [])])];
  const out: string[] = [];
  const seen = new Set<string>();
  let used = 0;
  for (const t of all) {
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    const cost = keytermTokens(t);
    if (used + cost > KEYTERM_BUDGET) break;
    seen.add(k);
    used += cost;
    out.push(t);
  }
  return out;
}

/**
 * The speech service's word list plus the words the speaker corrected this talk (newest first, so the latest fix
 * is kept when the list is full). Same budget as keytermsOf; the base list keeps its place.
 */
export function withWords(base: readonly string[], words: readonly string[]): string[] {
  const out = [...base];
  const seen = new Set(base.map((t) => t.toLowerCase()));
  let used = base.reduce((n, t) => n + keytermTokens(t), 0);
  for (const w of [...words].reverse()) {
    const cost = keytermTokens(w);
    if (seen.has(w.toLowerCase()) || used + cost > KEYTERM_BUDGET) continue;
    seen.add(w.toLowerCase());
    used += cost;
    out.push(w);
  }
  return out;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const said = (text: string, phrase: string) => new RegExp(`(^|[^a-z0-9])${norm(phrase).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(norm(text));

/**
 * What they said, plus the real name of anything said by an alias or a mishearing ("jiminy" -> Gemini, "server" ->
 * App server): the plan check keeps only nodes that were said, and those were.
 */
export function heardWith(text: string, p: DemoPack): string {
  const names = [...p.glossary.map((g) => [g.term, g.aliases] as const), ...(p.system?.parts ?? []).map((x) => [x.label, x.aliases ?? []] as const)];
  // Longest phrase first, and the words it matched are used up: words inside a longer name or alias never count as
  // a shorter alias ("the app server" is the App server, not also the Browser by its alias "the app").
  const phrases = names.flatMap(([name, aliases]) => [name, ...aliases].map((ph) => ({ name, ph: norm(ph) }))).filter((x) => x.ph).sort((a, b) => b.ph.length - a.ph.length);
  let rest = norm(text);
  const found = new Set<string>();
  for (const { name, ph } of phrases) {
    const next = rest.replace(new RegExp(`(^|[^a-z0-9])${ph.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^a-z0-9])`, "g"), "$1|");
    if (next !== rest) found.add(name);
    rest = next;
  }
  const add = [...new Set(names.map(([name]) => name))].filter((name) => found.has(name) && !said(text, name));
  return add.length ? `${text} ${add.join(" ")}` : text;
}

/**
 * The plan with each diagram node that is a prepared part (by id, label or alias) made exactly that part: its id,
 * its label, when its picture is an icon that icon, and its group's label (the diagram draws it in that zone). Arrows follow renamed nodes; two nodes for the same part
 * become one. A prepared part not named in `spoken` (the recent speech) is left out, with its arrows: nothing from
 * the pack appears before it is said. The model is told all this; this makes sure of it.
 * The prepared links between parts in a step (for add_to, also the parts already in that diagram, from `board` or a
 * draw earlier in the plan) are added when the step leaves them out: the model often drops arrows, and a flow has
 * nothing to run along without them. One arrow per pair, in pack order, never a second one the step has either way.
 * `fresh` (the line just said) names parts already in the newest system diagram: the prepared arrows between them
 * that it doesn't have yet are added too, in the direction prepared ("Gemini answers with tool calls, and the server
 * sends that plan back" drew nothing live: both parts were there, only the way back was new).
 */
export function fitPlan(plan: Plan, p: DemoPack, spoken: string, board: BoardItem[] = [], fresh?: string): Plan {
  const sys = p.system;
  if (!sys?.parts.length) return plan;
  const parts = sys.parts;
  const zoneOf = new Map(sys.groups.map((g) => [g.id, g.label]));
  const heard = heardWith(spoken, p);
  const named = new Set(parts.filter((x) => said(heard, x.label)).map((x) => x.id));
  const partOf = (n: DiagramNode) => parts.find((x) => x.id === n.id) ?? parts.find((x) => [x.label, ...(x.aliases ?? [])].some((a) => norm(a) === norm(n.label)));
  // Shared by the whole plan: an add_to may join to a node a draw in the same plan renamed.
  const rename = new Map<string, string>();
  const fit = (nodes: DiagramNode[], edges: DiagramEdge[]) => {
    const seen = new Set<string>(), out: DiagramNode[] = [];
    for (const n of nodes) {
      const part = partOf(n);
      const zone = part?.group ? zoneOf.get(part.group) : undefined;
      const node: DiagramNode = part ? { ...n, id: part.id, label: part.label, ...(ICON_IDS.has(part.picture) ? { icon: part.picture } : {}), ...(zone ? { group: zone } : {}) } : n;
      rename.set(n.id, node.id);
      if (part && !named.has(part.id)) { dropped.add(part.id); continue; } // not said yet
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      out.push(node);
    }
    const id = (x: string) => rename.get(x) ?? partOf({ id: x, label: x })?.id ?? x;
    return { nodes: out, edges: edges.map((e) => ({ ...e, from: id(e.from), to: id(e.to) })).filter((e) => e.from !== e.to && !dropped.has(e.from) && !dropped.has(e.to)) };
  };
  const dropped = new Set<string>();
  const ids = new Set(parts.map((x) => x.id));
  const pair = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
  const linked = (nodes: DiagramNode[], edges: DiagramEdge[], old: Set<string>): DiagramEdge[] => {
    const fresh = new Set(nodes.map((n) => n.id).filter((x) => ids.has(x) && !old.has(x)));
    const have = new Set(edges.map((e) => pair(e.from, e.to)));
    const add: DiagramEdge[] = [];
    for (const l of sys.links) {
      const ends = [l.from, l.to];
      if (!ends.some((x) => fresh.has(x)) || !ends.every((x) => fresh.has(x) || old.has(x)) || have.has(pair(l.from, l.to))) continue;
      have.add(pair(l.from, l.to));
      add.push(l.label ? { from: l.from, to: l.to, label: l.label } : { from: l.from, to: l.to });
    }
    return [...edges, ...add];
  };
  const drawn = new Map<string, DiagramNode[]>(); // ref -> nodes of a diagram drawn earlier in this plan
  const steps = plan.steps.flatMap((s): Step[] => {
    if (s.do === "draw" && s.item.kind === "diagram") {
      const f = fit(s.item.nodes, s.item.edges);
      if (!f.nodes.length) return [];
      if (s.ref) drawn.set(s.ref, f.nodes);
      return [{ ...s, item: { ...s.item, nodes: f.nodes, edges: linked(f.nodes, f.edges, new Set()) } }];
    }
    if (s.do === "add_to") {
      const f = fit(s.nodes, s.edges);
      const t = s.target;
      const before = "ref" in t ? (drawn.get(t.ref) ?? []).map((n) => n.id) : (board.find((b) => b.id === t.id)?.parts ?? []).map((x) => x.id);
      const edges = linked(f.nodes, f.edges, new Set(before));
      return f.nodes.length || edges.length ? [{ ...s, ...f, edges }] : [];
    }
    return [s];
  });
  // A part with its own prepared sketch, drawn alone: the prepared sketch, so it looks the same every time.
  const sketched = (title: string) => parts.find((x) => x.picture === SKETCH_PICTURE && [x.label, ...(x.aliases ?? [])].some((a) => norm(a) === norm(title)));
  for (const [i, s] of steps.entries()) {
    if (s.do !== "draw" || (s.item.kind !== "sketch" && s.item.kind !== "doodle")) continue;
    const part = sketched(s.item.title), sk = part && p.sketches?.[part.id];
    const built = sk ? buildSketch(sk.title, sk.parts) : null;
    if (part && built) steps[i] = { ...s, item: { kind: "sketch", title: part.label, sketch: built } };
  }
  const back = fresh ? saidLinks(p, fresh, board, steps) : null;
  if (!back) return { ...plan, steps };
  // What they said, not a guess: on its own it is drawn even when the model was unsure there was anything to draw.
  return { ...plan, sure: steps.length ? plan.sure : Math.max(plan.sure, 0.9), steps: [...steps, back] };
}

/** The prepared arrows between parts `fresh` names that the newest system diagram has both of but not that arrow. */
function saidLinks(p: DemoPack, fresh: string, board: BoardItem[], steps: Step[]): Step | null {
  const sys = p.system!, ids = new Set(sys.parts.map((x) => x.id));
  const d = board.findLast((b) => b.kind === "diagram" && (b.parts ?? []).some((x) => ids.has(x.id)));
  if (!d) return null;
  const heard = heardWith(fresh, p), on = new Set(d.parts!.map((x) => x.id));
  const now = new Set(sys.parts.filter((x) => on.has(x.id) && said(heard, x.label)).map((x) => x.id));
  const key = (e: { from: string; to: string }) => `${e.from}\u0000${e.to}`;
  const have = new Set([...(d.links ?? []), ...steps.flatMap((s) => (s.do === "add_to" && "id" in s.target && s.target.id === d.id ? s.edges : []))].map(key));
  const edges = sys.links.filter((l) => now.has(l.from) && now.has(l.to) && !have.has(key(l))).map((l) => (l.label ? { from: l.from, to: l.to, label: l.label } : { from: l.from, to: l.to }));
  return edges.length ? { do: "add_to", target: { id: d.id }, nodes: [], edges } : null;
}

/**
 * What the page needs to play the opening (src/demo/opening.ts): the name and how it is said, the problem, the
 * tagline and the ways of saying it (cues of the opening topics that don't name the product), the first topic of the
 * talk proper, the brand and the logo.
 */
export function openingCuesOf(p: DemoPack): OpeningCues {
  const name = ` ${normText(p.product.name)} `;
  const opens = (t: DemoPack["topics"][number]) => t.expect.includes("opening");
  const first = p.topics.find((t) => !opens(t));
  return {
    product: p.product.name, ...(p.product.saidAs ? { saidAs: p.product.saidAs } : {}),
    ...(p.talk.problem ? { problem: p.talk.problem } : {}), ...(p.talk.opening ? { line: p.talk.opening } : {}),
    lineCues: p.topics.filter(opens).flatMap((t) => t.cues).filter((q) => !` ${normText(q)} `.includes(name)),
    ...(first ? { next: { title: first.title, cues: first.cues } } : {}),
    brand: p.product.palette.brand, ...(p.product.logoSvg ? { logo: p.product.logoSvg } : {}),
  };
}

/** What the page needs for the team intro (src/demo/team.ts); null when the pack has no team. */
export function teamCuesOf(p: DemoPack): TeamCues | null {
  if (!p.team?.length) return null;
  return { product: p.product.name, brand: p.product.palette.brand, ...(p.product.logoSvg ? { logo: p.product.logoSvg } : {}), members: p.team };
}

/** What the page needs for the closing (src/demo/closing.ts); null when the pack has no call to action. */
export function closingCuesOf(p: DemoPack): ClosingCues | null {
  if (!p.talk.cta) return null;
  const part = (t: DemoPack["topics"][number]) => (t.expect.includes("closing") ? "closing" : t.expect.includes("opening") ? "opening" : "talk");
  return {
    product: p.product.name, brand: p.product.palette.brand, ...(p.product.logoSvg ? { logo: p.product.logoSvg } : {}), cta: p.talk.cta,
    cues: p.topics.filter((t) => part(t) === "closing").flatMap((t) => t.cues),
    topics: p.topics.map((t) => ({ title: t.title, cues: t.cues, part: part(t) })),
  };
}
