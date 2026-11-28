// Where a recording is kept (playback skill rule 4): IndexedDB in the browser, in 5 s chunks, so a crash loses at most
// 5 s. Nothing leaves the browser. A recording is one talk: a header (when it started, its segments, when it ended)
// and its chunks (time-stamped events, plus the audio recorded in that time).

/** A board event at `t` ms since the recording started (see recorder.ts for the kinds). */
export interface Timed { t: number; k: string; [field: string]: unknown }

/** One stretch of recording: the first, or one after a reload. `at`: ms since the recording started. */
export interface Segment { seg: number; at: number; mime?: string }

export interface Header { talk: string; startedAt: number; segs: Segment[]; endedAt?: number; durationMs: number }
/** `audio`: its bytes (an ArrayBuffer: Safari can't put a Blob in IndexedDB in a private window); older chunks hold a Blob. */
export interface Chunk { talk: string; seg: number; seq: number; events: Timed[]; audio?: Blob | ArrayBuffer }

export interface ChunkStore {
  header(talk: string): Promise<Header | null>;
  putHeader(h: Header): Promise<void>;
  putChunk(c: Chunk): Promise<void>;
  /** Every chunk of a talk, in order (segment, then sequence). */
  chunks(talk: string): Promise<Chunk[]>;
  /** Every recording kept, newest first. */
  talks(): Promise<Header[]>;
  remove(talk: string): Promise<void>;
}

const order = (a: Chunk, b: Chunk) => a.seg - b.seg || a.seq - b.seq;

/** In memory: tests, and a browser with no IndexedDB (the recording then lasts as long as the page). */
export class MemoryChunks implements ChunkStore {
  readonly heads = new Map<string, Header>();
  readonly all: Chunk[] = [];
  async header(talk: string) { return this.heads.get(talk) ?? null; }
  async putHeader(h: Header) { this.heads.set(h.talk, structuredClone(h)); }
  async putChunk(c: Chunk) { this.all.push(c); }
  async chunks(talk: string) { return this.all.filter((c) => c.talk === talk).sort(order); }
  async talks() { return [...this.heads.values()].sort((a, b) => b.startedAt - a.startedAt); }
  async remove(talk: string) {
    this.heads.delete(talk);
    for (let i = this.all.length - 1; i >= 0; i--) if (this.all[i]!.talk === talk) this.all.splice(i, 1);
  }
}

export const DB = { name: "chalkify-playback", version: 1, heads: "headers", chunks: "chunks" } as const;

/** An IndexedDB request as a promise. */
export const done = <T>(r: IDBRequest<T>) => new Promise<T>((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

/** IndexedDB: headers by talk, chunks by [talk, seg, seq]. */
export class IdbChunks implements ChunkStore {
  private db: Promise<IDBDatabase>;
  constructor(idb: IDBFactory = indexedDB) {
    const open = idb.open(DB.name, DB.version);
    open.onupgradeneeded = () => {
      open.result.createObjectStore(DB.heads, { keyPath: "talk" });
      open.result.createObjectStore(DB.chunks, { keyPath: ["talk", "seg", "seq"] }).createIndex("talk", "talk");
    };
    this.db = done(open);
  }
  private async tx(stores: string[], mode: IDBTransactionMode) {
    return (await this.db).transaction(stores, mode);
  }
  async header(talk: string) {
    return ((await done((await this.tx([DB.heads], "readonly")).objectStore(DB.heads).get(talk))) as Header | undefined) ?? null;
  }
  async putHeader(h: Header) {
    await done((await this.tx([DB.heads], "readwrite")).objectStore(DB.heads).put(h));
  }
  async putChunk(c: Chunk) {
    await done((await this.tx([DB.chunks], "readwrite")).objectStore(DB.chunks).put(c));
  }
  async chunks(talk: string) {
    return ((await done((await this.tx([DB.chunks], "readonly")).objectStore(DB.chunks).index("talk").getAll(talk))) as Chunk[]).sort(order);
  }
  async talks() {
    return ((await done((await this.tx([DB.heads], "readonly")).objectStore(DB.heads).getAll())) as Header[]).sort((a, b) => b.startedAt - a.startedAt);
  }
  async remove(talk: string) {
    const t = await this.tx([DB.heads, DB.chunks], "readwrite");
    const head = done(t.objectStore(DB.heads).delete(talk));
    const keys = await done(t.objectStore(DB.chunks).index("talk").getAllKeys(talk));
    await Promise.all([head, ...keys.map((k) => done(t.objectStore(DB.chunks).delete(k)))]);
  }
}
