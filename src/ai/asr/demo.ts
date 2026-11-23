// Scripted ASR for /demo: replays a lecture as partials then finals through the real pipeline. No mic, no keys.
import type { Clock } from "../pipeline";
import type { AsrOpenOptions, AsrProvider } from "./provider";

export interface DemoLine {
  text: string;
  /** Pause before this line starts, ms. */
  gapMs: number;
  durationMs: number;
  speakerId?: string | null;
  voice?: number | null; // verifier score; default 0.95 (the teacher)
  language?: string;
  confidence?: number;
  overlap?: boolean;
}

export interface DemoScript {
  id: string;
  title: string;
  lines: DemoLine[];
}

export class DemoAsr implements AsrProvider {
  readonly name = "demo";
  private open_ = false;
  private timers: unknown[] = [];
  private opts: AsrOpenOptions | null = null;
  constructor(private readonly script: DemoScript, private readonly clock: Clock, private readonly startAt: number) {}

  get isOpen() {
    return this.open_;
  }

  async open(o: AsrOpenOptions) {
    this.opts = o;
    this.open_ = true;
    o.onStatus("ok");
  }

  /** Schedules every line; returns total duration in ms. */
  play(onDone?: () => void): number {
    // Pressing Play is speech starting: reopen if the idle timer (or a mute) closed the socket.
    if (this.opts) this.open_ = true;
    let t = 0;
    for (const line of this.script.lines) {
      t += line.gapMs;
      const start = t;
      const words = line.text.split(" ");
      const steps = Math.min(3, words.length);
      for (let s = 1; s <= steps; s++) {
        const at = start + (line.durationMs * s) / (steps + 1);
        const partial = words.slice(0, Math.ceil((words.length * s) / (steps + 1)) || 1).join(" ");
        this.at(at, () => this.emit(line, partial, false, start, at));
      }
      t += line.durationMs;
      const end = t;
      this.at(end, () => this.emit(line, line.text, true, start, end));
    }
    if (onDone) this.at(t + 50, onDone);
    return t;
  }

  private at(ms: number, fn: () => void) {
    this.timers.push(this.clock.setTimeout(fn, ms));
  }

  private emit(line: DemoLine, text: string, isFinal: boolean, start: number, end: number) {
    if (!this.open_ || !this.opts) return;
    this.opts.onSegment({
      text,
      isFinal,
      start: this.startAt + start,
      end: this.startAt + end,
      confidence: line.confidence ?? 0.97,
      language: line.language ?? "en",
      demo: { speakerId: line.speakerId ?? null, voice: line.voice === undefined ? 0.95 : line.voice, overlap: line.overlap },
    });
  }

  send() {
    /* scripted: no audio */
  }

  close() {
    this.open_ = false;
  }

  stop() {
    for (const t of this.timers) this.clock.clearTimeout(t);
    this.timers = [];
    this.close();
  }
}
