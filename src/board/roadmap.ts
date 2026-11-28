// The roadmap: what a talk plans to cover, and what it has covered (roadmap skill, spec section 4). The only place
// roadmap state changes; the panel, the setup preview and Playback only show it. Pure: every function returns a new
// roadmap and never changes the one it is given.
import { grounded } from "./plan";
import type { RoadmapLine, TopicNotes } from "./types";

export type ItemState = "todo" | "now" | "done";
export interface RoadmapItem {
  id: string;
  /** At most ROADMAP.titleWords words. */
  title: string;
  from: "plan" | "added";
  state: ItemState;
  /** When it was first covered (it became now), and when a later item took over (it became done). */
  startedAt?: number;
  doneAt?: number;
}
/** `startedAt`: when the talk started (the mic first came on); item times are shown from it. */
export interface Roadmap { title: string; plannedMin?: number; startedAt?: number; items: RoadmapItem[] }

/**
 * Planned items at most; words per title; added items at most; how sure analyze must be for its covers to count;
 * items taken from the research notes at most.
 */
export const ROADMAP = { planned: 12, titleWords: 5, added: 4, coverSure: 0.6, fromNotes: 8 } as const;

export const EMPTY: Roadmap = { title: "", items: [] };

/** At most ROADMAP.titleWords words, cut at a word, never in the middle of one; bullets and numbering dropped. */
export function cutTitle(s: string): string {
  return s.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim().split(/\s+/).filter(Boolean).slice(0, ROADMAP.titleWords).join(" ");
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Planned items from titles in order: cut, empty and repeated ones dropped, at most ROADMAP.planned. */
function planned(titles: string[], max: number = ROADMAP.planned): RoadmapItem[] {
  const out: RoadmapItem[] = [];
  for (const t of titles.map(cutTitle)) {
    if (!t || out.some((x) => same(x.title, t)) || out.length >= max) continue;
    out.push({ id: `r${out.length + 1}`, title: t, from: "plan", state: "todo" });
  }
  return out;
}

/** A lesson from the teacher's own outline (one item per line). */
export const fromOutline = (title: string, outline: string, plannedMin?: number): Roadmap => ({ title: cutTitle(title), ...(plannedMin ? { plannedMin } : {}), items: planned(outline.split(/\r?\n/)) });

/** A lesson with no outline: the research notes' usual order, then its key things, at most ROADMAP.fromNotes. */
export const fromNotes = (title: string, n: TopicNotes, plannedMin?: number): Roadmap => ({ title: cutTitle(title), ...(plannedMin ? { plannedMin } : {}), items: planned([...n.order, ...n.things.map((t) => t.label)], ROADMAP.fromNotes) });

/** A demo: its pack's talk topics (not the opening or the closing), in order. */
export const fromTopics = (title: string, topics: string[], plannedMin?: number): Roadmap => ({ title: cutTitle(title), ...(plannedMin ? { plannedMin } : {}), items: planned(topics) });

/** What the model reads, per call. */
export const linesOf = (r: Roadmap): RoadmapLine[] => r.items.map(({ id, title, state }) => ({ id, title, state }));

/** Planned items first, then the added ones (they show under "Added"). */
export const plannedItems = (r: Roadmap) => r.items.filter((i) => i.from === "plan");
export const addedItems = (r: Roadmap) => r.items.filter((i) => i.from === "added");

/** What one answer says about the roadmap. */
export interface Said {
  /** analyze covers, and how sure the answer was. */
  covers?: string[];
  sure: number;
  /** FRESH, and whether the answer drew something the speaker asked for (not a topic picture or a callback copy). */
  fresh: string;
  drew: boolean;
}

/**
 * The items this answer covers (roadmap rule 4): named by analyze covers on an answer at least ROADMAP.coverSure
 * sure (said in their own words counts), or whose title was said in FRESH while a drawing was made. Never invented.
 */
export function coveredBy(r: Roadmap, s: Said): string[] {
  const named = s.sure >= ROADMAP.coverSure ? (s.covers ?? []) : [];
  const said = s.drew ? r.items.filter((i) => grounded(i.title, s.fresh)).map((i) => i.id) : [];
  return r.items.filter((i) => named.includes(i.id) || said.includes(i.id)).map((i) => i.id);
}

/**
 * Marks items covered at `at`: the last of them (in the order given) becomes now, any other covered or now item done.
 * Never backwards: a done item stays done. Returns the same roadmap when nothing changes.
 */
export function cover(r: Roadmap, ids: string[], at: number): Roadmap {
  const fresh = ids.filter((id) => r.items.some((i) => i.id === id && i.state === "todo"));
  if (!fresh.length) return r;
  const now = fresh.at(-1)!;
  return {
    ...r,
    items: r.items.map((i) => {
      if (i.id === now) return { ...i, state: "now", startedAt: at };
      if (fresh.includes(i.id)) return { ...i, state: "done", startedAt: at, doneAt: at };
      if (i.state === "now") return { ...i, state: "done", doneAt: at };
      return i;
    }),
  };
}

/** Covers the item with this title (a demo topic's cue was said). */
export const coverTitle = (r: Roadmap, title: string, at: number) => cover(r, r.items.filter((i) => same(i.title, cutTitle(title))).map((i) => i.id), at);

/**
 * A heading or a new diagram that matches no item adds one (roadmap rule 7): at most ROADMAP.added, a fifth replacing
 * the oldest added (it keeps that id), never a duplicate. It is added as now: it is being talked about.
 */
export function addItem(r: Roadmap, title: string, at: number): Roadmap {
  const t = cutTitle(title);
  if (!t || r.items.some((i) => grounded(t, i.title) || grounded(i.title, t))) return r;
  const added = addedItems(r);
  const full = added.length >= ROADMAP.added;
  const id = full ? added[0]!.id : `r${Math.max(0, ...r.items.map((i) => Number(i.id.slice(1)))) + 1}`;
  const items = (full ? r.items.filter((i) => i.id !== id) : r.items).map((i) => (i.state === "now" ? { ...i, state: "done" as const, doneAt: at } : i));
  return { ...r, items: [...items, { id, title: t, from: "added", state: "now", startedAt: at }] };
}

/** Covered so far (now or done), for "3 covered" and Playback. */
export const coveredCount = (r: Roadmap) => r.items.filter((i) => i.state !== "todo").length;

/** The talk started at `at` (kept from the first time only). */
export const started = (r: Roadmap, at: number): Roadmap => (r.startedAt === undefined ? { ...r, startedAt: at } : r);

/** Rows the panel shows before done items fold into one line ("3 covered"), so it never scrolls at 768 px tall. */
export const PANEL = { foldOver: 8 } as const;

/**
 * What the panel shows: planned rows, then added rows (under "Added"). Over PANEL.foldOver rows, the done ones fold
 * into a count at the top; now and todo rows always show.
 */
export function panelView(r: Roadmap): { folded: number; planned: RoadmapItem[]; added: RoadmapItem[] } {
  const fold = r.items.length > PANEL.foldOver;
  const shown = (xs: RoadmapItem[]) => (fold ? xs.filter((i) => i.state !== "done") : xs);
  return { folded: fold ? r.items.filter((i) => i.state === "done").length : 0, planned: shown(plannedItems(r)), added: shown(addedItems(r)) };
}

/** Minutes and seconds from the talk's start ("4:05"); empty when either time is unknown. */
export function clockOf(at: number | undefined, start: number | undefined): string {
  if (at === undefined || start === undefined) return "";
  const s = Math.max(0, Math.round((at - start) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
