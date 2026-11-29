// Recordings in the account. The recorder writes to this browser (IndexedDB) exactly as before; the mirror sends each
// header and chunk to the account behind it, and anything that didn't make it (offline, the page closed) is sent by
// `resync` the next time the board or Playback opens. Playback reads this browser's copy, else the account's, so a
// talk recorded on one device plays on another.
import type { Chunk, ChunkStore, Header } from "@/playback/chunks";

/** A chunk on the wire: 4 bytes of JSON length, the JSON (talk, seg, seq, events), then the audio bytes. */
export async function encodeChunk(c: Chunk): Promise<Uint8Array> {
  const meta = new TextEncoder().encode(JSON.stringify({ talk: c.talk, seg: c.seg, seq: c.seq, events: c.events }));
  const audio = c.audio === undefined ? new Uint8Array() : new Uint8Array(c.audio instanceof Blob ? await c.audio.arrayBuffer() : c.audio);
  const out = new Uint8Array(4 + meta.length + audio.length);
  new DataView(out.buffer).setUint32(0, meta.length);
  out.set(meta, 4);
  out.set(audio, 4 + meta.length);
  return out;
}

/** The chunk back (its audio as bytes, as IndexedDB keeps it), or null when the bytes aren't a chunk. */
export function decodeChunk(bytes: Uint8Array): Chunk | null {
  if (bytes.length < 4) return null;
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (4 + n > bytes.length) return null;
  try {
    const m = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + n))) as Chunk;
    if (typeof m.talk !== "string" || !Number.isInteger(m.seg) || !Number.isInteger(m.seq) || !Array.isArray(m.events)) return null;
    const audio = bytes.subarray(4 + n);
    return { talk: m.talk, seg: m.seg, seq: m.seq, events: m.events, ...(audio.length ? { audio: audio.slice().buffer } : {}) };
  } catch {
    return null;
  }
}

/** How long the recorder waits for the account before starting a new recording on its own (Playback waits longer). */
export const HEADER_WAIT_MS = 1500;
const READ_WAIT_MS = 15_000;
const path = (talk: string, seg?: number, seq?: number) => `/api/recordings/${encodeURIComponent(talk)}${seg === undefined ? "" : `/${seg}/${seq}`}`;
const order = (a: Chunk, b: Chunk) => a.seg - b.seg || a.seq - b.seq;

/** The account as a chunk store. Writes throw when the account refuses them, so the mirror can try again later. */
export class CloudChunks implements ChunkStore {
  constructor(private readonly owner: string, private readonly f: typeof fetch = (u, i) => fetch(u, i)) {}

  private async send(url: string, method: string, body: BodyInit, type: string) {
    const res = await this.f(url, { method, body, headers: { "content-type": type, "x-chalkify-owner": this.owner } });
    if (!res.ok) throw Object.assign(new Error(`account ${res.status}`), { status: res.status });
  }

  /** The account's header for a talk, waiting at most `waitMs` (the recorder passes a short wait: it must never start late). */
  async header(talk: string, waitMs = READ_WAIT_MS): Promise<Header | null> {
    const res = await this.f(path(talk), { signal: AbortSignal.timeout(waitMs) }).catch(() => null);
    if (!res?.ok) return null;
    const h = ((await res.json().catch(() => null)) as { header?: Header } | null)?.header;
    return h && typeof h.startedAt === "number" ? h : null;
  }

  async putHeader(h: Header) {
    await this.send(path(h.talk), "PUT", JSON.stringify(h), "application/json");
  }

  async putChunk(c: Chunk) {
    await this.send(path(c.talk, c.seg, c.seq), "PUT", (await encodeChunk(c)) as BodyInit, "application/octet-stream");
  }

  /** The chunks the account has for a talk (seg, seq), without their bytes. */
  async list(talk: string): Promise<{ seg: number; seq: number }[]> {
    const res = await this.f(path(talk)).catch(() => null);
    if (!res?.ok) return [];
    return ((await res.json().catch(() => null)) as { chunks?: { seg: number; seq: number }[] } | null)?.chunks ?? [];
  }

  async chunks(talk: string): Promise<Chunk[]> {
    const got = await Promise.all((await this.list(talk)).map(async (k) => {
      const res = await this.f(path(talk, k.seg, k.seq)).catch(() => null);
      return res?.ok ? decodeChunk(new Uint8Array(await res.arrayBuffer())) : null;
    }));
    return got.filter((c): c is Chunk => c !== null).sort(order);
  }

