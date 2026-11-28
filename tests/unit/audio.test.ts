import { afterEach, describe, expect, it, vi } from "vitest";
import { startCapture } from "@/ai/audio/capture";
import { Downsampler, EnergyVad, floatToInt16, rms } from "@/ai/audio/vad";

const tone = (amp: number, length = 320) => Float32Array.from({ length }, (_, i) => amp * Math.sin(i / 3));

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

describe("Downsampler", () => {
  it("averages each 16 kHz sample's share of the input, across chunks, and hands out 320-sample frames", () => {
    const d = new Downsampler(48000);
    expect(d.push(Float32Array.from({ length: 959 }, () => 0.5))).toEqual([]);
    const [f] = d.push(Float32Array.from([0.5]));
    expect(f).toHaveLength(320);
    expect([...f!].every((v) => Math.abs(v - 0.5) < 1e-6)).toBe(true);
    // 3 in, 1 out: the mean of each three.
    const m = new Downsampler(48000), ramp = Float32Array.from({ length: 960 }, (_, i) => (i % 3) / 10);
    expect(m.push(ramp)[0]![0]).toBeCloseTo(0.1, 6);
    // 44.1 kHz is not a whole ratio: 441 in -> 160 out, steadily.
    const odd = new Downsampler(44100);
    let frames = 0;
    for (let i = 0; i < 100; i++) frames += odd.push(new Float32Array(441)).length;
    expect(frames).toBe(Math.floor((100 * 160) / 320));
    // At 16 kHz it passes samples straight through.
    const same = new Downsampler(16000), x = Float32Array.from({ length: 320 }, (_, i) => i / 1000);
    expect([...same.push(x)[0]!]).toEqual([...x]);
  });
});

describe("startCapture", () => {
  /** Browser audio faked just enough: a mic stream with one track, an AudioContext, a worklet node. */
  function fakeAudio(fail: "addModule" | "source" | "source16k" | null) {
    const track = { stop: vi.fn() };
    const contexts: { sampleRate: number }[] = [];
    const ctx = {
      sampleRate: 16000,
      close: vi.fn(async () => undefined),
      audioWorklet: { addModule: vi.fn(async () => { if (fail === "addModule") throw new Error("worklet blocked"); }) },
      createMediaStreamSource: vi.fn(() => {
        if (fail === "source" || (fail === "source16k" && ctx.sampleRate === 16000)) throw new DOMException("different sample-rate", "NotSupportedError");
        return { connect: vi.fn(), disconnect: vi.fn() };
      }),
    };
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) } });
    // The device runs at 48 kHz: asked for no rate, the context runs at that.
    vi.stubGlobal("AudioContext", vi.fn(function (o?: { sampleRate?: number }) { ctx.sampleRate = o?.sampleRate ?? 48000; contexts.push({ sampleRate: ctx.sampleRate }); return ctx; }));
    vi.stubGlobal("AudioWorkletNode", vi.fn(function () { return { port: { onmessage: null }, disconnect: vi.fn() }; }));
    return { track, ctx, contexts };
  }
  afterEach(() => vi.unstubAllGlobals());

  it("a failure after the mic opened releases the mic and the audio context, then reports the error", async () => {
    for (const fail of ["addModule", "source"] as const) { // "source": even at the device's own rate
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

  it("a browser that can't take the mic at 16 kHz (Firefox: 'different sample-rate') runs at the mic's rate and converts to 16 kHz", async () => {
    const { ctx, contexts } = fakeAudio("source16k");
    const got: number[] = [];
    const cap = await startCapture((pcm) => got.push(pcm.byteLength));
    expect(contexts).toEqual([{ sampleRate: 16000 }, { sampleRate: 48000 }]);
    expect(ctx.close).toHaveBeenCalledTimes(1); // the 16 kHz one
    const node = (AudioWorkletNode as unknown as { mock: { results: { value: { port: { onmessage: (e: { data: Float32Array }) => void } } }[] } }).mock.results.at(-1)!.value;
    node.port.onmessage({ data: tone(0.3, 320 * 3) });
    expect(got).toEqual([640]); // 960 samples at 48 kHz = one 20 ms frame at 16 kHz
    cap.stop();
  });

  it("opens the mic with no browser processing, so macOS call voice processing never starts (it lowered the mic for screen recorders)", async () => {
    fakeAudio(null);
    (await startCapture(() => undefined)).stop();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  });
});
