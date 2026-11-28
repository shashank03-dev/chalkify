// The talk's roadmap, kept by the page and shared by every board's session (RoadmapHolder). Saved per talk in
// sessionStorage, so a reload keeps it (session-setup rule 6). Listeners hear every change (the panel, Playback).
import type { RoadmapHolder } from "./session";
import { EMPTY, type Roadmap } from "./roadmap";

/** The slice of Storage this needs (sessionStorage in the browser). */
export interface KeyStore { getItem(k: string): string | null; setItem(k: string, v: string): void }

export const roadmapKey = (talk: string) => `chalkify:roadmap:${talk}`;

export class RoadmapStore implements RoadmapHolder {
  private value: Roadmap;
  private listeners = new Set<(r: Roadmap) => void>();

  constructor(private readonly store: KeyStore | null, private readonly key: string, initial: Roadmap = EMPTY) {
    this.value = this.load() ?? initial;
  }

  /** The saved roadmap, when there is one that reads back as a roadmap. */
  private load(): Roadmap | null {
    try {
      const r = JSON.parse(this.store?.getItem(this.key) ?? "null") as Roadmap | null;
      return r && typeof r.title === "string" && Array.isArray(r.items) ? r : null;
    } catch {
      return null;
    }
  }

  get(): Roadmap {
    return this.value;
  }

  set(r: Roadmap) {
    if (r === this.value) return;
    this.value = r;
    try {
      this.store?.setItem(this.key, JSON.stringify(r));
    } catch {
      // Storage full or blocked: the roadmap still works for this page.
    }
    for (const l of this.listeners) l(r);
  }

  subscribe(fn: (r: Roadmap) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
