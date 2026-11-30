// Keeps each talk's board document in the account. The browser's own board store (tldraw's, per person and talk)
// stays the live copy; this uploads it a few seconds after it changes, and, before the board opens, says whether the account's
// copy should replace this browser's: when the account's is newer and nothing here changed since this browser last
// saved or loaded. Both changed: this browser's copy is kept and saved on its next change (last write wins).

/**
 * What this browser agrees with the account on: the account's version it has, and whether it changed since (kept as
 * when it last changed and when the board last read for a save, so a save can only clear changes it included, even
 * with two boards on this browser, as React's dev mode mounts it twice).
 */
export interface Mark { version: number; dirty: boolean }
interface Stored { version: number; changedAt: number; savedAt: number }
export const DOC_MARK = (userId: string, talk: string) => `chalkify:doc:${userId}:${talk}`;
/** The account's copy of one talk's board. */
export const docUrl = (talk: string) => `/api/board/doc/${encodeURIComponent(talk)}`;
const DEVICE_KEY = "chalkify-device";

/** The slice of localStorage this needs. */
export interface Local { getItem(k: string): string | null; setItem(k: string, v: string): void }

const safe = <T>(f: () => T, fallback: T): T => { try { return f(); } catch { return fallback; } };

function stored(l: Local, userId: string, talk: string): Stored | null {
  const m = safe(() => JSON.parse(l.getItem(DOC_MARK(userId, talk)) ?? "null") as Partial<Stored> | null, null);
  return m && typeof m.version === "number" ? { version: m.version, changedAt: Number(m.changedAt) || 0, savedAt: Number(m.savedAt) || 0 } : null;
}
const store = (l: Local, userId: string, talk: string, m: Stored) => safe(() => l.setItem(DOC_MARK(userId, talk), JSON.stringify(m)), undefined);

export function readMark(l: Local, userId: string, talk: string): Mark | null {
  const m = stored(l, userId, talk);
  return m && { version: m.version, dirty: m.changedAt > m.savedAt };
}
/** Sets the mark outright (tests, and after loading the account's board). */
export const writeMark = (l: Local, userId: string, talk: string, m: Mark) => store(l, userId, talk, { version: m.version, changedAt: m.dirty ? 2 : 0, savedAt: 1 });

/** A name for this browser, kept, so the account can say which device saved last. Not personal: random. */
export function deviceId(l: Local, make: () => string = () => crypto.randomUUID()): string {
  const kept = safe(() => l.getItem(DEVICE_KEY), null);
  if (kept) return kept;
  const id = make().slice(0, 36);
  safe(() => l.setItem(DEVICE_KEY, id), undefined);
  return id;
}

export async function gzip(text: string): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
}
export async function gunzip(bytes: Uint8Array): Promise<string> {
  return new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

/**
 * Before the board opens: the account's document when it should replace this browser's, else null (this browser's
 * copy opens; also when the account has none or can't be reached, so the board never waits on it for long).
 */
export async function incoming(userId: string, talk: string, l: Local, f: typeof fetch = (u, i) => fetch(u, i)): Promise<{ document: unknown; version: number } | null> {
  const res = await f(docUrl(talk)).catch(() => null);
  if (!res?.ok || res.status === 204) return null; // 204: the account has no board yet
  const version = Number(res.headers.get("x-doc-version"));
  const mark = readMark(l, userId, talk);
  if (!Number.isInteger(version) || (mark && (mark.dirty || version <= mark.version))) return null;
  const text = await res.arrayBuffer().then((b) => gunzip(new Uint8Array(b))).catch(() => null);
  const document = text === null ? null : safe(() => JSON.parse(text) as unknown, null);
  if (!document || typeof document !== "object") return null;
  // Not marked here: only once the board has really loaded it (loaded()), or a second look would skip it.
  return { document, version };
}

/** The board loaded the account's document at `version`: this browser now agrees with the account. */
export const loaded = (l: Local, userId: string, talk: string, version: number) => writeMark(l, userId, talk, { version, dirty: false });

export type SaveProblem = "too_large" | "storage_full" | null;

/** Uploads the board after it changes: `changed()` on every document change, `flush()` when the page is left. */
export class DocSaver {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private busy: Promise<boolean> | null = null;
  private done = false;
  /** Change and read times; always increasing, even within one millisecond. */
  private last = 0;
  private tick = () => (this.last = Math.max(this.last + 1, this.now()));

  constructor(
    private readonly userId: string,
    private readonly talk: string,
    private readonly l: Local,
    private readonly read: () => unknown,
    private readonly onProblem: (p: SaveProblem) => void = () => {},
    private readonly f: typeof fetch = (u, i) => fetch(u, i),
    private readonly waitMs = 3000,
    private readonly now: () => number = Date.now,
  ) {}

  /** The board changed: mark it unsaved and save after a pause. */
  changed() {
    if (this.done) return;
    const m = stored(this.l, this.userId, this.talk);
    store(this.l, this.userId, this.talk, { version: m?.version ?? 0, savedAt: m?.savedAt ?? 0, changedAt: Math.max(this.tick(), (m?.changedAt ?? 0) + 1) });
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.save(); }, this.waitMs);
  }

  /** Saves now if anything is unsaved; one save at a time (a call during a save waits for it). True when it saved. */
  save(): Promise<boolean> {
    if (this.busy) return this.busy.then(() => false);
    if (this.done || !readMark(this.l, this.userId, this.talk)?.dirty) return Promise.resolve(false);
    this.busy = (async () => {
      // Every change up to this moment is in what is read now.
      const readAt = Math.max(this.tick(), stored(this.l, this.userId, this.talk)!.changedAt);
      const body = await gzip(JSON.stringify(this.read()));
      const res = await this.f(docUrl(this.talk), { method: "PUT", body: body as BodyInit, headers: { "content-type": "application/gzip", "x-doc-device": deviceId(this.l), "x-chalkify-owner": this.userId } }).catch(() => null);
      if (!res) return false;
      const out = (await res.json().catch(() => ({}))) as { version?: number; error?: string };
      if (res.ok && typeof out.version === "number") {
        // A change that came in while this save was on its way stays unsaved (its time is after readAt).
        store(this.l, this.userId, this.talk, { version: out.version, savedAt: readAt, changedAt: stored(this.l, this.userId, this.talk)?.changedAt ?? 0 });
        this.onProblem(null);
        return true;
      }
      if (out.error === "too_large" || out.error === "storage_full") this.onProblem(out.error);
      return false;
    })().finally(() => { this.busy = null; });
    return this.busy;
  }

  /** The page is being left: save what's unsaved (the browser may cut it short; the next open saves it then). */
  flush() {
    this.stop();
    void this.save();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** This board is gone: no more saves from it (a save already started finishes). */
  dispose() {
    this.stop();
    this.done = true;
  }
}
