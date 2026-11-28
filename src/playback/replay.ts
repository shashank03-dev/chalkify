// Rebuilds the board at any moment of a recording (spec section 7): the snapshot, then every store change, camera
// sample, board switch and motion, applied at their times. Pure: in-app playback and the MP4 export both read the
// board from here, so they show the same thing. Fast going forward (the export walks frame by frame); seeking back
// starts again from the snapshot.
import { cameraAt, type CameraSample } from "@/canvas/animation/frameAt";
import type { Timed } from "./chunks";

export type Rec = { id: string; typeName: string; [k: string]: unknown };
/** A record with a version that changes whenever the record does (a cache key for how it looks), and when it came. */
export interface Live { rec: Rec; ver: number; since: number }
export interface Motion { id: string; motion: string; part?: string; at: number }

export interface Scene {
  t: number;
  records: Map<string, Live>;
  page: string;
  /** The camera of the board shown, or null before any is known. */
  camera: { x: number; y: number; z: number } | null;
  /** The presenter's screen size, in CSS pixels (what the camera framed). */
  screen: { w: number; h: number };
  /** Motions started at or before t (the caller decides which are still playing, frameAt). */
  motions: Motion[];
  /** The last transcript line at or before t. */
  line: string;
}

export const DEFAULT_SCREEN = { w: 1280, h: 720 } as const;

export class Replay {
  private readonly events: Timed[];
  private readonly cameras = new Map<string, CameraSample[]>();
  private cursor = 0;
  private scene!: Scene;
  private ver = 0;

  constructor(events: Timed[]) {
    this.events = [...events].sort((a, b) => a.t - b.t);
    for (const e of this.events) {
      if (e.k !== "camera") continue;
      const list = this.cameras.get(String(e.id)) ?? [];
      list.push({ t: e.t, x: Number(e.x), y: Number(e.y), z: Number(e.z) });
      this.cameras.set(String(e.id), list);
    }
    this.reset();
  }

  /** How long the recording runs (its last event). */
  get end(): number {
    return this.events.at(-1)?.t ?? 0;
  }

  private reset() {
    this.cursor = 0;
    this.scene = { t: -Infinity, records: new Map(), page: "", camera: null, screen: { ...DEFAULT_SCREEN }, motions: [], line: "" };
  }

  private put(r: Rec, t: number) {
    const old = this.scene.records.get(r.id);
    this.scene.records.set(r.id, { rec: r, ver: ++this.ver, since: old?.since ?? t });
  }

  private apply(e: Timed) {
    const s = this.scene;
    switch (e.k) {
      case "snapshot": {
        // A segment starts (the first, or after a reload): the board as it was then.
        s.records = new Map();
        for (const r of (e.records as Rec[] | undefined) ?? []) this.put(r, e.t);
        if (typeof e.page === "string") s.page = e.page;
        const sc = e.screen as { w?: number; h?: number } | undefined;
        if (sc?.w && sc.h) s.screen = { w: sc.w, h: sc.h };
        const c = e.camera as { x: number; y: number; z: number } | undefined;
        if (c) this.cameras.set(`start:${e.t}:${s.page}`, [{ t: e.t, ...c }]);
        break;
      }
      case "store":
        for (const r of [...((e.added as Rec[]) ?? []), ...((e.updated as Rec[]) ?? [])]) this.put(r, e.t);
        for (const id of (e.removed as string[]) ?? []) s.records.delete(id);
        break;
      case "page": s.page = String(e.id); break;
      case "screen": s.screen = { w: Number(e.w), h: Number(e.h) }; break;
      case "motion": s.motions = [...s.motions.slice(-50), { id: String(e.id), motion: String(e.motion), ...(e.part ? { part: String(e.part) } : {}), at: e.t }]; break;
      case "line": s.line = String(e.text); break;
    }
  }

  /** The board at `t` ms. The scene returned is live: read it before the next call. */
  at(t: number): Scene {
    if (t < this.scene.t) this.reset();
    while (this.cursor < this.events.length && this.events[this.cursor]!.t <= t) this.apply(this.events[this.cursor++]!);
    this.scene.t = t;
    this.scene.camera = this.cameraOf(this.scene.page, t);
    return this.scene;
  }

  /** The page's camera at t: its own samples (camera:<page id>), else where a snapshot left it. */
  private cameraOf(page: string, t: number) {
    const own = (this.cameras.get(`camera:${page}`) ?? []).filter((c) => c.t <= t);
    const start = [...this.cameras.entries()].filter(([k]) => k.startsWith("start:") && k.endsWith(`:${page}`)).flatMap(([, v]) => v).filter((c) => c.t <= t);
    const all = [...own, ...start].sort((a, b) => a.t - b.t);
    if (!all.length) return null;
    const last = all.at(-1)!;
    // Between two samples of a glide it is on its way to the next one.
    const next = (this.cameras.get(`camera:${page}`) ?? []).find((c) => c.t > t);
    return next ? cameraAt([last, next], t) : { x: last.x, y: last.y, z: last.z };
  }
}

/**
 * Where the presenter's screen lands in a W x H frame: scaled to fit, centred (the rest is paper). A page point p is
 * drawn at ((p + camera) * z) * k + offset.
 */
export function fitScreen(screen: { w: number; h: number }, W: number, H: number): { k: number; ox: number; oy: number } {
  const k = Math.min(W / screen.w, H / screen.h);
  return { k, ox: (W - screen.w * k) / 2, oy: (H - screen.h * k) / 2 };
}
