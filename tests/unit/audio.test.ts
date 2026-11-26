import { afterEach, describe, expect, it, vi } from "vitest";
import { startCapture } from "@/ai/audio/capture";
import { EnergyVad, floatToInt16, rms } from "@/ai/audio/vad";

const tone = (amp: number) => Float32Array.from({ length: 320 }, (_, i) => amp * Math.sin(i / 3));

describe("VAD", () => {
  it("detects speech over the noise floor, with hangover, and adapts to noise", () => {
    const vad = new EnergyVad(3, 2);
    for (let i = 0; i < 20; i++) expect(vad.push(tone(0.002))).toBe(false);
    expect(vad.push(tone(0.3))).toBe(true);
    expect(vad.push(tone(0.001))).toBe(true); // hangover 1
    expect(vad.push(tone(0.001))).toBe(true); // hangover 2
    expect(vad.push(tone(0.001))).toBe(false);
    expect(rms(new Float32Array())).toBe(0);
  });
  it("converts float to int16 with clipping", () => {
    expect([...floatToInt16(Float32Array.from([0, 1, -1, 2]))]).toEqual([0, 32767, -32768, 32767]);
  });
});

describe("startCapture", () => {
  /** Browser audio faked just enough: a mic stream with one track, an AudioContext, a worklet node. */
  function fakeAudio(fail: "addModule" | "source" | null) {
    const track = { stop: vi.fn() };
    const ctx = {
      close: vi.fn(async () => undefined),
      audioWorklet: { addModule: vi.fn(async () => { if (fail === "addModule") throw new Error("worklet blocked"); }) },
      createMediaStreamSource: vi.fn(() => { if (fail === "source") throw new DOMException("different sample-rate", "NotSupportedError"); return { connect: vi.fn(), disconnect: vi.fn() }; }),
    };
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) } });
    vi.stubGlobal("AudioContext", vi.fn(function () { return ctx; }));
    vi.stubGlobal("AudioWorkletNode", vi.fn(function () { return { port: { onmessage: null }, disconnect: vi.fn() }; }));
    return { track, ctx };
  }
  afterEach(() => vi.unstubAllGlobals());

  it("a failure after the mic opened releases the mic and the audio context, then reports the error", async () => {
    for (const fail of ["addModule", "source"] as const) {
      const { track, ctx } = fakeAudio(fail);
      await expect(startCapture(() => undefined)).rejects.toBeTruthy();
      expect(track.stop).toHaveBeenCalled(); // the browser's recording light goes off
      expect(ctx.close).toHaveBeenCalled();
    }
  });

  it("frames go out as 16-bit PCM with the VAD's verdict; stop releases everything once", async () => {
    const { track, ctx } = fakeAudio(null);
    const got: [number, boolean][] = [];
    const cap = await startCapture((pcm, speech) => got.push([pcm.byteLength, speech]));
    const node = (AudioWorkletNode as unknown as { mock: { results: { value: { port: { onmessage: (e: { data: Float32Array }) => void } } }[] } }).mock.results[0]!.value;
    node.port.onmessage({ data: tone(0.3) });
    expect(got).toEqual([[640, true]]);
    cap.stop();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it("opens the mic with no browser processing, so macOS call voice processing never starts (it lowered the mic for screen recorders)", async () => {
    fakeAudio(null);
    (await startCapture(() => undefined)).stop();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  });
});
