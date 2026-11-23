import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { EnergyVad, floatToInt16, rms } from "@/ai/audio/vad";
import { OfflineAudioBuffer, pcmToWav } from "@/ai/audio/offlineBuffer";
import { micLevel, enrollmentDurationOk } from "@/ai/voice/verifier";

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

describe("offline audio buffer (network drop)", () => {
  it("stores frames per lecture in IndexedDB and drains them in order", async () => {
    const b = new OfflineAudioBuffer("lec-x");
    b.append(new Uint8Array([3]).buffer, 3);
    b.append(new Uint8Array([1]).buffer, 1);
    new OfflineAudioBuffer("other").append(new Uint8Array([9]).buffer, 2);
    await new Promise((r) => setTimeout(r, 30));
    const out = await b.drain();
    expect(out.map((o) => o.ts)).toEqual([1, 3]);
    expect(await b.drain()).toEqual([]);
  });
  it("without IndexedDB, append is a no-op and drain rejects", async () => {
    const b = new OfflineAudioBuffer("l", null);
    expect(() => b.append(new ArrayBuffer(2), 1)).not.toThrow();
    await expect(b.drain()).rejects.toThrow();
  });
  it("builds a valid WAV header", () => {
    const wav = pcmToWav([new ArrayBuffer(4), new ArrayBuffer(6)]);
    const v = new DataView(wav);
    expect(String.fromCharCode(...new Uint8Array(wav, 0, 4))).toBe("RIFF");
    expect(v.getUint32(40, true)).toBe(10);
    expect(v.getUint32(24, true)).toBe(16000);
  });
});

describe("mic check and enrollment", () => {
  it("flags too quiet and clipped input", () => {
    expect(micLevel(tone(0.001)).ok).toBe(false);
    expect(micLevel(Float32Array.from({ length: 100 }, () => 1)).clipped).toBe(true);
    expect(micLevel(tone(0.2)).ok).toBe(true);
    expect(micLevel(new Float32Array()).ok).toBe(false);
  });
  it("enrollment must be 30-60 s", () => {
    expect(enrollmentDurationOk(16000 * 10, 16000)).toEqual({ ok: false, reason: "too_short" });
    expect(enrollmentDurationOk(16000 * 45, 16000)).toEqual({ ok: true });
    expect(enrollmentDurationOk(16000 * 70, 16000)).toEqual({ ok: false, reason: "too_long" });
  });
});
