// The board AI answers with tool calls (Gemini function calling): first `analyze` (what was said, the plan, how
// sure it is), then the steps. parsePlan turns those calls into a typed, checked Plan. Anything off-spec is
// dropped step by step: an unknown picture, a target that is not on the board, a broken formula card. A wrong
// action on a live board is worse than no action, so a step is only kept when every part of it checks out.
import { z } from "zod";
import { TONE_NAMES } from "@/library/design";
import { doodleCatalog } from "@/library/doodles";
import { ICON_IDS } from "@/library/icons";
import { SHAPE_KINDS } from "@/library/shapes";
import { buildSketch, SKETCH } from "@/library/sketch";
import { resolveComponent } from "./catalog";
import { SPOTS, type Spot } from "./compose";
import { LIMITS, resolveRef } from "./decision";
import { cleanCode, cleanNotes, clip, CODE, codeSaid, languageName, runSaid } from "./trace";
import type { BoardItem, InkItem, Item, Target } from "./types";
import type { Tone } from "@/library/design";

export const RELATIONS = ["inside", "around", "left_of", "right_of", "above", "below"] as const;
export type Relation = (typeof RELATIONS)[number];
/**
 * point = ring it; flow = a dot travels its arrows; run = step through a code drawing line by line (trace.ts); the rest
 * move the drawing itself, in stop motion.
 */
export const MOTIONS = ["point", "flow", "pulse", "shake", "spin", "grow", "run"] as const;
export type Motion = (typeof MOTIONS)[number];
export const CAMERA_OPS = ["zoom_to", "zoom_in", "zoom_out", "zoom_fit", "back"] as const;
export type CameraOp = (typeof CAMERA_OPS)[number];
export const ERASE = ["it", "all", "last"] as const;
export const SIZES = ["bigger", "smaller"] as const;
/**
 * Who FRESH is said to: board = an order to Chalkify itself; teaching = explaining the subject to the room (draw what
 * is new); people = talking to the room or one person with nothing to show (a question to a student, admin, an aside).
 */
export const ADDRESSEES = ["board", "teaching", "people"] as const;
export type Addressee = (typeof ADDRESSEES)[number];

/**
 * Steps kept per answer, nodes per add_to, nodes per diagram. `unanalyzed`: how sure an answer counts as when it
 * skipped analyze: enough to draw (SESSION.minSure), never enough to erase (SESSION.commitAt).
 */
export const PLAN = { maxSteps: 8, maxAddNodes: 6, maxNodes: 8, unanalyzed: 0.7 } as const;
/** Annotations: kept per answer, on one drawing at most, and the longest label in words. */
export const NOTES = { perAnswer: 4, perDrawing: 6, words: 4 } as const;

/** A drawing already on the board ({ id, part? }) or one made earlier in the same plan ({ ref, part? }). */
export type PlanTarget = Target | { ref: string; part?: string };
export interface Placement { relation: Relation; of: PlanTarget }
/** `group`: the zone it is drawn in (a Demo Pack group label); set only from the pack (fitPlan), never by the model. */
export interface DiagramNode { id: string; label: string; icon?: string; color?: Tone; group?: string }
export interface DiagramEdge { from: string; to: string; label?: string }

export type Step =
  | { do: "draw"; ref?: string; item: Item; at?: Placement }
  | { do: "add_to"; target: PlanTarget; nodes: DiagramNode[]; edges: DiagramEdge[] }
  | { do: "connect"; from: PlanTarget; to: PlanTarget; label?: string }
  | { do: "change"; target: PlanTarget; at?: Placement; size?: (typeof SIZES)[number]; color?: Tone; label?: string }
  | { do: "animate"; target: PlanTarget; motion: Motion }
  /** A label with an arrow to a drawing already on the board, a part of it, a spot on it, or the speaker's own ink. */
  | { do: "annotate"; target: PlanTarget; label: string; spot?: Spot }
  | { do: "camera"; op: CameraOp; target?: PlanTarget }
  | { do: "erase"; what: (typeof ERASE)[number]; target?: PlanTarget };

export interface Plan {
  /** What the AI heard and what it decided, in its words (for the log; the board shows what actually ran). */
  heard: string;
  plan: string;
  /** 0..1. Not trusted on its own: every step is still checked. */
  sure: number;
  /** Who it was said to, as the model judged it (analyze). Unset: the model did not say. */
  to?: Addressee;
  /** analyze retake_of: the drawing this answer draws again in a new form (a second take). Set only with a drawing step. */
  retakeOf?: Target;
  /** analyze recalls: the earlier drawing FRESH refers back to (a callback). */
  recalls?: Target;
  /** analyze redraw_of: the drawing they said is wrong; this answer's first drawing replaces it in place. Set only with a drawing step. */
  redrawOf?: Target;
  /** analyze covers: the roadmap items FRESH explains, by id (only ids on the ROADMAP sent). */
  covers?: string[];
  /** analyze fixes: words the speech service heard wrong, as the speaker meant them (kept for the rest of the talk). */
  fixes?: WordFix[];
  steps: Step[];
}

