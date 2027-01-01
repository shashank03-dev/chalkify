// The drop zone's state: what was dropped, what the analysis made of it, the changes since (each
// one can be undone), and what goes to the board when they press Go. Saved per tab, so a refresh keeps it. Pure: the
// page shows it, the board reads what Go wrote.
import { fromTopics } from "@/board/roadmap";
import { roadmapKey, type KeyStore as Readable } from "@/board/roadmapStore";
import { notesText } from "@/board/types";
import { checkInline, PACK_KEY, talkTopics } from "./demo";
import { forAnalysis, typedPieces, type Piece, type Refused } from "./drop";
import { newSession } from "./lesson";
import { lessonNotesText, type Understood } from "./understand";

/** Browser storage as setup uses it (sessionStorage and localStorage both are). */
export interface KeyStore extends Readable { removeItem(k: string): void }

export const BOWL_KEY = "chalkify:setup";
/** A lesson's notes for the board (the teacher's material and who is watching). */
export const NOTES_KEY = (session: string) => `chalkify:notes:${session}`;
/** What was dropped, when Go was pressed before the analysis finished: the board finishes it. */
export const PENDING_KEY = (session: string) => `chalkify:pending:${session}`;

export interface Bowl {
  session: string;
  pieces: Piece[];
  refused: Refused[];
  result: Understood | null;
  /** Earlier results, newest last, for undo. */
  history: Understood[];
  /** Pieces flagged as not fitting that they chose to keep. */
  kept: string[];
  /** Go opened its board. Kept so Back returns to it whole, but it is no longer an unfinished setup. */
  opened?: boolean;
}
export const emptyBowl = (make?: () => string): Bowl => ({ session: newSession(make), pieces: [], refused: [], result: null, history: [], kept: [] });

export function loadBowl(s: KeyStore, make?: () => string): Bowl {
  try {
    const b = JSON.parse(s.getItem(BOWL_KEY) ?? "null") as Bowl | null;
    if (b && typeof b.session === "string" && Array.isArray(b.pieces)) return { ...emptyBowl(make), ...b, session: b.session };
  } catch {
    // a broken draft starts again
  }
  return emptyBowl(make);
}

export function saveBowl(s: KeyStore, b: Bowl) {
  try {
    s.setItem(BOWL_KEY, JSON.stringify(b));
  } catch {
    // storage full or blocked: setup still works, a refresh just starts again
  }
}

/** New pieces in: a new result is needed (the old one stays shown until it comes). A piece already there is not added twice. */
export function addPieces(b: Bowl, pieces: Piece[], refused: Refused[] = []): Bowl {
  const same = (p: Piece) => b.pieces.some((x) => x.kind === p.kind && x.name === p.name && x.text === p.text);
  return { ...b, pieces: [...b.pieces, ...pieces.filter((p) => !same(p))], refused: [...b.refused.filter((r) => !refused.some((x) => x.name === r.name)), ...refused] };
}

/**
 * What they typed, as the bowl's typed piece and its links, or null when the bowl already has exactly these words.
 * Used after a typing pause and again on Go, so words typed just before Go are never left behind.
 */
export function withTyped(b: Bowl, text: string): Bowl | null {
  const next = typedPieces(text), typed = (p: Piece) => p.kind === "typed" || p.kind === "link";
  if (next.map((p) => p.text).join("\n") === b.pieces.filter(typed).map((p) => p.text).join("\n")) return null;
  return { ...b, pieces: [...next, ...b.pieces.filter((p) => !typed(p))] };
}

/**
 * A setup left half-done in this tab, for the home page: how many pieces it holds and a name for it (what the
 * analysis called it, else the start of what they typed, else the first file); null when there is nothing to offer.
 */
export function draftOf(raw: string | null): { n: number; title: string } | null {
  if (!raw) return null;
  try {
    const b = JSON.parse(raw) as Partial<Bowl>;
    if (b.opened || !Array.isArray(b.pieces) || !b.pieces.length) return null;
    const typed = b.pieces.find((p) => p.kind === "typed")?.text.split("\n")[0]?.trim();
    const title = b.result?.title?.trim() || (typed && typed.length > 60 ? `${typed.slice(0, 59).trimEnd()}…` : typed) || b.pieces[0]!.name;
    return { n: b.pieces.length, title };
  } catch {
    return null;
  }
}

