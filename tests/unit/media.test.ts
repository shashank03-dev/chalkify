import { describe, expect, it, vi } from "vitest";
import { mediaAudio, StreamBox, talkOf } from "@/playback/media";
import { RECORD } from "@/playback/recorder";

class FakeMR {
  static supported = new Set(["audio/webm;codecs=opus", "audio/mp4"]);
  static last: FakeMR | null = null;
  static isTypeSupported(t: string) { return FakeMR.supported.has(t); }
  state = "inactive";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  started = 0;
  constructor(public stream: unknown, public o: { mimeType: string }) { FakeMR.last = this; }
  start(ms: number) { this.state = "recording"; this.started = ms; }
  stop() { this.state = "inactive"; }
}

describe("mediaAudio", () => {
  const stream = {} as MediaStream;
  it("records the mic stream in 5 s slices, in the first format the browser takes; empty slices are skipped", () => {
    const got: Blob[] = [];
    const a = mediaAudio(() => stream, FakeMR as never)((b) => got.push(b))!;
    expect(a.mime).toBe("audio/webm;codecs=opus");
    expect(FakeMR.last!.started).toBe(RECORD.audioSliceMs);
    FakeMR.last!.ondataavailable!({ data: new Blob(["x"]) });
    FakeMR.last!.ondataavailable!({ data: new Blob([]) });
    expect(got).toHaveLength(1);
    a.stop();
    a.stop(); // already stopped
    expect(FakeMR.last!.state).toBe("inactive");
    FakeMR.supported = new Set(["audio/mp4"]);
    expect(mediaAudio(() => stream, FakeMR as never)(() => undefined)!.mime).toBe("audio/mp4");
  });
  it("null with no MediaRecorder, no stream, or no format it can record", () => {
    expect(mediaAudio(() => stream, undefined)(() => undefined)).toBeNull();
    expect(mediaAudio(() => null, FakeMR as never)(() => undefined)).toBeNull();
    FakeMR.supported = new Set();
    expect(mediaAudio(() => stream, FakeMR as never)(() => undefined)).toBeNull();
    expect(mediaAudio(() => stream)(() => undefined)).toBeNull(); // this test runner has no MediaRecorder
  });
});

describe("talkOf", () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: vi.fn((k: string, v: string) => void m.set(k, v)) }; };
  it("the setup's session id, else one made for this tab and kept", () => {
    expect(talkOf("?s=abc", mem())).toBe("abc");
    const m = mem();
    expect(talkOf("", m, () => "x1")).toBe("board-x1");
    expect(talkOf("?clean", m, () => "x2")).toBe("board-x1");
    expect(talkOf("", mem()).startsWith("board-")).toBe(true);
  });
});

describe("StreamBox", () => {
  it("holds the stream until it is cleared", () => {
    const b = new StreamBox();
    expect(b.get()).toBeNull();
    const s = {} as MediaStream;
    b.set(s);
    expect(b.get()).toBe(s);
    b.set(null);
    expect(b.get()).toBeNull();
  });
});
