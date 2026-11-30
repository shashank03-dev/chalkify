// Keeps a talk in the account. The browser stays the live copy (setup and the board read and write their keys as
// before); this copies the talk's keys up when they change, and down when the account has a newer copy than this
// browser last saw (the talk was carried on on another device). If both changed, this browser's copy wins on its
// next save: last write wins, said plainly in README.

import { LOG_KEY, summarize } from "@/board/talkLog";

/** The slice of Storage this needs (sessionStorage and localStorage both are). */
export interface KeyStore { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export interface Stores { session: KeyStore; local: KeyStore }

/** Where each of a talk's keys lives in the browser (as setup and the board keep them). */
export const talkKeys = (t: string) => ({
  [`chalkify:roadmap:${t}`]: "session",
  [`chalkify:notes:${t}`]: "session",
  [`chalkify:pack:${t}`]: "local",
  [`chalkify:live:${t}`]: "local",
  [`chalkify:log:${t}`]: "local",
}) as Record<string, keyof Stores>;

/** What this browser last agreed with the account on, per talk: the account's time and the keys' fingerprint. */
export const MARK_KEY = (t: string) => `chalkify:synced:${t}`;
interface Mark { at: string; hash: string }

const safe = <T>(f: () => T, fallback: T): T => { try { return f(); } catch { return fallback; } };

/** The talk's keys as this browser has them (absent keys left out). */
export function collect(t: string, s: Stores): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, where] of Object.entries(talkKeys(t))) {
    const v = safe(() => s[where].getItem(k), null);
    if (v !== null) out[k] = v;
  }
  return out;
}

/** A stable fingerprint of a talk's keys (order-free), to see whether anything changed. */
export function fingerprint(keys: Record<string, string>): string {
  const text = Object.keys(keys).sort().map((k) => `${k}\u0000${keys[k]}`).join("\u0001");
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${text.length}:${(h >>> 0).toString(36)}`;
}

/**
 * A name and kind for the talk list: the roadmap's title, else the demo's product, else (a talk given with no prep)
 * the first topic it covered or the first thing it drew, else "Untitled talk".
 */
export function talkMeta(t: string, keys: Record<string, string>): { title: string; kind: "lesson" | "demo" | "board" } {
  const road = safe(() => JSON.parse(keys[`chalkify:roadmap:${t}`] ?? "null") as { title?: unknown } | null, null);
  const pack = safe(() => JSON.parse(keys[`chalkify:pack:${t}`] ?? "null") as { product?: { name?: unknown } } | null, null);
  const product = typeof pack?.product?.name === "string" ? pack.product.name : "";
  const said = summarize(keys[`chalkify:roadmap:${t}`], keys[LOG_KEY(t)]);
  const title = (typeof road?.title === "string" && road.title.trim()) || product || said.topics[0] || said.first || "Untitled talk";
  return { title: title.slice(0, 120), kind: pack ? "demo" : road ? "lesson" : "board" };
}

const readMark = (t: string, s: Stores): Mark | null => safe(() => JSON.parse(s.local.getItem(MARK_KEY(t)) ?? "null") as Mark | null, null);
const writeMark = (t: string, s: Stores, m: Mark) => safe(() => s.local.setItem(MARK_KEY(t), JSON.stringify(m)), undefined);

/**
 * Before the board opens: takes the account's copy when this browser has none, or has not changed its copy since it
 * last agreed with the account and the account's is newer. "kept": this browser's copy stays (it is newer, or the
 * account has none, or the account can't be reached; the talk still opens).
 */
export async function hydrate(t: string, s: Stores, f: typeof fetch = fetch): Promise<"taken" | "kept"> {
  const res = await f(`/api/talks/${encodeURIComponent(t)}`).catch(() => null);
  if (!res?.ok || res.status === 204) return "kept"; // 204: the account has no copy of this talk yet
  const body = (await res.json().catch(() => null)) as { keys?: Record<string, string>; updatedAt?: string } | null;
  if (!body?.keys || typeof body.updatedAt !== "string") return "kept";
  const local = collect(t, s);
  const mark = readMark(t, s);
  const untouched = !Object.keys(local).length || (mark !== null && mark.hash === fingerprint(local));
  const newer = !mark || body.updatedAt > mark.at;
  if (!untouched || !newer) return "kept";
  const where = talkKeys(t);
  for (const k of Object.keys(where)) {
    const v = body.keys[k];
    safe(() => (v === undefined ? s[where[k]!]!.removeItem(k) : s[where[k]!]!.setItem(k, v)), undefined);
  }
  writeMark(t, s, { at: body.updatedAt, hash: fingerprint(collect(t, s)) });
  return "taken";
}

/** Saves the talk up whenever its keys change (checked every `everyMs`, and once more when the page is left). */
export class TalkMirror {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;

  // The browser's fetch must be called on its own (as this.f(...) it throws "Illegal invocation"), hence the wrapper.
  /** `owner`: whose talk this is; the server refuses the save if someone else is signed in by then. */
  constructor(private readonly t: string, private readonly s: Stores, private readonly owner: string, private readonly f: typeof fetch = (url, init) => fetch(url, init), private readonly everyMs = 4000) {}

  /** One check: sends the talk when it changed since the last save. True when it saved. */
  async tick(keepalive = false): Promise<boolean> {
    if (this.busy) return false;
    const keys = collect(this.t, this.s);
    if (!Object.keys(keys).length) return false;
    const hash = fingerprint(keys);
    if (readMark(this.t, this.s)?.hash === hash) return false;
    this.busy = true;
    try {
      const body = JSON.stringify({ ...talkMeta(this.t, keys), keys });
      // A page being left can only send small bodies (64 KB) with keepalive; bigger ones were saved on the last tick.
      const res = await this.f(`/api/talks/${encodeURIComponent(this.t)}`, { method: "PUT", headers: { "content-type": "application/json", "x-chalkify-owner": this.owner }, body, keepalive: keepalive && body.length < 60_000 }).catch(() => null);
      if (!res?.ok) return false;
      const out = (await res.json().catch(() => null)) as { updatedAt?: string } | null;
      writeMark(this.t, this.s, { at: out?.updatedAt ?? new Date().toISOString(), hash });
      return true;
    } finally {
      this.busy = false;
    }
  }

  start() {
    this.timer ??= setInterval(() => void this.tick(), this.everyMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
