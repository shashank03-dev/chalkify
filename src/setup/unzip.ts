// Reads the files inside a ZIP (a .zip of notes, and .pptx / .docx, which are ZIPs), in the browser, with no library:
// the central directory is parsed here and deflate is the browser's own DecompressionStream. A dropped file is
// untrusted, so every limit is enforced on what is actually decompressed, never on the sizes the file claims:
// a zip bomb (tiny file, huge output), a zip of zips, too many entries, encrypted or ZIP64 entries are all refused.

export const ZIP = {
  /** Entries read at most, per ZIP. */
  entries: 300,
  /** Bytes one entry may decompress to. */
  entryBytes: 8 * 1024 * 1024,
  /** Bytes everything in one drop may decompress to, nested ZIPs included. */
  totalBytes: 40 * 1024 * 1024,
  /** Output bytes per input byte at most: past it the entry is a bomb. */
  ratio: 200,
  /** A ZIP inside a ZIP inside a ZIP is not read (a deck in a zip of notes is depth 2). */
  depth: 2,
} as const;

export type ZipProblem = "not_zip" | "too_many" | "too_big" | "bomb" | "encrypted" | "zip64" | "unreadable";
export class ZipError extends Error {
  constructor(readonly problem: ZipProblem) {
    super(problem);
  }
}

/** What one drop may still decompress, shared by every ZIP in it (nested ones too). */
export interface ZipBudget { left: number }
export const newBudget = (): ZipBudget => ({ left: ZIP.totalBytes });

export interface ZipEntry { name: string; method: number; flags: number; packed: number; size: number; at: number }

const u16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const u32 = (b: Uint8Array, i: number) => (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0;

/** The entries the central directory lists (files only: no folders, no macOS resource forks). */
export function listZip(b: Uint8Array): ZipEntry[] {
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (u32(b, i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new ZipError("not_zip");
  const count = u16(b, end + 10), size = u32(b, end + 12), start = u32(b, end + 16);
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) throw new ZipError("zip64");
  if (count > ZIP.entries) throw new ZipError("too_many");
  if (start + size > b.length) throw new ZipError("unreadable");
  const out: ZipEntry[] = [];
  let p = start;
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) throw new ZipError("unreadable");
    const nameLen = u16(b, p + 28), extraLen = u16(b, p + 30), commentLen = u16(b, p + 32);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    const e = { name, flags: u16(b, p + 8), method: u16(b, p + 10), packed: u32(b, p + 20), size: u32(b, p + 24), at: u32(b, p + 42) };
    if (e.packed === 0xffffffff || e.size === 0xffffffff || e.at === 0xffffffff) throw new ZipError("zip64");
    if (!name.endsWith("/") && !name.startsWith("__MACOSX/") && !/(^|\/)\._/.test(name)) out.push(e);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** Reads a stream into bytes, stopping (and refusing) as soon as it passes `max`. */
async function readCapped(stream: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array> {
  const reader = stream.getReader(), parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) {
      await reader.cancel();
      throw new ZipError("bomb");
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const x of parts) { out.set(x, at); at += x.length; }
  return out;
}

/** One entry's bytes. Refused when encrypted, of an unknown method, or decompressing past any limit. */
export async function readEntry(b: Uint8Array, e: ZipEntry, budget: ZipBudget): Promise<Uint8Array> {
  if (e.flags & 1) throw new ZipError("encrypted");
  if (e.size > ZIP.entryBytes || e.size > budget.left) throw new ZipError("too_big");
  if (e.packed > 0 && e.size / e.packed > ZIP.ratio) throw new ZipError("bomb");
  if (e.at + 30 > b.length || u32(b, e.at) !== 0x04034b50) throw new ZipError("unreadable");
  const from = e.at + 30 + u16(b, e.at + 26) + u16(b, e.at + 28);
  const packed = b.subarray(from, from + e.packed);
  if (packed.length < e.packed) throw new ZipError("unreadable");
  // The claimed size can lie: the real output is capped too.
  const max = Math.min(ZIP.entryBytes, budget.left, Math.max(1024, e.packed * ZIP.ratio));
  let out: Uint8Array;
  if (e.method === 0) {
    if (packed.length > max) throw new ZipError("too_big");
    out = packed.slice();
  } else if (e.method === 8) {
    const stream = new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>);
    out = await readCapped(stream, max).catch((x: unknown) => { throw x instanceof ZipError ? x : new ZipError("unreadable"); });
  } else throw new ZipError("unreadable");
  budget.left -= out.length;
  return out;
}

/** The entries whose names `want` accepts, read in order; any refusal stops the whole ZIP. */
export async function unzip(b: Uint8Array, want: (name: string) => boolean, budget: ZipBudget): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const e of listZip(b)) if (want(e.name)) out.set(e.name, await readEntry(b, e, budget));
  return out;
}
