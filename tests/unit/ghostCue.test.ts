import { describe, expect, it } from "vitest";
import { computeGhostCue, ghostOpacity, ringLabel } from "@/canvas/ghost/ghostCue";
import { GATE } from "@/config/gate";
import { ghost } from "./fixtures";

const ok = { viewer: "teacher" as const, gateLatencyMs: 200, now: 100 };

describe("F1 confidence cue", () => {
  it("shows the amber ring only between 0.60 and 0.85, fill scales with confidence", () => {
    expect(computeGhostCue({ ...ok, ghost: ghost({ confidence: 0.6 }) })).toMatchObject({ showGhost: true, showRing: true, ringFill: 0 });
    expect(computeGhostCue({ ...ok, ghost: ghost({ confidence: 0.725 }) }).ringFill).toBeCloseTo(0.5);
    expect(computeGhostCue({ ...ok, ghost: ghost({ confidence: 0.85 }) }).showRing).toBe(false);
    expect(computeGhostCue({ ...ok, ghost: ghost({ confidence: 0.5 }) }).showRing).toBe(false);
  });
  it("is never visible to students", () => {
    expect(computeGhostCue({ ...ok, viewer: "student", ghost: ghost() })).toMatchObject({ showGhost: false, showRing: false, showTray: false });
  });
  it("shows nothing at all when the gate timed out (> 600 ms) or latency is unknown", () => {
    expect(computeGhostCue({ ...ok, gateLatencyMs: GATE.gateTimeoutMs + 1, ghost: ghost() }).showGhost).toBe(false);
    expect(computeGhostCue({ ...ok, gateLatencyMs: GATE.gateTimeoutMs, ghost: ghost() }).showGhost).toBe(true);
    expect(computeGhostCue({ ...ok, gateLatencyMs: null, ghost: ghost() }).showGhost).toBe(false);
  });
  it("disappears with the ghost after 4 s and fades over the last second", () => {
    expect(computeGhostCue({ ...ok, now: GATE.ghostFadeMs, ghost: ghost() }).showGhost).toBe(false);
    expect(ghostOpacity(ghost(), 1000)).toBe(1);
    expect(ghostOpacity(ghost(), 3500)).toBeCloseTo(0.5);
    expect(ghostOpacity(ghost(), 9000)).toBe(0);
    expect(computeGhostCue({ ...ok, ghost: null }).showGhost).toBe(false);
  });
  it("opens the tray only when the top two candidates are within 0.10", () => {
    const tie = computeGhostCue({ ...ok, ghost: ghost({ candidates: [{ node_id: "b", score: 0.62 }, { node_id: "a", score: 0.7 }, { node_id: "c", score: 0.3 }, { node_id: "d", score: 0.1 }] }) });
    expect(tie.showTray).toBe(true);
    expect(tie.tray.map((c) => c.node_id)).toEqual(["a", "b", "c"]);
    const clear = computeGhostCue({ ...ok, ghost: ghost({ candidates: [{ node_id: "a", score: 0.9 }, { node_id: "b", score: 0.5 }] }) });
    expect(clear).toMatchObject({ showTray: false, tray: [] });
    expect(computeGhostCue({ ...ok, ghost: ghost({ candidates: [{ node_id: "a", score: 0.9 }] }) }).showTray).toBe(false);
  });
  it("labels the ring in words, never a number", () => {
    for (const f of [0, 0.5, 0.99]) expect(ringLabel(f)).not.toMatch(/\d/);
  });
});

describe("F1 timeout scope", () => {
  it("rehearsal and simplified ghosts are not gate-driven, so no latency is fine", () => {
    expect(computeGhostCue({ viewer: "teacher", gateLatencyMs: null, now: 0, ghost: ghost({ kind: "rehearsal", confidence: 1 }) })).toMatchObject({ showGhost: true, showRing: false });
    expect(computeGhostCue({ viewer: "teacher", gateLatencyMs: null, now: 0, ghost: ghost({ kind: "simplified" }) }).showGhost).toBe(true);
    expect(computeGhostCue({ viewer: "teacher", gateLatencyMs: 900, now: 0, ghost: ghost({ kind: "library_miss" }) }).showGhost).toBe(false);
    expect(computeGhostCue({ viewer: "student", gateLatencyMs: null, now: 0, ghost: ghost({ kind: "rehearsal" }) }).showGhost).toBe(false);
  });
});
