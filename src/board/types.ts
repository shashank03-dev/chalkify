// Shared types for the voice board: what the model decides and what the board holds.
import type { Tone } from "@/library/design";
import type { ShapeKind } from "@/library/shapes";
import type { OpeningLook } from "@/demo/opening";
import type { TeamDrawing } from "@/demo/team";
import type { Plan, WordFix } from "./plan";
import type { Doodle } from "@/library/doodles/engine";

export type Item =
  | { kind: "component"; component: string; version: string; params: Record<string, unknown>; title: string }
  // `color`: a meaning colour for the whole drawing (TONES in design.ts); diagram nodes can have their own.
  // Diagram `icon`: a picture from src/library/icons.ts drawn above the node label (no icon: the words alone).
  | { kind: "formula"; tex: string; variables: { symbol: string; meaning: string }[]; title: string; color?: Tone }
  | { kind: "diagram"; title: string; nodes: { id: string; label: string; icon?: string; color?: Tone; group?: string }[]; edges: { from: string; to: string; label?: string }[]; color?: Tone }
  | { kind: "note"; style: "heading" | "text"; text: string; color?: Tone }
  /** A labelled illustration from the doodle library (src/library/doodles). */
  | { kind: "doodle"; doodle: string; title: string }
  /** The AI's own line drawing of a thing no doodle, library drawing or icon shows (src/library/sketch.ts). */
  | { kind: "sketch"; title: string; sketch: Doodle }
  /** A plain shape asked for by name ("draw a circle"), optionally labelled (src/library/shapes.ts). */
  | { kind: "shape"; shape: ShapeKind; title: string; label?: string; color?: Tone }
  /** A demo's opening (src/demo/opening.ts): drawn by the board from the presenter's words, never by the model. */
  | { kind: "opening"; look: OpeningLook }
  /** A demo's team (src/demo/team.ts): drawn by the board as teammates are named, never by the model. */
  | { kind: "team"; team: TeamDrawing }
  /** A demo's closing (src/demo/closing.ts): the call to action that turns back into the name, and the recap row. */
  | { kind: "closing"; look: OpeningLook }
  | { kind: "recap"; titles: string[] }
  /** A plain fact the teacher got wrong, corrected in one red line (lessons only). */
  | { kind: "correction"; wrong: string; right: string }
  /** A program, its lines exactly as written (indentation kept), with short notes beside key lines (src/board/trace.ts). */
  | { kind: "code"; title: string; language: string; lines: string[]; notes: { line: number; text: string }[] };

/** Every drawing kind, for checks that must accept all of them (the decide route's board list). */
export const ITEM_KINDS = ["component", "formula", "diagram", "note", "doodle", "shape", "opening", "team", "closing", "recap", "sketch", "correction", "code"] as const satisfies readonly Item["kind"][];
// Compile error here when a kind is added to Item but not to ITEM_KINDS.
const _allKinds: Record<Item["kind"], true> = Object.fromEntries(ITEM_KINDS.map((k) => [k, true])) as Record<(typeof ITEM_KINDS)[number], true>;
void _allKinds;

export type Action = "none" | "draw" | "undo" | "replace_last" | "command";

/** A drawing on the board, or one named part of it (a diagram node, a component part, a formula symbol). */
export interface Target {
  id: string;
  part?: string;
}

/** An order to the board itself, from the browser grammar (commands.ts) or the model. */
export type Op =
  | { op: "clear" | "zoom_in" | "zoom_out" | "zoom_fit" | "back" }
  | { op: "remove" | "zoom_to" | "highlight" | "enlarge" | "shrink"; target: Target };

export type OpName = Op["op"];

export interface Decision {
  action: Action;
  confidence: number;
  /** In the order the teacher said them; empty for none and undo. At most DECISION_MAX_ITEMS. */
  items: Item[];
  /** Orders to the board, run before the items are drawn. At most DECISION_MAX_OPS. */
  ops?: Op[];
  /** For replace_last: the drawing the items replace (default: the last AI drawing). */
  replaces?: Target;
}

