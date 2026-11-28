// The lesson side of setup (session-setup skill): small edits to the roadmap the board will track (remove or reword
// only), the Mic check's reading of a line, and a new talk's id. Pure: the page only shows it.
import { grounded } from "@/board/plan";
import { cutTitle, type Roadmap } from "@/board/roadmap";

/** Reword one item (cut to the title limit; empty words keep the old ones). */
export function reword(r: Roadmap, id: string, title: string): Roadmap {
  const t = cutTitle(title);
  return t ? { ...r, items: r.items.map((i) => (i.id === id ? { ...i, title: t } : i)) } : r;
}

/** Remove one item. */
export const removeItem = (r: Roadmap, id: string): Roadmap => ({ ...r, items: r.items.filter((i) => i.id !== id) });

/** What the Mic check makes of a line: the roadmap items it would cover, and the names it recognised in it. */
export function micCheck(line: string, r: Roadmap, names: string[] = []): { covers: string[]; names: string[] } {
  const known = [...new Set([...names, ...r.items.map((i) => i.title)])];
  return { covers: r.items.filter((i) => grounded(i.title, line)).map((i) => i.title), names: known.filter((n) => grounded(n, line)) };
}

/** A new talk's id (the board's ?s=). */
export const newSession = (make: () => string = () => crypto.randomUUID()) => `talk-${make().slice(0, 12)}`;
