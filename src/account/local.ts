// What Chalkify keeps in this browser belongs to one person. The board's own stores are kept per person and talk
// (their tldraw keys have both); everything else (talk keys, recordings) is cleared when someone else signs in here, or
// when they sign out, so a shared computer never shows one person's talks to another.

/** A talk's board store for a person (before boards were per talk it was one per person; before accounts, one). */
export const boardKey = (userId: string | null | undefined, talk: string) => (userId ? `chalkify-board:${userId}:${talk}` : `chalkify-board::${talk}`);
/** Every board store name a person has, the old one-per-person store included. */
const isTheirs = (name: string, userId: string) => name === tldrawDb(`chalkify-board:${userId}`) || name.startsWith(tldrawDb(`chalkify-board:${userId}:`));

export const OWNER_KEY = "chalkify:owner";
/** tldraw's IndexedDB name for a store key (TLDRAW_DOCUMENT_v2 + key, see @tldraw/editor LocalIndexedDb). */
export const tldrawDb = (key: string) => `TLDRAW_DOCUMENT_v2${key}`;
export const RECORDINGS_DB = "chalkify-playback";

export interface BrowserData {
  local: Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
  session: Pick<Storage, "length" | "key" | "removeItem">;
  /** Deletes an IndexedDB database; resolves even when it was blocked or missing. */
  dropDb(name: string): Promise<void>;
  /** The names of this site's IndexedDB databases (empty where the browser can't list them). */
  dbNames(): Promise<string[]>;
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
  if (userId) for (const name of (await b.dbNames()).filter((n) => isTheirs(n, userId))) await b.dropDb(name);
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
    dbNames: async () => ((await indexedDB.databases?.().catch(() => [])) ?? []).flatMap((d) => (d.name ? [d.name] : [])),
  };
}
