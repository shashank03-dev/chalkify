// Records a talk for Playback: from the moment the mic starts, the voice (MediaRecorder on
// the same mic stream) and a timeline of everything the board shows, time-stamped in ms since the recording started.
// Events are buffered and written every RECORD.chunkMs, off the drawing path. A reload carries on with the same
// recording as a new segment. Recording never stops the talk: when it fails, runs out of space or reaches the cap, it
// stops and says so once.
import type { Clock } from "@/board/session";
import type { Chunk, ChunkStore, Header, Timed } from "./chunks";

/**
 * Chunk length; the cap per recording; free space needed before starting; how often the camera is sampled while it
 * moves (30 Hz); audio slice length (short, so each chunk holds the sound of its own 5 s, give or take one slice).
 */
export const RECORD = { chunkMs: 5000, capMs: 2 * 3600_000, minFreeBytes: 50 * 1024 * 1024, cameraMs: 1000 / 30, audioSliceMs: 1000 } as const;

/** Why recording stopped, said once: no room, the 2 h cap, a write failed. "no_audio": it records without sound. */
export type RecNotice = "rec_full" | "rec_cap" | "rec_failed" | "rec_no_audio";

/** The audio, recorded in RECORD.chunkMs slices; null when this browser can't record it (no MediaRecorder). */
export type AudioStart = (onData: (b: Blob) => void) => { mime: string; stop(): void | Promise<void> } | null;

/** The audio formats tried, in order. */
export const AUDIO_TYPES = ["audio/webm;codecs=opus", "audio/mp4"] as const;
/** The first audio format this browser records, or null. */
export const pickAudioType = (supported: (t: string) => boolean) => AUDIO_TYPES.find(supported) ?? null;

export interface RecorderDeps {
  clock: Clock;
  store: ChunkStore;
  /** navigator.storage.estimate; without it the space check is skipped. */
  estimate?: () => Promise<{ quota?: number; usage?: number }>;
  audio?: AudioStart;
  say(n: RecNotice): void;
}