export const DECISION_MAX_ITEMS = 3;
export const DECISION_MAX_OPS = 3;
/** Parts sent per drawing, so the decide request stays well under its size cap. */
export const PARTS_MAX = 12;
/** Arrows sent per diagram (a demo adds a prepared arrow only when the diagram doesn't have it). */
export const LINKS_MAX = 40;
/** What the decide route accepts for each board line (handlers.ts); the session cuts the board to fit. */
export const SENT = { id: 80, title: 200, partId: 40, partLabel: 60, older: 60, olderTitle: 80, roadmap: 16, notes: 6, note: 40, ink: 12 } as const;

/** Where a piece of the speaker's own ink is on the board, in words the model can match ("the drawing on the left"). */
export const INK_WHERE = ["top left", "top", "top right", "left", "middle", "right", "bottom left", "bottom", "bottom right"] as const;

/**
 * A piece of the speaker's own ink (strokes that touch: a sketch, a word), as the model sees it: i1, i2, ... oldest
 * first. Only annotate, point and zoom may use it: it is theirs, the board never changes or erases it.
 */
export interface InkItem {
  /** One stroke of the piece (the piece is found again from it). */
  id: string;
  where: (typeof INK_WHERE)[number];
  /** The words of the annotations on it. */
  notes?: string[];
}

/** A named part of a drawing, with its box relative to the shape's top-left when known. */
export interface Part {
  id: string;
  label: string;
}

/** An AI drawing on the board, as the model sees it. */
export interface BoardItem {
  id: string;
  kind: Item["kind"];
  title: string;
  /** A note written as the lesson's topic heading (it names the topic; it does not cover what is taught under it). */
  heading?: boolean;
  /** Content key (see itemKey): the same key twice is a duplicate. */
  key?: string;
  /** Named parts the teacher can point at ("the root node"). */
  parts?: Part[];
  /** A diagram's arrows, by part id. */
  links?: { from: string; to: string }[];
  /** On screen right now. */
  inView?: boolean;
  /** A second take: the drawing it re-explains, and which take it is (1 or 2). */
  takeOf?: string;
  take?: number;
  /** A small copy brought for a callback: the drawing it copies. */
  copyOf?: string;
  /** The words of the annotations on it (annotate), so the model sees what is labelled already. */
  notes?: string[];
  /** Board only (never sent): its page box, and for an arrow drawn by connect, the two drawings it joins. */
  box?: { x: number; y: number; w: number; h: number };
  ends?: [string, string];
  /** Board only (never sent): a code drawing that has been run, so "next step" or "pause" has something to control. */
  runs?: boolean;
}

export interface DecideContext {
  /** Last ~30 s of final transcript, including `fresh`. */
  recent: string;
  /** What the teacher said since the last decision: only this may trigger a drawing. */
  fresh: string;
  /** Most recent AI drawings, oldest first. */
  board: BoardItem[];
  /** FRESH is the start of a sentence they are still saying (decided early so a fast talker gets drawings). */
  unfinished?: boolean;
  /** What was said earlier in the session, before `recent` (its start and its latest part when long). */
  earlier?: string;
  /** The Demo Pack this board runs (demo-packs/<pack>.json); the server adds its brief to the prompt. */
  pack?: string;
  /** A pack made in setup, sent whole (the server checks it like a file pack before using it). */
  inlinePack?: unknown;
  /** TOPIC NOTES looked up on the web when the lesson's topic was announced (notesText), if any. */
  notes?: string;
  /**
   * Drawings older than `board`, oldest first, by title and kind only (at most SENT.older). They are numbered first:
   * OLDER is s1..sK and BOARD carries on from sK+1, so one ref means one drawing everywhere.
   */
  older?: BoardItem[];
  /** The talk's roadmap (src/board/roadmap.ts), sent per call so the system prompt stays the same. */
  roadmap?: RoadmapLine[];
  /** Words the speech service heard wrong this talk, as the speaker meant them (analyze fixes), newest last. */
  spellings?: WordFix[];
  /** The speaker's own ink on screen, oldest first (at most SENT.ink): annotate, point and zoom may use it. */
  ink?: InkItem[];
  /** A warm-up when the mic starts: answered like any call (so the model is ready), never logged, never drawn. */
  warm?: true;
}