/** A word the speech service got wrong ("polyogre") and the word the speaker meant ("Puliyogare"). */
export interface WordFix { wrong: string; right: string }
/** Word fixes kept per answer, and the longest word or phrase. */
export const FIXES = { perAnswer: 3, chars: 40 } as const;
/** Word fixes a talk keeps (and sends with every call), newest kept. */
export const SPELLINGS_MAX = 20;

export interface ToolCall { name: string; args: unknown }

export const NOTHING: Plan = { heard: "", plan: "", sure: 0, steps: [] };

const str = (max: number) => z.string().trim().min(1).max(max);
const opt = (max: number) => z.string().trim().max(max).optional().catch(undefined).transform((s) => s || undefined);
const color = z.enum(TONE_NAMES).optional().catch(undefined).transform((c) => (c === "ink" ? undefined : c));
const ref = z.string().trim().regex(/^[a-z][a-z0-9_]{0,15}$/i).optional().catch(undefined);
const at = z.object({ relation: z.enum(RELATIONS), of: z.string() }).optional().catch(undefined);
const node = z.object({ id: str(32), label: str(LIMITS.label), icon: z.string().optional().catch(undefined), color });
const edge = z.object({ from: str(32), to: str(32), label: opt(LIMITS.label) });

const DOODLES = new Map(doodleCatalog().map((d) => [d.id, d]));
const slug = (s: string) => s.trim().toLowerCase().replace(/[\s_]+/g, "-");
/** An icon id kept only when it is a real icon: a wrong picture is worse than words. */
const iconOf = (s: string | undefined) => (s && ICON_IDS.has(slug(s)) ? slug(s) : undefined);
const cleanNode = (n: z.infer<typeof node>): DiagramNode => ({ id: n.id, label: n.label, ...(iconOf(n.icon) ? { icon: iconOf(n.icon) } : {}), ...(n.color ? { color: n.color } : {}) });
const cleanEdge = (e: z.infer<typeof edge>): DiagramEdge => (e.label ? { from: e.from, to: e.to, label: e.label } : { from: e.from, to: e.to });

const Analyze = z.object({
  heard: z.string().catch(""), plan: z.string().catch(""), sure: z.number().catch(0), to: z.enum(ADDRESSEES).optional().catch(undefined),
  retake_of: z.string().optional().catch(undefined), recalls: z.string().optional().catch(undefined), redraw_of: z.string().optional().catch(undefined), covers: z.array(z.unknown()).optional().catch(undefined),
  fixes: z.array(z.unknown()).optional().catch(undefined),
});
const Fix = z.object({ wrong: z.string().trim().min(1).max(FIXES.chars), right: z.string().trim().min(1).max(FIXES.chars) });
const DrawShape = z.object({ ref, shape: z.enum(SHAPE_KINDS), label: opt(LIMITS.label), color, at });
const DrawPicture = z.object({ ref, picture: z.string(), label: opt(LIMITS.label), title: opt(LIMITS.title), at });
const DrawDiagram = z.object({ ref, title: str(LIMITS.title), nodes: z.array(node).min(1).max(PLAN.maxNodes), edges: z.array(edge).max(LIMITS.edges).catch([]).optional(), color, at });
/** A correction's sides, in words (board-corrections rule 7): what they said, and the fact. */
export const CORRECTION_WORDS = { wrong: 6, right: 8 } as const;
const wordsMax = (n: number) => z.string().trim().min(1).max(80).refine((s) => s.split(/\s+/).length <= n).optional().catch(undefined);
const Write = z.object({
  ref, style: z.enum(["heading", "note", "formula", "correction", "code"]), title: opt(LIMITS.title), color, at,
  // Code is longer than any note or formula; its own limits are checked by cleanCode.
  // Not trimmed: code keeps its first line's indentation (cleanCode); the other styles trim it (writeItem).
  text: z.string().max(CODE.maxLines * (CODE.maxCols + 1) + 200).optional().catch(undefined),
  language: opt(40), explain: z.array(z.unknown()).optional().catch(undefined),
  wrong: wordsMax(CORRECTION_WORDS.wrong), right: wordsMax(CORRECTION_WORDS.right),
  variables: z.array(z.object({ symbol: str(LIMITS.symbol), meaning: str(LIMITS.meaning) })).max(LIMITS.variables).catch([]).optional(),
});
const DrawComponent = z.object({ ref, component: z.string(), params_json: z.string().optional().catch(undefined), title: opt(LIMITS.title), at });
const SketchPart = z.object({ id: z.string().trim().max(40).catch(""), label: z.string().trim().max(SKETCH.maxLabel * 2).catch(""), draw: z.string().max(4000), fill: z.string().optional().catch(undefined) });
const DrawSketch = z.object({ ref, title: str(LIMITS.title), parts: z.array(z.unknown()).min(1).transform((xs) => xs.slice(0, SKETCH.maxParts).flatMap((x) => { const r = SketchPart.safeParse(x); return r.success ? [r.data] : []; })), at });
const AddTo = z.object({ target: z.string(), nodes: z.array(node).max(PLAN.maxAddNodes).catch([]).optional(), edges: z.array(edge).max(LIMITS.edges).catch([]).optional() });
const Connect = z.object({ from: z.string(), to: z.string(), label: opt(LIMITS.label) });
const Change = z.object({ target: z.string(), move: at, size: z.enum(SIZES).optional().catch(undefined), color, label: opt(LIMITS.note) });
const Animate = z.object({ target: z.string(), motion: z.enum(MOTIONS) });
const Annotate = z.object({
  target: z.string(), spot: z.enum(SPOTS).optional().catch(undefined),
  label: z.string().trim().min(1).max(LIMITS.label).refine((s) => s.split(/\s+/).length <= NOTES.words),
});
const Camera = z.object({ op: z.enum(CAMERA_OPS), target: z.string().optional().catch(undefined) });
const Erase = z.object({ what: z.enum(ERASE), target: z.string().optional().catch(undefined) });