export class Recorder {
  private head: Header | null = null;
  private seg = 0;
  private seq = 0;
  private buffer: Timed[] = [];
  private audio: Blob[] = [];
  private timer: unknown = null;
  private mic: { mime: string; stop(): void | Promise<void> } | null = null;
  private lastCamera = -Infinity;
  private pendingCamera: Timed | null = null;
  private cameraTimer: unknown = null;
  private said = new Set<RecNotice>();
  /** Writes in flight, in order, so chunks land in sequence. */
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly d: RecorderDeps) {}

  get recording(): boolean {
    return this.head !== null;
  }

  private say(n: RecNotice) {
    if (this.said.has(n)) return;
    this.said.add(n);
    this.d.say(n);
  }

  /** ms since the recording started. */
  private t(): number {
    return this.d.clock.now() - this.head!.startedAt;
  }

  /**
   * Starts (or, after a reload, carries on) the recording of `talk`. `snapshot` is the board as it is now, so playback
   * can start from it. False when it can't record (no room, past the cap, storage failing).
   */
  async start(talk: string, snapshot: () => Record<string, unknown>): Promise<boolean> {
    if (this.head) return true;
    try {
      const e = await this.d.estimate?.();
      if (e?.quota !== undefined && e.quota - (e.usage ?? 0) < RECORD.minFreeBytes) {
        this.say("rec_full");
        return false;
      }
      // The same talk again (the mic stopped and started, or the page reloaded): carry on as a new segment. A recording
      // that reached the cap is over.
      const old = await this.d.store.header(talk);
      const now = this.d.clock.now();
      const startedAt = old?.startedAt ?? now;
      if (old?.endedAt !== undefined || now - startedAt >= RECORD.capMs) {
        this.say("rec_cap");
        return false;
      }
      this.seg = old ? Math.max(...old.segs.map((s) => s.seg)) + 1 : 0;
      this.seq = 0;
      this.mic = this.d.audio?.((b) => this.audio.push(b)) ?? null;
      if (!this.mic) this.say("rec_no_audio");
      const at = now - startedAt;
      this.head = { talk, startedAt, durationMs: at, segs: [...(old?.segs ?? []), { seg: this.seg, at, ...(this.mic ? { mime: this.mic.mime } : {}) }] };
      await this.d.store.putHeader(this.head);
      this.buffer.push({ t: at, k: "snapshot", ...snapshot() });
      this.schedule();
      return true;
    } catch {
      this.say("rec_failed");
      this.halt();
      return false;
    }
  }

  /** One thing the board did; ignored when not recording. A camera move is kept at most every RECORD.cameraMs. */
  event(e: { k: string; [field: string]: unknown }) {
    if (!this.head) return;
    const timed: Timed = { ...e, t: this.t() };
    if (e.k !== "camera") return void this.buffer.push(timed);
    // While the camera glides, one sample per 30 Hz frame, and always the last position it came to rest at.
    this.pendingCamera = timed;
    if (timed.t - this.lastCamera >= RECORD.cameraMs) return this.takeCamera();
    if (!this.cameraTimer) this.cameraTimer = this.d.clock.setTimeout(() => { this.cameraTimer = null; this.takeCamera(true); }, RECORD.cameraMs - (timed.t - this.lastCamera));
  }

  /** `now`: a sample held back is stamped when it is taken (the camera was there until then). */
  private takeCamera(now = false) {
    if (!this.pendingCamera || !this.head) return;
    if (now) this.pendingCamera.t = this.t();
    this.buffer.push(this.pendingCamera);
    this.lastCamera = this.pendingCamera.t;
    this.pendingCamera = null;
  }

  private schedule() {
    this.timer = this.d.clock.setTimeout(() => void this.flush(), RECORD.chunkMs);
  }

  /** Writes what was gathered since the last chunk; at the cap, the recording stops. */
  private async flush(final = false): Promise<void> {
    const head = this.head!; // the timer is cleared whenever recording stops
    this.takeCamera();
    const events = this.buffer.splice(0), audio = this.audio.splice(0);
    head.durationMs = this.t();
    const chunk: Chunk = { talk: head.talk, seg: this.seg, seq: this.seq++, events };
    const capped = head.durationMs >= RECORD.capMs;
    if (capped) head.endedAt = this.d.clock.now();
    const write = this.writing.then(async () => {
      // Stored as bytes, not a Blob: WebKit refuses a Blob in IndexedDB in a private window ("Error preparing Blob/File
      // data to be stored", seen 2026-11-28), which stopped every recording there.
      if (audio.length) chunk.audio = await new Blob(audio).arrayBuffer();
      await this.d.store.putChunk(chunk);
      await this.d.store.putHeader(head);
    });
    this.writing = write.catch(() => undefined);
    try {
      await write;
    } catch (e) {
      // Out of space (or the store went away): stop, say so once, and keep the board going.
      this.say((e as DOMException)?.name === "QuotaExceededError" ? "rec_full" : "rec_failed");
      this.halt();
      return;
    }
    if (capped) {
      this.say("rec_cap");
      this.halt();
    } else if (!final && this.head) this.schedule();
  }

  /** Pauses recording (the mic stopped): the last chunk is written; starting again carries on as a new segment. */
  async stop(): Promise<void> {
    if (!this.head) return;
    this.d.clock.clearTimeout(this.timer);
    // MediaRecorder hands over its last slice after stop (media.ts resolves once it has): wait for it before the final
    // write, or the last second of the voice is lost.
    await this.mic?.stop();
    await this.flush(true);
    this.halt();
  }

  private halt() {
    this.d.clock.clearTimeout(this.timer);
    this.d.clock.clearTimeout(this.cameraTimer);
    this.timer = this.cameraTimer = null;
    this.mic?.stop();
    this.mic = null;
    this.head = null;
    this.buffer = [];
    this.audio = [];
    this.pendingCamera = null;
  }
}
