// Network drop (edge case 8): audio is buffered in IndexedDB and transcribed after class.
// TODO(Chalkify): after class, drain() -> pcmToWav() -> POST to a server route that calls transcribeBuffered() and stores transcript_segments [src/ai/audio/offlineBuffer.ts]
const DB = "lecture-audio";
const STORE = "chunks";

function open(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = idb.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { autoIncrement: true }).createIndex("lecture", "lecture");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class OfflineAudioBuffer {
  private db: Promise<IDBDatabase> | null = null;
  constructor(private readonly lectureId: string, private readonly idb: IDBFactory | null = globalThis.indexedDB ?? null) {}

  private conn() {
    if (!this.idb) return Promise.reject(new Error("no_indexeddb"));
    this.db ??= open(this.idb);
    return this.db;
  }

  append(frame: ArrayBuffer, ts: number): void {
    void this.conn()
      .then((db) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).add({ lecture: this.lectureId, ts, frame });
      })
      .catch(() => undefined); // storage full or blocked: the class goes on
  }

  async drain(): Promise<{ ts: number; frame: ArrayBuffer }[]> {
    const db = await this.conn();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const idx = tx.objectStore(STORE).index("lecture");
      const out: { ts: number; frame: ArrayBuffer }[] = [];
      const req = idx.openCursor(IDBKeyRange.only(this.lectureId));
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return;
        const v = c.value as { ts: number; frame: ArrayBuffer };
        out.push({ ts: v.ts, frame: v.frame });
        c.delete();
        c.continue();
      };
      tx.oncomplete = () => resolve(out.sort((a, b) => a.ts - b.ts));
      tx.onerror = () => reject(tx.error);
    });
  }
}

/** 16 kHz mono PCM16 chunks -> one WAV file for post-class transcription. */
export function pcmToWav(chunks: ArrayBuffer[], sampleRate = 16000): ArrayBuffer {
  const dataLen = chunks.reduce((n, c) => n + c.byteLength, 0);
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + dataLen, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, dataLen, true);
  let off = 44;
  for (const c of chunks) {
    new Uint8Array(buf, off, c.byteLength).set(new Uint8Array(c));
    off += c.byteLength;
  }
  return buf;
}
