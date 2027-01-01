import { describe, expect, it } from "vitest";
import { recordingLength, saidAt, topicMarkers } from "@/playback/player";
import { Replay } from "@/playback/replay";

describe("topicMarkers", () => {
  it("covered items from the last roadmap, at the time each was first covered, in order; none without a roadmap", () => {
    const roadmap = (items: object[]) => ({ t: 0, k: "roadmap", roadmap: { title: "x", items } });
    const ev = [roadmap([{ title: "Old" }]), roadmap([{ title: "Rain", startedAt: 9000 }, { title: "Sun", startedAt: 3000 }, { title: "Snow" }, { title: "Early", startedAt: 500 }])];
    expect(topicMarkers(ev, 1000)).toEqual([{ at: 0, title: "Early" }, { at: 2000, title: "Sun" }, { at: 8000, title: "Rain" }]);
    expect(topicMarkers([], 0)).toEqual([]);
  });
});

describe("saidAt", () => {
  it("a moment before the drawing appeared; never before the start; null when unknown", () => {
    const s = new Replay([{ t: 0, k: "snapshot", records: [{ id: "shape:a", typeName: "shape", meta: { appear_at: 10_000 } }, { id: "shape:b", typeName: "shape", meta: {} }, { id: "shape:c", typeName: "shape" }], page: "p" }]).at(0);
    expect(saidAt(s, "shape:a", 4000)).toBe(4500);
    expect(saidAt(s, "shape:a", 9000)).toBe(0);
    expect(saidAt(s, "shape:b", 0)).toBeNull();
    expect(saidAt(s, "shape:c", 0)).toBeNull();
    expect(saidAt(s, "shape:z", 0)).toBeNull();
  });
});

describe("recordingLength", () => {
  it("is the header's length when it is the longest", () => {
    expect(recordingLength(120_000, [{ t: 0, k: "snapshot" }, { t: 30_000, k: "store" }])).toBe(120_000);
  });
  it("reaches the last event and the end of the sound when the header was written before them (mic never stopped)", () => {
    expect(recordingLength(25_000, [{ t: 0, k: "snapshot" }, { t: 31_500, k: "store" }])).toBe(31_500);
    expect(recordingLength(25_000, [{ t: 0, k: "snapshot" }], 118_000)).toBe(118_000);
  });
  it("is never negative", () => {
    expect(recordingLength(0, [])).toBe(0);
  });
});