  async talks(): Promise<Header[]> {
    const res = await this.f("/api/recordings").catch(() => null);
    if (!res?.ok) return [];
    return ((await res.json().catch(() => null)) as { recordings?: Header[] } | null)?.recordings ?? [];
  }

  async remove(talk: string) {
    const res = await this.f(path(talk), { method: "DELETE", headers: { "x-chalkify-owner": this.owner } });
    if (!res.ok) throw new Error(`account ${res.status}`);
  }
}

/**
 * This browser first, the account behind it. Writes land here (and fail only if this browser's store fails, as
 * before); the account copy follows in the background and never slows or stops the recording.
 */
export class MirroredChunks implements ChunkStore {
  private queue: Promise<void> = Promise.resolve();
  /** Account headers asked for ahead (the board asks as it opens, so starting the mic never waits on the network). */
  private ahead = new Map<string, Promise<Header | null>>();
  /** Account writes that failed; resync sends what's missing. */
  failed = 0;

  /** `headerWaitMs`: how long a header read waits for the account (the board's recorder: HEADER_WAIT_MS). */
  constructor(readonly local: ChunkStore, readonly cloud: CloudChunks, private readonly onFull: () => void = () => {}, private readonly headerWaitMs = READ_WAIT_MS, private readonly raceMs = 150) {}

  private later(write: () => Promise<void>) {
    this.queue = this.queue.then(write).catch((e: { status?: number }) => {
      this.failed++;
      if (e?.status === 507) this.onFull();
    });
  }

  /** Resolves when every account write asked for so far has finished (or failed). */
  settled(): Promise<void> {
    return this.queue;
  }

  /** Asks the account for a talk's header now, so a later header() has it at hand. */
  prefetch(talk: string) {
    if (!this.ahead.has(talk)) this.ahead.set(talk, this.cloud.header(talk, this.headerWaitMs));
  }

  /** This browser's header, else the account's (asked ahead if it was; never waiting past headerWaitMs). */
  async header(talk: string) {
    const here = await this.local.header(talk);
    if (here) return here;
    const ahead = this.ahead.get(talk);
    if (!ahead) return this.cloud.header(talk, this.headerWaitMs);
    // Asked ahead: use it if it has come, else don't hold up the recording (the request keeps its own time limit).
    return Promise.race([ahead, new Promise<null>((done) => setTimeout(() => done(null), this.raceMs))]);
  }

  async putHeader(h: Header) {
    await this.local.putHeader(h);
    const copy = structuredClone(h);
    this.later(() => this.cloud.putHeader(copy));
  }

  async putChunk(c: Chunk) {
    await this.local.putChunk(c);
    this.later(() => this.cloud.putChunk(c));
  }

  /** Both copies joined: a talk carried on here after another device has the other device's chunks too. */
  async chunks(talk: string) {
    const here = await this.local.chunks(talk);
    const there = await this.cloud.chunks(talk).catch(() => []);
    const seen = new Set(here.map((c) => `${c.seg}-${c.seq}`));
    return [...here, ...there.filter((c) => !seen.has(`${c.seg}-${c.seq}`))].sort(order);
  }

  async talks() {
    const here = await this.local.talks();
    const there = await this.cloud.talks().catch(() => []);
    const seen = new Set(here.map((h) => h.talk));
    return [...here, ...there.filter((h) => !seen.has(h.talk))].sort((a, b) => b.startedAt - a.startedAt);
  }

  async remove(talk: string) {
    await this.local.remove(talk);
    await this.cloud.remove(talk);
  }

  /** Sends the account every header and chunk this browser has that the account doesn't. Returns how many it sent. */
  async resync(): Promise<number> {
    let sent = 0;
    for (const h of await this.local.talks()) {
      const have = new Set((await this.cloud.list(h.talk)).map((k) => `${k.seg}-${k.seq}`));
      const missing = (await this.local.chunks(h.talk)).filter((c) => !have.has(`${c.seg}-${c.seq}`));
      try {
        await this.cloud.putHeader(h);
        for (const c of missing) { await this.cloud.putChunk(c); sent++; }
      } catch (e) {
        if ((e as { status?: number }).status === 507) this.onFull();
        return sent;
      }
    }
    return sent;
  }
}
