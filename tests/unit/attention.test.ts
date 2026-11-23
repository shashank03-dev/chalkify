import { describe, expect, it } from "vitest";
import { AttentionLock, CATCHUP_MAX_MS, CATCHUP_MIN_MS, planCatchup, StudentFollow } from "@/canvas/attention/attentionLock";
import type { BoardOp, SyncMessage, Viewport } from "@contracts/types";

const vp: Viewport = { x: 0, y: 0, zoom: 1, target_shape_id: "s1" };

describe("F5 attention lock (teacher side)", () => {
  it("locks while drawing and unlocks after 10 s idle", () => {
    const sent: SyncMessage[] = [];
    const l = new AttentionLock((m) => sent.push(m));
    l.onDrawing(vp, 0);
    expect(l.current).toBe("locked");
    l.tick(vp, 9_999);
    expect(l.current).toBe("locked");
    l.onDrawing(vp, 5_000); // activity extends the lock
    l.tick(vp, 14_000);
    expect(l.current).toBe("locked");
    l.tick(vp, 15_000);
    expect(l.current).toBe("free");
    expect(sent.map((m) => (m.type === "focus_state" ? m.state : ""))).toEqual(["locked", "locked", "free"]);
  });
  it("L always unlocks, and keeps the class free while drawing continues until pressed again", () => {
    const l = new AttentionLock(() => {});
    l.onDrawing(vp, 0);
    l.toggle(vp, 1);
    expect(l.current).toBe("free");
    l.onDrawing(vp, 2);
    expect(l.current).toBe("free");
    l.toggle(vp, 3);
    expect(l.current).toBe("locked");
    l.onDrawing(vp, 4);
    expect(l.current).toBe("locked");
  });
  it("does not rebroadcast free when already free", () => {
    const sent: SyncMessage[] = [];
    const l = new AttentionLock((m) => sent.push(m));
    l.tick(vp, 100_000);
    expect(sent).toEqual([]);
  });
});

describe("F5 student follow", () => {
  const locked: SyncMessage = { type: "focus_state", state: "locked", viewport: vp, ts: 1 };
  it("blocks pan/zoom during a lock but never accessibility zoom", () => {
    const s = new StudentFollow();
    s.onMessage(locked);
    expect(s.allows("pan")).toBe(false);
    expect(s.allows("zoom")).toBe(false);
    expect(s.allows("a11y_zoom")).toBe(true);
    s.onMessage({ type: "focus_state", state: "free", viewport: vp, ts: 2 });
    expect(s.allows("pan")).toBe(true);
  });
  it("shows Back to class after scrolling away, and morphs back", () => {
    const s = new StudentFollow();
    s.onMessage(locked);
    expect(s.followTarget()).toEqual(vp);
    s.onUserMoved();
    expect(s.showBackToClass).toBe(true);
    expect(s.followTarget()).toBeNull();
    expect(s.backToClass()).toEqual(vp);
    expect(s.showBackToClass).toBe(false);
  });
  it("ignores the lock while offline", () => {
    const s = new StudentFollow();
    s.onMessage(locked);
    s.online = false;
    expect(s.allows("pan")).toBe(true);
    s.onUserMoved();
    expect(s.showBackToClass).toBe(false);
    expect(s.followTarget()).toBeNull();
  });
  it("tracks plain viewport updates", () => {
    const s = new StudentFollow();
    s.onMessage({ type: "viewport", viewport: { ...vp, x: 5 }, ts: 1 });
    expect(s.teacherViewport?.x).toBe(5);
    s.onMessage({ type: "presenter_token", holder_user_id: "u", ts: 1 });
    expect(s.teacherViewport?.x).toBe(5);
  });
});

describe("catch-up replay", () => {
  const op = (ts: number): BoardOp => ({ id: `o${ts}`, lecture_id: "L", origin: "ai", segment_id: null, ai_action_id: null, op: { type: "delete", shape_id: "x" }, ts });
  it("compresses missed ops into 10–20 s, in order", () => {
    const p = planCatchup([op(500_000), op(100_000), op(300_000), op(900_000)], 100_000, 600_000);
    expect(p.durationMs).toBe(CATCHUP_MIN_MS);
    expect(p.schedule.map((s) => s.op.ts)).toEqual([100_000, 300_000, 500_000]);
    expect(p.schedule[0].atMs).toBe(0);
    for (const s of p.schedule) expect(s.atMs).toBeLessThan(p.durationMs);
  });
  it("caps at 20 s for long gaps and is empty when nothing was missed", () => {
    const many = Array.from({ length: 200 }, (_, i) => op(i * 1000));
    expect(planCatchup(many, 0, 200_000).durationMs).toBe(CATCHUP_MAX_MS);
    expect(planCatchup([], 0, 10)).toEqual({ durationMs: 0, schedule: [] });
    expect(planCatchup([op(5)], 5, 5).schedule[0].atMs).toBe(0);
  });
});
