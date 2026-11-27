// Browser speech-to-text: Deepgram nova-3 over a WebSocket authorised by a 30 s token from /api/asr/token.
// Every frame is sent while the socket is open: Deepgram needs the silence to end a sentence
// (verified 2026-11-24: VAD-gated audio produced no speech_final and no UtteranceEnd at all).
import { BRAND } from "@/config/brand";

export interface WsLike {
  readonly readyState: number;
  binaryType?: string;
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: unknown) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export type AsrStatus = "off" | "connecting" | "open" | "sleeping" | "down";
export type AsrEvent =
  | { type: "final"; text: string; sentenceEnd: boolean }
  /** Interim words: the teacher is mid-sentence. `text` may still change. */
  | { type: "speech"; text: string }
  | { type: "utterance_end" }
  | { type: "status"; status: AsrStatus };

export interface AsrDeps {
  getToken(): Promise<string>;
  openSocket(url: string, protocols: string[]): WsLike;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export const ASR = {
  idleCloseMs: 30_000,
  backoffMs: [500, 1000, 2000],
  /** Rolling audio kept while not streaming (asleep or (re)connecting), sent on open: 100 x 20 ms = 2 s. */
  bufferFrames: 100,
} as const;

/** The board's name (so "Chalkify, zoom in" is heard as its name) and its orders, boosted with nova-3 keyterm prompting so "zoom in" isn't heard as "zoomin" or "zoo min". */
export const KEYTERMS = [BRAND.name, "zoom in", "zoom out", "erase the board", "clear the board", "scratch that", "highlight", "go back"];

/** The socket address with these keyterms (the board's orders, plus a Demo Pack's names when one is loaded). */
export const deepgramUrl = (keyterms: readonly string[]) =>
  "wss://api.deepgram.com/v1/listen?" +
  new URLSearchParams([
    ...Object.entries({
      model: "nova-3", language: "en", interim_results: "true", smart_format: "true", endpointing: "300",
      utterance_end_ms: "1000", vad_events: "true", encoding: "linear16", sample_rate: "16000", channels: "1",
    }),
    ...keyterms.map((k) => ["keyterm", k]),
  ]).toString();

export const DEEPGRAM_URL = deepgramUrl(KEYTERMS);

/** Parses one Deepgram message: finals with text, interim speech, and UtteranceEnd matter to the board. */
export function parseMessage(raw: unknown): AsrEvent | null {
  if (typeof raw !== "string") return null;
  let m: { type?: string; is_final?: boolean; speech_final?: boolean; channel?: { alternatives?: { transcript?: string }[] } };
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (m.type === "UtteranceEnd") return { type: "utterance_end" };
  if (m.type !== "Results") return null;
  const text = m.channel?.alternatives?.[0]?.transcript?.trim() ?? "";
  if (!text) return null;
  if (!m.is_final) return { type: "speech", text };
  return { type: "final", text, sentenceEnd: !!m.speech_final || /[.?!]$/.test(text) };
}

export class BrowserAsr {
  private ws: WsLike | null = null;
  private opening: Promise<void> | null = null;
  private wanted = false;
  private status: AsrStatus = "off";
  private buffer: ArrayBuffer[] = [];
  private failures = 0;
  private lastSpeech = 0;
  private idleTimer: unknown = null;
  private retryTimer: unknown = null;
  private listeners = new Set<(e: AsrEvent) => void>();
  private keyterms: readonly string[] = KEYTERMS;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;

