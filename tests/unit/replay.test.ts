// Replay: the board at any moment of a recording, from the snapshot, store changes, camera samples, board switches
// and motions.
import { describe, expect, it } from "vitest";
import { DEFAULT_SCREEN, fitScreen, Replay } from "@/playback/replay";
import type { Timed } from "@/playback/chunks";

const shape = (id: string, x = 0) => ({ id, typeName: "shape", x });
const ev = (t: number, k: string, more: object = {}): Timed => ({ t, k, ...more });

describe("Replay", () => {
  const events: Timed[] = [
    ev(0, "snapshot", { records: [shape("shape:a"), { id: "page:1", typeName: "page" }], page: "page:1", camera: { x: 0, y: 0, z: 1 }, screen: { w: 1440, h: 900 } }),
    ev(1000, "store", { added: [shape("shape:b")], updated: [shape("shape:a", 50)], removed: [] }),
    ev(1500, "line", { text: "Hello." }),
    ev(2000, "camera", { id: "camera:page:1", x: 0, y: 0, z: 1 }),
    ev(2100, "camera", { id: "camera:page:1", x: -100, y: 0, z: 2 }),
    ev(2500, "motion", { id: "shape:b", motion: "pulse" }),
    ev(2600, "motion", { id: "shape:b", motion: "wiggle", part: "n1" }),
    ev(3000, "store", { added: [], updated: [], removed: ["shape:a"] }),
    ev(3500, "page", { id: "page:2" }),
    ev(3600, "screen", { w: 1280, h: 720 }),
  ];

  it("the snapshot at the start: records, page, camera, screen", () => {
    const s = new Replay(events).at(0);
    expect([...s.records.keys()]).toEqual(["shape:a", "page:1"]);
    expect(s).toMatchObject({ page: "page:1", camera: { x: 0, y: 0, z: 1 }, screen: { w: 1440, h: 900 }, line: "" });
  });

  it("store changes in order; a changed record gets a new version", () => {
    const r = new Replay(events);
    const v0 = r.at(500).records.get("shape:a")!.ver;
    const s = r.at(1200);
    expect(s.records.get("shape:a")!.rec.x).toBe(50);
    expect(s.records.get("shape:a")!.ver).toBeGreaterThan(v0);
    expect(s.records.has("shape:b")).toBe(true);
    expect(r.at(3000).records.has("shape:a")).toBe(false);
  });

  it("the camera glides between its samples and holds after them; lines and motions are kept", () => {
    const r = new Replay(events);
    expect(r.at(2050).camera).toEqual({ x: -50, y: 0, z: 1.5 });
    const s = r.at(2700);
    expect(s.camera).toEqual({ x: -100, y: 0, z: 2 });
    expect(s.line).toBe("Hello.");
    expect(s.motions).toEqual([{ id: "shape:b", motion: "pulse", at: 2500 }, { id: "shape:b", motion: "wiggle", part: "n1", at: 2600 }]);
  });

  it("a board switch and a screen change; a page with no camera known has none", () => {
    const s = new Replay(events).at(4000);
    expect(s.page).toBe("page:2");
    expect(s.screen).toEqual({ w: 1280, h: 720 });
    expect(s.camera).toBeNull();
  });

  it("seeking back starts again from the snapshot; the end is the last event; out-of-order events are sorted", () => {
    const r = new Replay([...events].reverse());
    expect(r.end).toBe(3600);
    r.at(3500);
    expect(r.at(1200).records.has("shape:a")).toBe(true);
    expect(new Replay([]).end).toBe(0);
  });

  it("a snapshot with nothing in it, and events with missing lists, still replay", () => {
    const r = new Replay([ev(0, "snapshot"), ev(10, "store", {}), ev(20, "unknown")]);
    const s = r.at(30);
    expect(s.records.size).toBe(0);
    expect(s.screen).toEqual(DEFAULT_SCREEN);
    expect(s.page).toBe("");
  });

  it("a second segment's snapshot replaces the board; motions are capped to the newest", () => {
    const many = Array.from({ length: 60 }, (_, i) => ev(100 + i, "motion", { id: "x", motion: "pulse" }));
    const r = new Replay([ev(0, "snapshot", { records: [shape("shape:a")], page: "page:1" }), ...many, ev(9000, "snapshot", { records: [shape("shape:z")], page: "page:1", camera: { x: 5, y: 5, z: 1 } })]);
    expect(r.at(500).motions.length).toBeLessThanOrEqual(51);
    const s = r.at(9000);
    expect([...s.records.keys()]).toEqual(["shape:z"]);
    expect(s.camera).toEqual({ x: 5, y: 5, z: 1 });
  });
});

describe("fitScreen", () => {
  it("the presenter's screen scaled to fit the frame, centred", () => {
    expect(fitScreen({ w: 1280, h: 720 }, 1280, 720)).toEqual({ k: 1, ox: 0, oy: 0 });
    expect(fitScreen({ w: 1440, h: 900 }, 1280, 720)).toEqual({ k: 0.8, ox: 64, oy: 0 });
    expect(fitScreen({ w: 640, h: 720 }, 1280, 720)).toEqual({ k: 1, ox: 320, oy: 0 });
  });
});
