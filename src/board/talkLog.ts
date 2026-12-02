// What was taught, kept per talk: each line the board acted on, with what it drew for it. Written as the talk goes
// (prepared or not), saved with the talk in the account (it is one of the talk's keys), and summed up on the home
// page with the topics the roadmap saw covered. Pure: the board page passes its storage.
import type { Activity } from "./session";

export const LOG_KEY = (talk: string) => `chalkify:log:${talk}`;
/** Lines kept at most (oldest dropped), and characters per line said: the talk must fit in one save (TALK_BYTES). */
export const LOG = { entries: 300, said: 240, what: 60 } as const;

/** One line of the talk: when (ms since epoch), what was said, what the board drew or changed for it. */
export interface LogEntry { at: number; said: string; drew: string[] }

/** What counts as teaching on the board: drawing, adding to, linking or animating something (not camera moves or undos). */
const TAUGHT = new Set(["drew", "added", "connected", "animated", "relabelled", "labelled"]);

interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }

export function readLog(raw: string | null | undefined): LogEntry[] {
  try {
    const v = JSON.parse(raw ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((e): e is LogEntry => !!e && typeof e.at === "number" && typeof e.said === "string" && Array.isArray(e.drew)) : [];
  } catch {
    return [];
  }
}

/** Adds what the board just did to the talk's log, when it drew or built on something. True when a line was added. */
export function logActivity(store: Store, talk: string, a: Activity, now: number): boolean {
  const drew = a.did.flatMap((d) => ("what" in d && TAUGHT.has(d.k) ? [d.what.slice(0, LOG.what)] : []));
  if (!drew.length) return false;
  try {
    const list = readLog(store.getItem(LOG_KEY(talk)));
    list.push({ at: now, said: a.said.trim().slice(0, LOG.said), drew });
    store.setItem(LOG_KEY(talk), JSON.stringify(list.slice(-LOG.entries)));
    return true;
  } catch {
    return false; // storage full or blocked: the talk carries on, this line isn't kept
  }
}

/** A talk at a glance: the topics covered (in order), how many things were drawn, and the first thing drawn. */
export interface TalkSummary { topics: string[]; drawn: number; first: string | null }

export function summarize(roadmapRaw: string | null | undefined, logRaw: string | null | undefined): TalkSummary {
  let topics: string[] = [];
  try {
    const r = JSON.parse(roadmapRaw ?? "null") as { items?: { title?: unknown; state?: unknown }[] } | null;
    topics = (r?.items ?? []).filter((i) => i.state !== "todo" && typeof i.title === "string").map((i) => i.title as string);
  } catch {
    topics = [];
  }
  const log = readLog(logRaw);
  const drawn = log.reduce((n, e) => n + e.drew.length, 0);
  return { topics, drawn, first: log[0]?.drew[0] ?? null };
}
