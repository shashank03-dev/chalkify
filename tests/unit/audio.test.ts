import { describe, expect, it } from "vitest";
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
