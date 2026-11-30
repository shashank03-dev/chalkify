// A shared talk's recording, read through its link (/api/s/<token>/rec): Playback plays it like any other. Read-only:
// a viewer can never write, and nothing is kept in their browser.
import { decodeChunk } from "@/account/recordings";
import type { Chunk, ChunkStore, Header } from "./chunks";

const readOnly = () => Promise.reject(new Error("a shared recording is read-only"));

export class SharedChunks implements ChunkStore {
  private list: Promise<{ header: Header; chunks: { seg: number; seq: number }[] } | null> | null = null;
  constructor(private readonly token: string, private readonly f: typeof fetch = (u, i) => fetch(u, i)) {}

  private base = () => `/api/s/${encodeURIComponent(this.token)}/rec`;

  /** The header and chunk list, asked once. */
  private index() {
    this.list ??= this.f(this.base()).then((r) => (r.status === 200 ? r.json() : null)).catch(() => null);
    return this.list;
  }

  async header(): Promise<Header | null> {
    const h = (await this.index())?.header;
    return h && typeof h.startedAt === "number" ? h : null;
  }

  async chunks(): Promise<Chunk[]> {
    const got = await Promise.all(((await this.index())?.chunks ?? []).map(async (k) => {
      const res = await this.f(`${this.base()}/${k.seg}/${k.seq}`).catch(() => null);
      return res?.ok ? decodeChunk(new Uint8Array(await res.arrayBuffer())) : null;
    }));
    return got.filter((c): c is Chunk => c !== null).sort((a, b) => a.seg - b.seg || a.seq - b.seq);
  }

  async talks(): Promise<Header[]> {
    const h = await this.header();
    return h ? [h] : [];
  }

  putHeader = readOnly;
  putChunk = readOnly;
  remove = readOnly;
}
