// Loads demo-packs/<name>.json for the live board (server only). The name is allow-listed and the path must stay
// inside the packs folder, so a request can never read another file. A pack is checked once per change on disk.
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { KEYTERMS } from "@/board/asr";
import { briefOf, checkPack, keytermsOf, type DemoPack } from "@/demo/pack";

/** A pack name: lowercase letters, digits and dashes, as the product-demo skill writes it. */
export const PACK_NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;

export type LoadedPack =
  | { ok: true; name: string; pack: DemoPack; brief: string; keyterms: string[] }
  | { ok: false; status: 400 | 404 | 422; problems: string[] };

export interface PackFs {
  readFile(p: string): Promise<string>;
  mtime(p: string): Promise<number>;
}
const realFs: PackFs = { readFile: (p) => readFile(p, "utf8"), mtime: async (p) => (await stat(p)).mtimeMs };

/** The file for a pack name, or null when the name is not allowed. The name has no dot or slash, so it can't leave the folder. */
export function packFile(name: string, dir: string): string | null {
  return PACK_NAME.test(name) ? path.join(path.resolve(dir), `${name}.json`) : null;
}

export class PackStore {
  private cache = new Map<string, { mtime: number; result: LoadedPack }>();
  constructor(private readonly dir = path.join(process.cwd(), "demo-packs"), private readonly fs: PackFs = realFs) {}

  async load(name: string): Promise<LoadedPack> {
    const file = packFile(name, this.dir);
    if (!file) return { ok: false, status: 400, problems: ["pack name: lowercase letters, digits and dashes only"] };
    let mtime: number;
    try {
      mtime = await this.fs.mtime(file);
    } catch {
      return { ok: false, status: 404, problems: [`no pack named "${name}" in demo-packs/`] };
    }
    const hit = this.cache.get(name);
    if (hit && hit.mtime === mtime) return hit.result;
    let raw: unknown;
    try {
      raw = JSON.parse(await this.fs.readFile(file));
    } catch (e) {
      return this.keep(name, mtime, { ok: false, status: 422, problems: [`${name}.json is not valid JSON: ${(e as Error).message}`] });
    }
    const c = checkPack(raw);
    return this.keep(name, mtime, c.ok ? { ok: true, name, pack: c.pack, brief: briefOf(c.pack), keyterms: keytermsOf(c.pack, KEYTERMS) } : { ok: false, status: 422, problems: c.problems });
  }

  private keep(name: string, mtime: number, result: LoadedPack): LoadedPack {
    this.cache.set(name, { mtime, result });
    return result;
  }
}
