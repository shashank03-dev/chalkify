import { describe, expect, it, vi } from "vitest";
import { ASR, BrowserAsr, DEEPGRAM_URL, parseMessage, type AsrEvent, type WsLike } from "@/board/asr";

class FakeWs implements WsLike {
  readyState = 0;
  binaryType?: string;
  sent: (string | ArrayBuffer)[] = [];
  closed = false;
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  constructor(public url: string, public protocols: string[]) {}
  send(d: string | ArrayBuffer) { this.sent.push(d); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.({}); }
  drop() { this.readyState = 3; this.onclose?.({}); }
  msg(o: unknown) { this.onmessage?.({ data: typeof o === "string" ? o : JSON.stringify(o) }); }
}

function rig(opts: { token?: () => Promise<string>; throwOnOpen?: boolean } = {}) {
  let now = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const sockets: FakeWs[] = [];
  const events: AsrEvent[] = [];
  const asr = new BrowserAsr({
    getToken: opts.token ?? (async () => "jwt"),
    openSocket: (url, p) => {
      if (opts.throwOnOpen) throw new Error("blocked");
      const ws = new FakeWs(url, p);
      sockets.push(ws);
      return ws;
    },
    now: () => now,
    setTimer: (fn, ms) => { const id = nextId++; timers.push({ at: now + ms, fn, id }); return id; },
    clearTimer: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
  });
  asr.onEvent((e) => events.push(e));
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      now = t.at;
      t.fn();
      await Promise.resolve();
      await Promise.resolve();
    }
    now = end;
  };
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  return { asr, sockets, events, advance, flush, statuses: () => events.filter((e) => e.type === "status").map((e) => (e as { status: string }).status) };
}

const frame = () => new ArrayBuffer(640);
const results = (text: string, is_final: boolean, speech_final = false) => ({ type: "Results", is_final, speech_final, channel: { alternatives: [{ transcript: text }] } });

describe("parseMessage", () => {
  it("finals, interim speech, utterance end; ignores the rest", () => {
    expect(parseMessage(JSON.stringify(results("Today we learn forces", true)))).toEqual({ type: "final", text: "Today we learn forces", sentenceEnd: false });
    expect(parseMessage(JSON.stringify(results("Force is mass times acceleration.", true)))).toEqual({ type: "final", text: "Force is mass times acceleration.", sentenceEnd: true });
    expect(parseMessage(JSON.stringify(results("so the block", true, true)))).toMatchObject({ sentenceEnd: true });
    expect(parseMessage(JSON.stringify(results("so the", false)))).toEqual({ type: "speech", text: "so the" });
    expect(parseMessage(JSON.stringify({ type: "UtteranceEnd" }))).toEqual({ type: "utterance_end" });
    expect(parseMessage(JSON.stringify(results("  ", true)))).toBeNull();
    expect(parseMessage(JSON.stringify({ type: "Results", is_final: true }))).toBeNull();
    expect(parseMessage(JSON.stringify({ type: "Metadata" }))).toBeNull();
    expect(parseMessage("{bad")).toBeNull();
    expect(parseMessage(new ArrayBuffer(2))).toBeNull();
  });
  it("asks Deepgram for what the board relies on", () => {
    for (const p of ["model=nova-3", "interim_results=true", "utterance_end_ms=1000", "endpointing=300", "encoding=linear16", "sample_rate=16000"]) expect(DEEPGRAM_URL).toContain(p);
  });
});