/** A piece taken out (by them, or after a warning). */
export const removePiece = (b: Bowl, id: string): Bowl => ({ ...b, pieces: b.pieces.filter((p) => p.id !== id) });

/** The analysis came back: it is the result now, and its warnings count only for pieces still in the bowl and not kept. */
export function setResult(b: Bowl, u: Understood): Bowl {
  return { ...b, result: u, history: [] };
}

/** A change they asked for (a lesson edit, a pack edit): the old result can come back with undo. */
export function change(b: Bowl, u: Understood): Bowl {
  return b.result ? { ...b, history: [...b.history, b.result].slice(-20), result: u } : { ...b, result: u };
}
export const undo = (b: Bowl): Bowl => (b.history.length ? { ...b, result: b.history.at(-1)!, history: b.history.slice(0, -1) } : b);

/** The warnings still to show: pieces that don't fit, still in the bowl, that they haven't chosen to keep. */
export function warnings(b: Bowl): { name: string; why: string; id: string }[] {
  return (b.result?.warnings ?? []).flatMap((w) => {
    const p = b.pieces.find((x) => x.name === w.name);
    return p && !b.kept.includes(w.name) ? [{ ...w, id: p.id }] : [];
  });
}
export const keep = (b: Bowl, name: string): Bowl => ({ ...b, kept: [...new Set([...b.kept, name])] });

/** What the analysis is sent: the pieces, cut to fit one request. */
export const toSend = (b: Bowl) => forAnalysis(b.pieces);

/**
 * Go: what the board needs, written where it reads it, and the board's address. A lesson leaves its roadmap and notes;
 * a demo its checked pack (and its topics as the roadmap); an analysis still running leaves the pieces for the board
 * to finish. Storage failing never stops the board from opening.
 */
export function openBoard(session: KeyStore, local: KeyStore, b: Bowl, running: boolean): string {
  const id = b.session, u = b.result;
  try {
    local.removeItem(PACK_KEY(id));
    session.removeItem(PENDING_KEY(id));
    if (u?.kind === "lesson" && u.lesson) {
      session.setItem(roadmapKey(id), JSON.stringify(u.lesson.roadmap));
      session.setItem(NOTES_KEY(id), JSON.stringify({ topic: u.lesson.title, text: lessonNotesText(u.lesson, notesText) }));
    } else if (u?.kind === "demo" && u.demo && checkInline(u.demo.pack).ok) {
      local.setItem(PACK_KEY(id), JSON.stringify(u.demo.pack));
      session.setItem(roadmapKey(id), JSON.stringify(fromTopics(u.demo.pack.product.name, talkTopics(u.demo.pack), u.demo.pack.talk.minutes)));
    }
    if (running || (!u && b.pieces.length)) session.setItem(PENDING_KEY(id), JSON.stringify(toSend(b)));
  } catch {
    // the board opens without it
  }
  return `/board?s=${encodeURIComponent(id)}`;
}

/** What the board does with an analysis it finished itself: the same writes as Go, and what to apply now. */
export function finishOnBoard(session: KeyStore, local: KeyStore, id: string, u: Understood): { notes?: { topic: string; text: string }; pack?: unknown; roadmap?: unknown } {
  openBoard(session, local, { ...emptyBowl(), session: id, result: u }, false);
  if (u.kind === "lesson" && u.lesson) return { notes: { topic: u.lesson.title, text: lessonNotesText(u.lesson, notesText) }, roadmap: u.lesson.roadmap };
  const pack = local.getItem(PACK_KEY(id));
  return pack ? { pack: JSON.parse(pack) as unknown } : {};
}

/** The lesson notes Go left for the board, if any. */
export function notesFor(s: KeyStore, id: string): { topic: string; text: string } | null {
  try {
    const n = JSON.parse(s.getItem(NOTES_KEY(id)) ?? "null") as { topic?: unknown; text?: unknown } | null;
    return n && typeof n.topic === "string" && typeof n.text === "string" ? { topic: n.topic, text: n.text } : null;
  } catch {
    return null;
  }
}

/** The pieces Go left for the board to finish, if any (taken: they are read once). */
export function takePending(s: KeyStore, id: string): unknown[] | null {
  try {
    const p = JSON.parse(s.getItem(PENDING_KEY(id)) ?? "null") as unknown;
    s.removeItem(PENDING_KEY(id));
    return Array.isArray(p) && p.length ? p : null;
  } catch {
    return null;
  }
}