/** One roadmap item as the model reads it. */
export interface RoadmapLine { id: string; title: string; state: "todo" | "now" | "done" }

export type DecideResult = { ok: true; plan: Plan; ms: number } | { ok: false; error: "busy" | "failed" | "limited" | "quota" };

export const NONE: Decision = { action: "none", confidence: 0, items: [] };

export function itemTitle(item: Item): string {
  return item.kind === "note" ? item.text : item.kind === "opening" || item.kind === "closing" ? item.look.text : item.kind === "team" ? "Team" : item.kind === "recap" ? "Recap" : item.kind === "correction" ? `${item.wrong} → ${item.right}` : item.title;
}

/** Loose text compare: case, punctuation and apostrophes ("Newton's" = "Newtons") do not matter. */
export const normText = (s: string) => s.toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * What a drawing shows, independent of the name the model gave it. Two items with the same key are the
 * same drawing: same formula (TeX, spacing ignored), same component with the same settings, same note text,
 * same diagram nodes. A heading and a formula about the same topic have different keys.
 */
export function itemKey(item: Item): string {
  switch (item.kind) {
    case "formula": return `formula:${item.tex.replace(/\s+/g, "")}`;
    case "component": return `component:${item.component}:${JSON.stringify(item.params)}`;
    case "note": return `note:${normText(item.text)}`;
    case "diagram": return `diagram:${item.nodes.map((n) => normText(n.label)).join("|")}`;
    case "doodle": return `doodle:${item.doodle}`;
    case "sketch": return `sketch:${normText(item.title)}`;
    case "shape": return `shape:${item.shape}:${normText(item.label ?? "")}`;
    case "opening": return `opening:${item.look.stage}`;
    case "team": return `team:${item.team.members.map((m) => normText(m.name)).join("|")}`;
    case "closing": return `closing:${item.look.stage}`;
    case "recap": return `recap:${item.titles.map(normText).join("|")}`;
    case "correction": return `correction:${normText(item.wrong)}|${normText(item.right)}`;
    // The program itself, spacing inside a line ignored: the same code under another title is a repeat.
    case "code": return `code:${item.lines.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n")}`;
  }
}

/** Repeat key of an arrow drawn by connect: the same two drawings (or parts), the same words. */
export const connectKey = (from: Target, to: Target, label?: string) => `connect:${from.id}${from.part ? `.${from.part}` : ""}:${to.id}${to.part ? `.${to.part}` : ""}:${label ?? ""}`;

/**
 * What the web says about a lesson's topic, reduced to labels, icon ids and links (src/server/research.ts): the key
 * things a teacher would draw, how they connect, the usual order, and where it came from.
 */
export interface TopicNotes {
  topic: string;
  things: { label: string; icon?: string }[];
  links: { from: string; to: string; verb?: string }[];
  order: string[];
  sources: string[];
}

/** The notes as the board's model reads them (sources stay out: they are for people). */
export const notesText = (n: TopicNotes) =>
  [
    `${n.topic}: ${n.things.map((t) => (t.icon ? `${t.label} [${t.icon}]` : t.label)).join(", ")}`,
    ...(n.links.length ? [`links: ${n.links.map((l) => `${l.from} -> ${l.to}${l.verb ? ` (${l.verb})` : ""}`).join("; ")}`] : []),
    ...(n.order.length ? [`usual order: ${n.order.join(", ")}`] : []),
  ].join("\n");