const STOP = new Set(["the", "and", "for", "with", "from", "into", "that", "this", "then", "our", "their", "its", "back", "out", "off", "over"]);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w));
/**
 * Was this label actually said? True when one of its words (3+ letters) matches a word in `said` on its first
 * 4 letters ("checks" ~ "check", "servers" ~ "server"). Used where invention is most likely: growing a diagram,
 * and anything drawn from half a sentence (seen live: "and then the server" grew a "Database" node).
 */
export function grounded(label: string, said: string): boolean {
  const heard = new Set(words(said).map((w) => w.slice(0, 4)));
  return words(label).some((w) => heard.has(w.slice(0, 4)));
}

/**
 * Speech that frames a claim as someone's mistake or a test for the class ("a common mistake is...", "students often
 * think...", "spot my mistake"): never corrected, whatever the model says (seen 2026-12-01 on gemini-3.5-flash-lite:
 * "a common mistake is to say we have seasons because..." corrected 6 runs in 7).
 */
const FRAMED = /\b(?:common (?:mistake|misconception|myth|error)|misconceptions?|myths?|(?:people|students|kids|children|many|some|most|they) (?:often |usually |sometimes |wrongly |still )?(?:think|say|believe|assume)|(?:it'?s|it is) (?:wrong|a mistake) to (?:say|think)|spot (?:my|the) (?:mistake|error)|is that (?:right|correct)|true or false)\b/i;
export const framed = (said: string) => FRAMED.test(said);

/** Diagram from nodes and edges: duplicate node ids dropped (first wins), edges only between real, different nodes. */
function diagramItem(title: string, rawNodes: z.infer<typeof node>[], rawEdges: z.infer<typeof edge>[], c: Tone | undefined): Item {
  const seen = new Set<string>();
  const nodes = rawNodes.filter((n) => !seen.has(n.id) && seen.add(n.id)).map(cleanNode);
  const edges = rawEdges.filter((e) => seen.has(e.from) && seen.has(e.to) && e.from !== e.to).map(cleanEdge);
  return { kind: "diagram", title, nodes, edges, ...(c ? { color: c } : {}) };
}

/** A doodle (labelled illustration) when one exists, else that one icon picture, else nothing. */
function pictureItem(picture: string, label: string | undefined, title: string | undefined): Item | null {
  const id = slug(picture);
  const d = DOODLES.get(id);
  if (d) return { kind: "doodle", doodle: d.id, title: title ?? d.title };
  if (!ICON_IDS.has(id)) return null;
  const name = label ?? id.replace(/-/g, " ");
  return { kind: "diagram", title: title ?? name, nodes: [{ id: "a", label: name, icon: id }], edges: [] };
}

function writeItem(w: z.infer<typeof Write>): Item | null {
  if (w.style === "code") return codeItem(w);
  // Longer than a formula: not a note, heading or formula the board can write.
  if (w.text !== undefined && w.text.trim().length > LIMITS.tex) return null;
  if (w.style === "correction") return w.wrong && w.right ? { kind: "correction", wrong: w.wrong, right: w.right } : null;
  const text = w.text?.trim();
  if (!text) return null;
  if (w.style === "formula") {
    const variables = (w.variables ?? []).filter((v) => text.includes(v.symbol)); // cards only for symbols in it
    return { kind: "formula", tex: text, variables, title: w.title ?? text, ...(w.color ? { color: w.color } : {}) };
  }
  return { kind: "note", style: w.style === "heading" ? "heading" : "text", text: text.slice(0, LIMITS.note), ...(w.color ? { color: w.color } : {}) };
}

/** A code drawing: the program in clean lines (cleanCode), a title, its language, notes on real lines only. */
function codeItem(w: z.infer<typeof Write>): Item | null {
  const lines = w.text ? cleanCode(w.text) : null;
  if (!lines) return null;
  const language = clip(languageName(w.language ?? ""), CODE.language);
  const title = clip(w.title ?? "", CODE.title) || (language ? `${language} code` : "Code");
  // The tool calls a note's words "note"; the drawing keeps them as "text".
  const raw = (w.explain ?? []).map((x) => (x && typeof x === "object" ? { line: (x as { line?: unknown }).line, text: (x as { note?: unknown; text?: unknown }).note ?? (x as { text?: unknown }).text } : x));
  return { kind: "code", title, language, lines, notes: cleanNotes(raw, lines) };
}

function componentItem(c: { component: string; params_json?: string; title?: string }): Item | null {
  let params: unknown = {};
  try {
    params = c.params_json ? JSON.parse(c.params_json) : {};
  } catch {
    params = {}; // bad params: the component's defaults, never no drawing
  }
  const r = resolveComponent(c.component, params) ?? resolveComponent(c.component, {});
  return r ? { kind: "component", ...r, title: c.title ?? c.component } : null;
}

/**
 * Calls -> Plan. `board` is the list the prompt showed (s1 = board[0]), so "s3" and "s3.root" resolve to real
 * drawings. New drawings may name themselves (`ref`) so later steps in the same answer can use them
 * ("a square inside the circle": draw circle ref c1, then draw square at inside c1).
 */
export function parsePlan(calls: ToolCall[], board: BoardItem[], said?: { text: string; unfinished?: boolean }, roadmap: readonly string[] = [], ink: readonly InkItem[] = []): Plan {
  const plan: Plan = { heard: "", plan: "", sure: PLAN.unanalyzed, steps: [] };
  let marks: z.infer<typeof Analyze> | null = null;
  /**
   * Nodes kept only when said: always for add_to, for every diagram when FRESH is half a sentence or announces a topic. Not when they asked
   * the board itself for it ("list the ingredients"): then the answer is the board's own, by request.
   */
  const keepSaid = <T extends { label: string }>(nodes: T[], strict: boolean) => (said && strict && marks?.to !== "board" ? nodes.filter((n) => grounded(n.label, said.text)) : nodes);
  const half = !!said?.unfinished;
  // A topic announced (this answer writes a heading): its parts are drawn as they are taught, never ahead of the
  // speaker (seen live: "today, photosynthesis" drew all six parts at once, then the teaching line only pointed).
  const announcing = calls.some((c) => c.name === "write" && (c.args as { style?: unknown } | undefined)?.style === "heading");
  const refs = new Set<string>();
  /** A code drawing: one on the board, or one this answer draws (its whole drawing, whatever part was named). */
  const isCode = (t: PlanTarget) => ("id" in t ? board.find((b) => b.id === t.id)?.kind === "code" : plan.steps.some((x) => x.do === "draw" && x.ref === t.ref && x.item.kind === "code"));
  /** `exact`: a part that is not on the board fails, instead of meaning the whole drawing (erase and change). */
  const target = (s: string | undefined, exact = false): PlanTarget | null => {
    if (!s) return null;
    const onBoard = resolveRef(s, board);
    if (onBoard) return exact && /^s\d+\./i.test(s.trim()) && !("part" in onBoard) ? null : onBoard;
    // "s3" on a 2-item board: the number this answer's first drawing will get once drawn (seen live: a picture placed
    // below the heading written just before it). Named by that drawing's ref, given one ("@1") if it has none.
    const next = /^s(\d+)$/i.exec(s.trim());
    const made = next ? plan.steps.filter((x): x is Extract<Step, { do: "draw" }> => x.do === "draw")[Number(next[1]) - board.length - 1] : undefined;
    if (made) {
      if (!made.ref) made.ref = `@${Number(next![1]) - board.length}`;
      return { ref: made.ref };
    }
    const m = /^([a-z][a-z0-9_]{0,15})(?:\.(.+))?$/i.exec(s.trim());
    if (!m || !refs.has(m[1]!)) return null;
    return m[2] ? { ref: m[1]!, part: m[2] } : { ref: m[1]! };
  };
  /** The speaker's own ink by its ref (i2): only annotate, point and zoom take it. */
  const inkRef = (s: string): Target | null => {
    const m = /^i(\d+)$/i.exec(s.trim());
    const piece = m ? ink[Number(m[1]) - 1] : undefined;
    return piece ? { id: piece.id } : null;
  };
  let notes = 0;
  const place = (a: { relation: Relation; of: string } | undefined): Placement | undefined | null => {
    if (!a) return undefined;
    const of = target(a.of);
    if (of) return { relation: a.relation, of };
    // Inside or around nothing: the composition is wrong, drop the step. Beside nothing (a ref it never gave, like
    // "below n1" for an unnamed heading): draw it anyway, where the board places a new drawing.
    return a.relation === "inside" || a.relation === "around" ? null : undefined;
  };
  const draw = (item: Item | null, r: string | undefined, a: { relation: Relation; of: string } | undefined): Step | null => {
    const where = place(a);
    if (!item || where === null) return null;
    // A new name must not look like a board ref (s3) or reuse one: it would shadow a real drawing.
    const name = r && !/^s\d+$/i.test(r) && !refs.has(r) ? r : undefined;
    if (name) refs.add(name);
    return { do: "draw", item, ...(name ? { ref: name } : {}), ...(where ? { at: where } : {}) };
  };

  for (const call of calls) {
    if (plan.steps.length >= PLAN.maxSteps) break;
    const a = call.args;
    let step: Step | null = null;
    switch (call.name) {
      case "analyze": {
        const p = Analyze.safeParse(a);
        if (p.success) {
          Object.assign(plan, { heard: p.data.heard, plan: p.data.plan, sure: Math.min(1, Math.max(0, p.data.sure)), ...(p.data.to ? { to: p.data.to } : {}) });
          marks = p.data;
        }
        continue;
      }
      case "nothing": continue;
      case "draw_shape": {
        const p = DrawShape.safeParse(a);
        if (p.success) step = draw({ kind: "shape", shape: p.data.shape, title: p.data.label ?? p.data.shape, ...(p.data.label ? { label: p.data.label } : {}), ...(p.data.color ? { color: p.data.color } : {}) }, p.data.ref, p.data.at);
        break;
      }
      case "draw_picture": {
        const p = DrawPicture.safeParse(a);
        // A LIBRARY id under the picture tool is still the right drawing (seen live both ways round).
        if (p.success) step = draw(pictureItem(p.data.picture, p.data.label, p.data.title) ?? componentItem({ component: p.data.picture, title: p.data.title }), p.data.ref, p.data.at);
        break;
      }
      case "draw_diagram": {
        const p = DrawDiagram.safeParse(a);
        const nodes = p.success ? keepSaid(p.data.nodes, half || announcing) : [];
        if (p.success && nodes.length) step = draw(diagramItem(p.data.title, nodes, p.data.edges ?? [], p.data.color), p.data.ref, p.data.at);
        break;
      }
      case "write": {
        const p = Write.safeParse(a);
        // Code only when the speech is about code: a topic told in words never becomes a made-up program.
        if (p.success && p.data.style === "code" && said && !codeSaid(said.text)) break;
        // A correction goes right of the drawing it is about, whatever placement was asked for.
        const at = p.success && p.data.style === "correction" && p.data.at ? { ...p.data.at, relation: "right_of" as const } : p.success ? p.data.at : undefined;
        if (p.success) step = draw(writeItem(p.data), p.data.ref, at);
        break;
      }
      case "draw_component": {
        const p = DrawComponent.safeParse(a);
        // A DOODLE or ICON id under the library tool ("plant-cell", seen live): draw that picture.
        if (p.success) step = draw(componentItem(p.data) ?? pictureItem(p.data.component, undefined, p.data.title), p.data.ref, p.data.at);
        break;
      }
      case "draw_sketch": {
        const p = DrawSketch.safeParse(a);
        const sk = p.success ? buildSketch(p.data.title, p.data.parts) : null;
        if (p.success && sk) step = draw({ kind: "sketch", title: p.data.title, sketch: sk }, p.data.ref, p.data.at);
        break;
      }
      case "add_to": {
        const p = AddTo.safeParse(a);
        const t = p.success ? target(p.data.target) : null;
        if (!p.success || !t) break;
        const nodes = keepSaid(p.data.nodes ?? [], true).map(cleanNode);
        // The diagram's nodes as the model saw them (on the board, or drawn earlier in this plan), and the new ones.
        const drawn = "ref" in t ? plan.steps.find((x) => x.do === "draw" && x.ref === t.ref) : undefined;
        const have = "id" in t ? board.find((b) => b.id === t.id)?.parts ?? [] : drawn?.do === "draw" && drawn.item.kind === "diagram" ? drawn.item.nodes : [];
        const known = new Map([...have, ...nodes].flatMap((n) => [[n.id.toLowerCase(), n.id], [n.label.toLowerCase(), n.id]] as [string, string][]));
        // An arrow end as the model wrote it, made into a node id. Measured: "s1.server" (the board ref), the label,
        // and garbled ids ("s/s", "s\",label:", "s" plus stray letters). Exact id or label first, else the id it starts
        // with. Still unknown: kept as written, and the board drops that arrow.
        const end = (raw: string) => {
          const id = raw.replace(/^s\d+\./i, "").trim(), low = id.toLowerCase();
          const lead = /^[a-z0-9_]+/i.exec(id)?.[0]?.toLowerCase();
          return known.get(low) ?? (lead ? known.get(lead) : undefined) ?? id;
        };
        const dropped = new Set((p.data.nodes ?? []).map((n) => n.id).filter((id) => !nodes.some((n) => n.id === id)));
        const edges = (p.data.edges ?? []).map((e) => cleanEdge({ ...e, from: end(e.from), to: end(e.to) })).filter((e) => !dropped.has(e.from) && !dropped.has(e.to) && e.from !== e.to);
        // Only a diagram can grow. Seen live: after a doodle, the model "added" the system to it, and every line failed.
        // Then it is a new diagram: the new nodes, plus each arrow end they named that is not one of them yet.
        const grows = "id" in t ? board.find((b) => b.id === t.id)?.kind === "diagram" : drawn?.do === "draw" && drawn.item.kind === "diagram";
        if (!grows) {
          const ends = [...new Set(edges.flatMap((e) => [e.from, e.to]))].filter((id) => !nodes.some((n) => n.id === id));
          const all: DiagramNode[] = [...nodes, ...keepSaid(ends.map((id) => ({ id, label: id.replace(/[_-]+/g, " ") })), true)];
          const ids = new Set(all.map((n) => n.id));
          const item: Item = { kind: "diagram", title: all.map((n) => n.label).join(", ").slice(0, LIMITS.title), nodes: all, edges: edges.filter((e) => ids.has(e.from) && ids.has(e.to)) };
          if (all.length) step = draw(item, undefined, undefined);
          break;
        }
        if (nodes.length || edges.length) step = { do: "add_to", target: t, nodes, edges };
        break;
      }
      case "connect": {
        const p = Connect.safeParse(a);
        const from = p.success ? target(p.data.from) : null, to = p.success ? target(p.data.to) : null;
        if (p.success && from && to && JSON.stringify(from) !== JSON.stringify(to)) step = { do: "connect", from, to, ...(p.data.label ? { label: p.data.label } : {}) };
        break;
      }
      case "change": {
        const p = Change.safeParse(a);
        const t = p.success ? target(p.data.target, true) : null;
        const where = p.success ? place(p.data.move) : null;
        if (p.success && t && where !== null && (where || p.data.size || p.data.color || p.data.label)) {
          step = { do: "change", target: t, ...(where ? { at: where } : {}), ...(p.data.size ? { size: p.data.size } : {}), ...(p.data.color ? { color: p.data.color } : {}), ...(p.data.label ? { label: p.data.label } : {}) };
        }
        break;
      }
      case "animate": {
        const p = Animate.safeParse(a);
        // Their own ink can be pointed at, never moved by the board.
        const t = p.success ? target(p.data.target) ?? (p.data.motion === "point" ? inkRef(p.data.target) : null) : null;
        // A run is only of code, and only when they asked to see it run (it costs a model call of its own).
        if (p.success && t && p.data.motion === "run" && !(isCode(t) && (!said || runSaid(said.text)))) break;
        if (p.success && t) step = { do: "animate", target: t, motion: p.data.motion };
        break;
      }
      case "camera": {
        const p = Camera.safeParse(a);
        if (!p.success) break;
        if (p.data.op === "zoom_to") {
          const t = p.data.target ? target(p.data.target) ?? inkRef(p.data.target) : null;
          if (t) step = { do: "camera", op: "zoom_to", target: t };
        } else step = { do: "camera", op: p.data.op };
        break;
      }
      case "annotate": {
        const p = Annotate.safeParse(a);
        const t = p.success ? target(p.data.target) ?? inkRef(p.data.target) : null;
        // A label is a name they said (or asked the board for), never one made up; a few per answer.
        if (!p.success || !t || notes >= NOTES.perAnswer || !keepSaid([{ label: p.data.label }], true).length) break;
        notes++;
        step = { do: "annotate", target: t, label: p.data.label, ...(p.data.spot ? { spot: p.data.spot } : {}) };
        break;
      }
      case "erase": {
        const p = Erase.safeParse(a);
        if (!p.success) break;
        if (p.data.what === "it") {
          const t = target(p.data.target, true);
          if (t) step = { do: "erase", what: "it", target: t };
        } else step = { do: "erase", what: p.data.what };
        break;
      }
    }
    if (step) plan.steps.push(step);
  }
  if (marks) markPlan(plan, marks, board, roadmap);
  return plan;
}

/**
 * analyze's co-presenter fields, each kept only when it checks out: retake_of and recalls must be a drawing on the
 * board (a part means its whole drawing), and a take needs a drawing step; covers keeps known roadmap ids, once each.
 */
function markPlan(plan: Plan, a: z.infer<typeof Analyze>, board: BoardItem[], roadmap: readonly string[]) {
  const whole = (s: string | undefined) => {
    const t = s ? resolveRef(s, board) : null;
    return t ? { id: t.id } : undefined;
  };
  const draws = plan.steps.some((s) => s.do === "draw");
  // A redraw replaces; it is never also a second take. Without a new drawing it is nothing (nothing is erased).
  const redraw = whole(a.redraw_of);
  if (redraw) {
    // The model may also erase the old one itself: the board replaces it, so that erase goes. With no new drawing the
    // erase goes too: a redraw that never came must not leave the board without the picture (seen live 2026-11-28).
    plan.steps = plan.steps.filter((s) => !(s.do === "erase" && s.target && "id" in s.target && s.target.id === redraw.id));
    if (draws) plan.redrawOf = redraw;
  }
  const take = whole(a.retake_of);
  if (take && draws && !plan.redrawOf) plan.retakeOf = take;
  const recalls = whole(a.recalls);
  if (recalls) plan.recalls = recalls;
  const known = new Set(roadmap);
  const covers = [...new Set((a.covers ?? []).flatMap((c) => (typeof c === "string" && known.has(c.trim()) ? [c.trim()] : [])))];
  if (covers.length) plan.covers = covers;
  // Word fixes: each a real change (not the same word), once, at most FIXES.perAnswer.
  const fixes = (a.fixes ?? []).flatMap((f) => { const p = Fix.safeParse(f); return p.success && p.data.wrong.toLowerCase() !== p.data.right.toLowerCase() ? [p.data] : []; });
  const once = fixes.filter((f, i) => fixes.findIndex((g) => g.wrong.toLowerCase() === f.wrong.toLowerCase()) === i).slice(0, FIXES.perAnswer);
  if (once.length) plan.fixes = once;
}

/** `text` with every whole-word `wrong` (any case) replaced by `right`; null when it has none. */
export function respell(text: string, f: WordFix): string | null {
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${f.wrong.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}\\p{N}])`, "giu");
  return re.test(text) ? text.replace(re, (_, pre: string) => pre + f.right) : null;
}

/**
 * The relabels a word fix needs on the board that the plan doesn't already make: headings, notes, shape labels and
 * diagram names, and diagram nodes, wherever the wrong word is written. Other drawings' words can't be changed.
 */
export function fixSteps(fixes: readonly WordFix[], board: readonly BoardItem[], steps: readonly Step[]): Step[] {
  const done = new Set(steps.flatMap((x) => (x.do === "change" && x.label !== undefined && "id" in x.target ? [`${x.target.id}.${x.target.part ?? ""}`] : [])));
  const fixed = (text: string) => fixes.reduce<string | null>((t, f) => respell(t ?? text, f) ?? t, null);
  const out: Step[] = [];
  for (const b of board) {
    if (["note", "shape", "diagram"].includes(b.kind) && !done.has(`${b.id}.`)) {
      const label = fixed(b.title);
      if (label) out.push({ do: "change", target: { id: b.id }, label });
    }
    if (b.kind !== "diagram") continue;
    for (const p of b.parts ?? []) {
      const label = done.has(`${b.id}.${p.id}`) ? null : fixed(p.label);
      if (label) out.push({ do: "change", target: { id: b.id, part: p.id }, label });
    }
  }
  return out;
}

/** Steps that can lose work: only on a confident, direct order. */
export const isDestructive = (s: Step) => s.do === "erase" && s.what !== "last";

const UNDO_SAID = /\b(?:undo|scratch that|take (?:that|it) back|go back|not that|wrong one|oops|the last (?:one|thing|drawing)|just now|you (?:just )?(?:drew|drawn|made|put|wrote|did)|(?:remove|erase|delete|clear|get rid of|take away|undo) (?:that|it|this))\b/i;
const ALL_SAID = /\b(?:clear|wipe|clean|erase|remove|delete|rub out)\b[^.?!]*\b(?:board|everything|all of it|it all|whole thing|screen)\b|\b(?:start over|fresh start)\b/i;
const ERASE_VERB = /\b(?:remove|erase|delete|get rid of|take away|take out|take off|cross out|rub out|wipe|clear)\s+([^.?!,;]*)/gi;
const IT_WORD = /\b(?:it|that|this|these|those|them|drawing|picture|diagram|formula|heading|title|note|label|arrow|shape|sketch|doodle|icon|box|node|part)\b/i;

/**
 * An erase the words actually point at: undo words or "what you just drew" for "last", the board or everything for
 * "all", and for "it" an erase word whose object names the thing or a word for it ("remove that", "delete the
 * diagram", "erase the server"). A model can still read teaching speech as an order (seen 2026-12-01 on
 * gemini-3.5-flash-lite: "now we erase the error term from both sides of the equation" erased the newest formula 3
 * runs in 6, with the prompt naming that very line as not an order); erasing what nobody pointed at is never kept.
 */
export function eraseOrdered(s: Extract<Step, { do: "erase" }>, said: string, name: string): boolean {
  if (s.what === "last") return UNDO_SAID.test(said);
  if (s.what === "all") return ALL_SAID.test(said);
  // The object ends where its place starts ("remove the server from the diagram": the server).
  const objects = [...said.matchAll(ERASE_VERB)].map((m) => m[1]!.split(/\b(?:from|of|in|on|off|at|to|out of|because|so|and then)\b/i)[0]!);
  return objects.some((o) => IT_WORD.test(o) || (!!name && grounded(name, o)));
}

/** The board's name said in these words ("Chalkify, zoom in"): they are speaking to the board. */
export function namesBoard(text: string, name: string): boolean {
  return new RegExp(`\\b${name.replace(/[^a-z0-9]/gi, "")}\\b`, "i").test(text);
}

/**
 * Keeps only what fits who it was said to. Talk to the people in the room draws nothing. While teaching, the board's
 * own controls (the camera, erasing) need an order: teaching speech that uses those words ("zoom in on a cell and
 * you see the nucleus", "we erase the error term") never moves the view or wipes a drawing. Saying the board's name
 * makes it an order, whatever the model judged.
 */
export function byAddressee(plan: Plan, named: boolean): Plan {
  const to = named ? "board" : plan.to;
  if (to === "people") return { ...plan, steps: [] };
  if (to === "teaching") return { ...plan, steps: plan.steps.filter((s) => s.do !== "camera" && !isDestructive(s)) };
  return plan;
}

/** What a drawing is, for second takes: a take must be a different form from its original. */
export type Form = "diagram" | "picture" | "formula" | "note";
export const TAKES = { max: 2 } as const;

/** The form of a new drawing, or of one on the board (by its kind and parts). Null: never a take, nor taken again. */
export function formOf(x: Item | BoardItem): Form | null {
  const nodes = "nodes" in x ? x.nodes.length : ((x as BoardItem).parts?.length ?? 0);
  switch (x.kind) {
    case "diagram": return nodes >= 2 ? "diagram" : "picture";
    case "component": return "diagram";
    case "doodle": case "sketch": case "shape": return "picture";
    case "formula": return "formula";
    case "note": return "note";
    default: return null;
  }
}

/** A take that checked out: its original, its number, the step that draws it, and the take it replaces (a third). */
export interface TakeCheck { of: string; n: number; step: number; replaces?: string }

/**
 * Second take, checked against the board as it is now (board-composition rule 7), in order; the first that fails drops
 * the take, not the whole answer. The original must be on the board (a take or copy stands for its original): if not,
 * it is an ordinary drawing. It must be a different form: a copy of the same form is dropped. At most TAKES.max per
 * original: one more replaces the newest.
 */
export function checkTake(plan: Plan, board: BoardItem[]): { plan: Plan; take: TakeCheck | null } {
  if (!plan.retakeOf) return { plan, take: null };
  const plain = { ...plan, retakeOf: undefined };
  const byId = new Map(board.map((b) => [b.id, b]));
  const named = byId.get(plan.retakeOf.id);
  const up = named && (named.takeOf ?? named.copyOf);
  const original = up && byId.has(up) ? byId.get(up)! : named;
  const step = plan.steps.findIndex((s) => s.do === "draw" && formOf(s.item) !== null);
  const was = original ? formOf(original) : null;
  if (!original || !was || step < 0) return { plan: plain, take: null };
  if (formOf((plan.steps[step] as Extract<Step, { do: "draw" }>).item) === was) return { plan: { ...plain, steps: plan.steps.filter((_, i) => i !== step) }, take: null };
  const takes = board.filter((b) => b.takeOf === original.id).sort((a, b) => (a.take ?? 0) - (b.take ?? 0));
  if (takes.length >= TAKES.max) return { plan, take: { of: original.id, n: takes.at(-1)!.take ?? TAKES.max, step, replaces: takes.at(-1)!.id } };
  const used = new Set(takes.map((t) => t.take));
  const n = Array.from({ length: TAKES.max }, (_, i) => i + 1).find((k) => !used.has(k))!;
  return { plan, take: { of: original.id, n, step } };
}

/**
 * add_to never takes a diagram past PLAN.maxNodes (board-composition rule 2): the new nodes that don't fit become a
 * new diagram, joined to the grown one by one link. Arrows among the new ones go with them; arrows between the two
 * collapse into that one link. A node already in the diagram (same label) is not new.
 */
export function capGrowth(steps: Step[], board: BoardItem[]): Step[] {
  const out: Step[] = [];
  let k = 0;
  const lower = (x: string) => x.trim().toLowerCase();
  for (const s of steps) {
    if (s.do !== "add_to") { out.push(s); continue; }
    const t = s.target;
    const drawn = "ref" in t ? out.find((x): x is Extract<Step, { do: "draw" }> => x.do === "draw" && x.ref === t.ref) : undefined;
    const have = "id" in t ? board.find((b) => b.id === t.id)?.parts?.map((p) => p.label) : drawn?.item.kind === "diagram" ? drawn.item.nodes.map((n) => n.label) : undefined;
    if (!have) { out.push(s); continue; }
    const known = new Set(have.map(lower));
    const fresh = s.nodes.filter((n) => !known.has(lower(n.label)));
    const room = PLAN.maxNodes - have.length;
    if (fresh.length <= room) { out.push(s); continue; }
    const over = new Set(fresh.slice(Math.max(0, room)).map((n) => n.id));
    const kept = s.nodes.filter((n) => !over.has(n.id)), keptEdges = s.edges.filter((e) => !over.has(e.from) && !over.has(e.to));
    if (kept.some((n) => !known.has(lower(n.label))) || keptEdges.length) out.push({ ...s, nodes: kept, edges: keptEdges });
    const extra = s.nodes.filter((n) => over.has(n.id));
    const ref = `@grow${++k}`;
    out.push({ do: "draw", ref, item: { kind: "diagram", title: extra.map((n) => n.label).join(", ").slice(0, LIMITS.title), nodes: extra, edges: s.edges.filter((e) => over.has(e.from) && over.has(e.to)) } });
    out.push({ do: "connect", from: t, to: { ref } });
  }
  return out;
}
