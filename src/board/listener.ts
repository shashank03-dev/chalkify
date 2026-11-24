// Mic + speech-to-text together, behind one Start/Stop, and the single status line the pill shows.
import type { AsrStatus, BrowserAsr } from "./asr";

export type MicState = "off" | "starting" | "on" | "blocked" | "nomic" | "error";

export interface Capture {
  stop(): void;
}
export type StartCapture = (onFrame: (pcm: ArrayBuffer, isSpeech: boolean) => void) => Promise<Capture>;

export function micErrorState(e: unknown): MicState {
  const name = (e as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "blocked";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "nomic";
  return "error";
}

export class Listener {
  private capture: Capture | null = null;
  private mic: MicState = "off";
  private listeners = new Set<(m: MicState) => void>();
  private run = 0;

  constructor(private readonly asr: BrowserAsr, private readonly startCapture: StartCapture) {}

  get state(): MicState {
    return this.mic;
  }

  subscribe(fn: (m: MicState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async start() {
    if (this.mic === "starting" || this.mic === "on") return;
    const run = ++this.run;
    this.set("starting");
    try {
      const c = await this.startCapture((pcm, isSpeech) => this.asr.push(pcm, isSpeech));
      if (run !== this.run) return c.stop(); // stopped while the permission prompt was open
      this.capture = c;
    } catch (e) {
      if (run === this.run) this.set(micErrorState(e));
      return;
    }
    this.set("on");
    await this.asr.start();
  }

  stop() {
    this.run++;
    this.capture?.stop();
    this.capture = null;
    this.asr.stop();
    this.set("off");
  }

  private set(m: MicState) {
    this.mic = m;
    for (const l of this.listeners) l(m);
  }
}

export type StatusKey = "off" | "starting" | "connecting" | "listening" | "sleeping" | "thinking" | "micBlocked" | "noMic" | "micError" | "asrDown";

/** One line for the pill, most important first. */
export function statusFor(mic: MicState, asr: AsrStatus, thinking: boolean): StatusKey {
  switch (mic) {
    case "blocked": return "micBlocked";
    case "nomic": return "noMic";
    case "error": return "micError";
    case "starting": return "starting";
    case "off": return "off";
  }
  if (asr === "down") return "asrDown";
  if (asr === "connecting" || asr === "off") return "connecting";
  if (thinking) return "thinking";
  return asr === "sleeping" ? "sleeping" : "listening";
}