describe("BrowserAsr", () => {
  it("opens with a bearer token, buffers until open, then streams every frame (silence too)", async () => {
    const r = rig();
    const started = r.asr.start();
    r.asr.push(frame(), true);
    await r.flush();
    const ws = r.sockets[0]!;
    expect(ws.protocols).toEqual(["bearer", "jwt"]);
    expect(ws.binaryType).toBe("arraybuffer");
    expect(r.asr.state).toBe("connecting");
    ws.open();
    await started;
    expect(ws.sent).toHaveLength(1); // buffered frame flushed
    r.asr.push(frame(), false); // silence is sent: Deepgram needs it to end sentences
    expect(ws.sent).toHaveLength(2);
    expect(r.statuses()).toEqual(["connecting", "open"]);
  });

  it("forwards parsed events and ignores noise", async () => {
    const r = rig();
    const s = r.asr.start();
    await r.flush();
    r.sockets[0]!.open();
    await s;
    r.sockets[0]!.msg(results("Hello class.", true));
    r.sockets[0]!.msg({ type: "Metadata" });
    expect(r.events.filter((e) => e.type === "final")).toHaveLength(1);
  });

  it("keeps at most bufferFrames while connecting", async () => {
    const r = rig();
    void r.asr.start();
    for (let i = 0; i < ASR.bufferFrames + 20; i++) r.asr.push(frame(), true);
    await r.flush();
    r.sockets[0]!.open();
    expect(r.sockets[0]!.sent).toHaveLength(ASR.bufferFrames);
  });

  it("a second start while connecting reuses the same attempt (single flight)", async () => {
    const r = rig();
    const a = r.asr.start();
    const b = r.asr.start();
    await r.flush();
    expect(r.sockets).toHaveLength(1);
    r.sockets[0]!.open();
    await Promise.all([a, b]);
    await r.asr.start(); // already open: no new socket
    expect(r.sockets).toHaveLength(1);
  });

  it("an unexpected close retries with backoff, then reports down after the budget", async () => {
    const r = rig();
    const s = r.asr.start();
    await r.flush();
    r.sockets[0]!.drop();
    await s;
    expect(r.asr.state).toBe("connecting");
    for (const wait of ASR.backoffMs) {
      await r.advance(wait);
      await r.flush();
      r.sockets.at(-1)!.drop();
      await r.flush();
    }
    expect(r.sockets).toHaveLength(1 + ASR.backoffMs.length);
    expect(r.asr.state).toBe("down");
    r.asr.push(frame(), true); // down: dropped, no new socket
    expect(r.sockets).toHaveLength(1 + ASR.backoffMs.length);
  });

  it("a successful reconnect resets the retry budget", async () => {
    const r = rig();
    const s = r.asr.start();
    await r.flush();
    r.sockets[0]!.drop();
    await s;
    await r.advance(ASR.backoffMs[0]);
    await r.flush();
    r.sockets[1]!.open();
    await r.flush(); // open and close are separate browser events
    r.sockets[1]!.drop();
    await r.advance(ASR.backoffMs[0]); // first backoff again, not the second
    await r.flush();
    expect(r.sockets).toHaveLength(3);
  });

  it("token failures and socket construction failures count as failures", async () => {
    const bad = rig({ token: async () => { throw new Error("502"); } });
    await bad.asr.start();
    expect(bad.asr.state).toBe("connecting");
    const thrown = rig({ throwOnOpen: true });
    await thrown.asr.start();
    expect(thrown.asr.state).toBe("connecting");
  });

  it("closes after idleCloseMs of silence (sleeping) and wakes on the next speech frame only", async () => {
    const r = rig();
    const s = r.asr.start();
    await r.flush();
    r.sockets[0]!.open();
    await s;
    await r.advance(ASR.idleCloseMs / 2);
    r.asr.push(frame(), true); // speech keeps it awake
    await r.advance(ASR.idleCloseMs / 2 + 1);
    expect(r.asr.state).toBe("open");
    await r.advance(ASR.idleCloseMs);
    expect(r.asr.state).toBe("sleeping");
    expect(r.sockets[0]!.closed).toBe(true);
    expect(r.sockets[0]!.sent.at(-1)).toBe(JSON.stringify({ type: "CloseStream" }));
    r.asr.push(frame(), false); // silence does not wake it
    await r.flush();
    expect(r.sockets).toHaveLength(1);
    r.asr.push(frame(), true);
    await r.flush();
    expect(r.sockets).toHaveLength(2);
    r.sockets[1]!.open();
    expect(r.sockets[1]!.sent).toHaveLength(2); // the quiet frame just before (soft first sound) and the waking frame
  });

  it("stop closes the socket, clears timers and ignores frames; a late open after stop is harmless", async () => {
    const r = rig();
    const s = r.asr.start();
    await r.flush();
    r.sockets[0]!.open();
    await s;
    r.asr.stop();
    expect(r.asr.state).toBe("off");
    expect(r.sockets[0]!.closed).toBe(true);
    r.asr.push(frame(), true);
    expect(r.sockets).toHaveLength(1);
    r.asr.stop(); // idempotent

    // Stop while the token is in flight: no socket is opened.
    let release: (t: string) => void = () => undefined;
    const late = rig({ token: () => new Promise((res) => (release = res)) });
    const p = late.asr.start();
    late.asr.stop();
    release("jwt");
    await p;
    expect(late.sockets).toHaveLength(0);
  });

  it("stop while connecting settles the pending open; a stale socket's close is ignored", async () => {
    const r = rig();
    const p = r.asr.start();
    await r.flush();
    const ws = r.sockets[0]!;
    r.asr.stop();
    ws.drop(); // closes after we already let go of it
    await p;
    expect(r.asr.state).toBe("off");
  });

  it("closing a socket that throws on close is tolerated", async () => {
    const r = rig();
    const s = r.asr.start();
    await r.flush();
    const ws = r.sockets[0]!;
    ws.open();
    await s;
    ws.close = () => { throw new Error("already closing"); };
    expect(() => r.asr.stop()).not.toThrow();
    ws.onerror?.({}); // errors are left to onclose
  });

  it("a token that fails after stop does not schedule a retry", async () => {
    let fail: (e: Error) => void = () => undefined;
    const r = rig({ token: () => new Promise((_, rej) => (fail = rej)) });
    const p = r.asr.start();
    r.asr.stop();
    fail(new Error("late"));
    await p;
    await r.advance(10_000);
    expect(r.asr.state).toBe("off");
  });

  it("stop during a retry backoff cancels the retry", async () => {
    const r = rig();
    const s = r.asr.start();
    await r.flush();
    r.sockets[0]!.drop();
    await s;
    r.asr.stop();
    await r.advance(10_000);
    expect(r.sockets).toHaveLength(1);
  });

  it("the idle check stands down while reconnecting", async () => {
    const r = rig();
    const s = r.asr.start();
    await r.flush();
    r.sockets[0]!.open();
    await s;
    r.sockets[0]!.drop(); // now connecting, idle timer still pending
    r.asr.push(frame(), true); // buffered while reconnecting
    await r.advance(ASR.idleCloseMs / 6);
    expect(r.asr.state).toBe("connecting");
    await r.flush();
    r.sockets[1]!.open(); // reopen replaces any idle timer left from the old socket
    await r.flush();
    r.sockets[1]!.drop();
    await r.advance(ASR.backoffMs[0]);
    await r.flush();
    r.sockets[2]!.open();
    expect(r.asr.state).toBe("open");
  });

  it("unsubscribes listeners", () => {
    const r = rig();
    const seen: AsrEvent[] = [];
    const off = r.asr.onEvent((e) => seen.push(e));
    off();
    void r.asr.start();
    expect(seen).toHaveLength(0);
  });

  it("uses real timers and clock by default", async () => {
    vi.useFakeTimers();
    const sockets: FakeWs[] = [];
    const asr = new BrowserAsr({ getToken: async () => "jwt", openSocket: (u, p) => { const w = new FakeWs(u, p); sockets.push(w); return w; } });
    const s = asr.start();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.open();
    await s;
    asr.stop(); // clears the pending idle timer through the default clearTimer
    const again = asr.start();
    await vi.advanceTimersByTimeAsync(0);
    sockets[1]!.open();
    await again;
    await vi.advanceTimersByTimeAsync(ASR.idleCloseMs + ASR.idleCloseMs / 6);
    expect(asr.state).toBe("sleeping");
    asr.stop();
    vi.useRealTimers();
  });
});

describe("keyterms from a Demo Pack", () => {
  it("every connection after setKeyterms carries the pack's names, reconnects included; without a pack only the board's orders", async () => {
    const r = rig();
    void r.asr.start();
    await r.flush();
    expect(r.sockets[0]!.url).toBe(DEEPGRAM_URL);
    r.sockets[0]!.open();
    await r.flush();
    r.asr.setKeyterms(["zoom in", "Chalkify", "Deepgram"]);
    r.sockets[0]!.drop(); // the stream drops: the reconnect must send the same terms
    await r.advance(ASR.backoffMs[0]!);
    await r.flush();
    const url = new URL(r.sockets[1]!.url);
    expect(url.searchParams.getAll("keyterm")).toEqual(["zoom in", "Chalkify", "Deepgram"]);
    expect(url.searchParams.get("model")).toBe("nova-3");
  });
});