  constructor(private readonly d: AsrDeps) {
    this.now = d.now ?? Date.now;
    this.setTimer = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = d.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  onEvent(fn: (e: AsrEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get state(): AsrStatus {
    return this.status;
  }

  /** Keyterms for every connection from now on, reconnects included (a Demo Pack's names; checked for size there). */
  setKeyterms(terms: readonly string[]) {
    this.keyterms = terms;
  }

  /** Start listening (user pressed Start). Resets the retry budget. */
  start(): Promise<void> {
    this.wanted = true;
    this.failures = 0;
    this.lastSpeech = this.now();
    return this.connect();
  }

  stop() {
    this.wanted = false;
    this.buffer = [];
    this.clearTimers();
    this.closeSocket();
    this.setStatus("off");
  }

  /** One 20 ms PCM frame from the mic. `isSpeech` comes from the VAD and only decides when to wake up. */
  push(frame: ArrayBuffer, isSpeech: boolean) {
    if (!this.wanted) return;
    if (isSpeech) this.lastSpeech = this.now();
    if (this.ws && this.status === "open") {
      this.ws.send(frame);
      return;
    }
    if (this.status === "down") return;
    // Rolling pre-roll, even while asleep: the VAD misses soft first sounds ("S" in "Speed"),
    // so the last 2 s go out on waking and the first word is not lost (seen live 2026-11-24).
    this.buffer.push(frame);
    if (this.buffer.length > ASR.bufferFrames) this.buffer.shift();
    if (this.status === "sleeping" && isSpeech) void this.connect();
  }

  private connect(): Promise<void> {
    if (this.opening) return this.opening;
    if (this.ws) return Promise.resolve();
    this.setStatus("connecting");
    this.opening = this.open().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private async open() {
    let token: string;
    try {
      token = await this.d.getToken();
    } catch {
      this.fail();
      return;
    }
    if (!this.wanted) return;
    let ws: WsLike;
    try {
      ws = this.d.openSocket(deepgramUrl(this.keyterms), ["bearer", token]);
    } catch {
      this.fail();
      return;
    }
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    await new Promise<void>((resolve) => {
      let settled = false;
      const settle = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      ws.onopen = () => {
        this.failures = 0;
        this.setStatus("open");
        for (const f of this.buffer.splice(0)) ws.send(f);
        this.scheduleIdle();
        settle();
      };
      ws.onmessage = (e) => {
        const ev = parseMessage(e.data);
        if (ev) this.emit(ev);
      };
      ws.onerror = () => undefined; // onclose follows and decides
      ws.onclose = () => {
        if (this.ws !== ws) return settle(); // a socket we already replaced or closed on purpose
        this.ws = null;
        this.fail();
        settle();
      };
    });
  }

  private fail() {
    this.ws = null;
    if (!this.wanted) return;
    const wait = ASR.backoffMs[this.failures];
    this.failures += 1;
    if (wait === undefined) {
      this.buffer = [];
      this.setStatus("down");
      return;
    }
    this.setStatus("connecting");
    this.retryTimer = this.setTimer(() => {
      this.retryTimer = null;
      void this.connect(); // stop() clears this timer, so it only fires while still wanted
    }, wait);
  }

  private scheduleIdle() {
    if (this.idleTimer) this.clearTimer(this.idleTimer);
    this.idleTimer = this.setTimer(() => {
      this.idleTimer = null;
      if (this.status !== "open") return;
      if (this.now() - this.lastSpeech >= ASR.idleCloseMs) {
        // Quiet room: close the socket (cost) and wake on the next speech frame.
        this.closeSocket();
        this.setStatus("sleeping");
      } else this.scheduleIdle();
    }, ASR.idleCloseMs / 6);
  }

  private closeSocket() {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    try {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: "CloseStream" }));
      ws.close(1000, "done");
    } catch {
      /* already closing */
    }
  }

  private clearTimers() {
    if (this.idleTimer) this.clearTimer(this.idleTimer);
    if (this.retryTimer) this.clearTimer(this.retryTimer);
    this.idleTimer = this.retryTimer = null;
  }

  private setStatus(s: AsrStatus) {
    if (s === this.status) return;
    this.status = s;
    this.emit({ type: "status", status: s });
  }

  private emit(e: AsrEvent) {
    for (const l of this.listeners) l(e);
  }
}
