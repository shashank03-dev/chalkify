// What Chalkify keeps in this browser belongs to one person. The board's own store is kept per person (its
// tldraw key has their id); everything else (talk keys, recordings) is cleared when someone else signs in here, or
// when they sign out, so a shared computer never shows one person's talks to another.

/** The board's tldraw store for a person (before accounts it was one store for the browser). */
export const boardKey = (userId?: string | null) => (userId ? `chalkify-board:${userId}` : "chalkify-board");

export const OWNER_KEY = "chalkify:owner";
/** tldraw's IndexedDB name for a store key (TLDRAW_DOCUMENT_v2 + key, see @tldraw/editor LocalIndexedDb). */
export const tldrawDb = (key: string) => `TLDRAW_DOCUMENT_v2${key}`;
export const RECORDINGS_DB = "chalkify-playback";

export interface BrowserData {
  local: Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
  session: Pick<Storage, "length" | "key" | "removeItem">;
  /** Deletes an IndexedDB database; resolves even when it was blocked or missing. */
  dropDb(name: string): Promise<void>;
}

const keysOf = (s: Pick<Storage, "length" | "key">, keep: (k: string) => boolean) => {
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k !== null && keep(k)) out.push(k); }
  return out;
};

/** Removes every Chalkify key and database this browser holds for `userId` (and the shared ones). */
export async function wipe(b: BrowserData, userId: string | null): Promise<void> {
  const ours = (k: string) => k.startsWith("chalkify:") && k !== OWNER_KEY;
  for (const k of keysOf(b.local, ours)) b.local.removeItem(k);
  for (const k of keysOf(b.session, ours)) b.session.removeItem(k);
  await b.dropDb(RECORDINGS_DB);
  if (userId) await b.dropDb(tldrawDb(boardKey(userId)));
}

/**
 * On opening the app as `userId`: when this browser last belonged to someone else, their talks and recordings go
 * first. True when it wiped. (The board store is per person already, so theirs is left alone, not shown.)
 */
export async function claim(b: BrowserData, userId: string): Promise<boolean> {
  const owner = b.local.getItem(OWNER_KEY);
  if (owner === userId) return false;
  if (owner !== null) await wipe(b, null);
  b.local.setItem(OWNER_KEY, userId);
  return owner !== null;
}

/** On sign out: this person's data leaves the browser (it is in their account). */
export async function release(b: BrowserData, userId: string): Promise<void> {
  await wipe(b, userId);
  b.local.removeItem(OWNER_KEY);
}

/** The real browser's storage and IndexedDB. */
export function browserData(): BrowserData {
  return {
    local: window.localStorage,
    session: window.sessionStorage,
    dropDb: (name) => new Promise((done) => {
      const r = indexedDB.deleteDatabase(name);
      r.onsuccess = r.onerror = r.onblocked = () => done();
    }),
  };
}
