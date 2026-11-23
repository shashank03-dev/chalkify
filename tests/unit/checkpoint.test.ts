import { describe, expect, it } from "vitest";
import type { LectureCheckpoint } from "@contracts/types";
import { GATE } from "@/config/gate";
import { CheckpointManager, MemoryKv } from "../../workers/orchestrator/checkpoint";
import { makeSession, say } from "../helpers/fixtures";

const FBD = "let's draw the free body diagram with gravity and normal force on the block";

const cp = (o: Partial<LectureCheckpoint> = {}): LectureCheckpoint => ({
  lecture_id: "lec1", board_version: 1, active_node: "n_fbd", gate_cooldowns: { n_fbd: 5 },
  viewport: { x: 0, y: 0, zoom: 1, target_shape_id: null }, presenter_token: "t1", animation_steps: {},
  transcript_pos: 1, ai_action_id: "a1", ts: 100, ...o,
});

describe("F6 checkpoints", () => {
  it("saving the same snapshot twice writes once (idempotent by ai_action_id)", async () => {
    const mirrored: LectureCheckpoint[] = [];
    const m = new CheckpointManager(new MemoryKv(), (c) => mirrored.push(c));
    expect(await m.save(cp())).toBe(true);
    expect(await m.save(cp({ ts: 101 }))).toBe(false);
    expect(mirrored).toHaveLength(1);
    expect(await m.save(cp({ ai_action_id: "a2", board_version: 2, ts: 102 }))).toBe(true);
    expect(mirrored).toHaveLength(2);
  });

  it("never moves backwards in time", async () => {
    const m = new CheckpointManager(new MemoryKv());
    await m.save(cp({ ts: 200, ai_action_id: "a2" }));
    expect(await m.save(cp({ ts: 150, ai_action_id: "a3" }))).toBe(false);
    const r = await m.restore();
    expect(r.status === "restored" && r.checkpoint.ai_action_id).toBe("a2");
  });

  it("restore with no snapshot (or broken storage) resets the AI context only", async () => {
    expect((await new CheckpointManager(new MemoryKv()).restore()).status).toBe("reset");
    const kv = new MemoryKv();
    kv.failing = true;
    expect((await new CheckpointManager(kv).restore()).status).toBe("reset");
  });

  it("applied ids persist across DO restarts; storage failures do not throw", async () => {
    const kv = new MemoryKv();
    const a = new CheckpointManager(kv);
    await a.load();
    a.guard().markApplied("x");
    expect(a.guard().isApplied("x")).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    const b = new CheckpointManager(kv);
    expect(await b.isApplied("x")).toBe(true);
    await b.markApplied("x");
    await b.markApplied("y");
    expect(await b.isApplied("y")).toBe(true);
    kv.failing = true;
    expect(() => b.guard().markApplied("z")).not.toThrow();
  });

  it("crash mid-lecture: a new session restores board context, cooldowns and presenter, with no duplicate AI actions", async () => {
    const kv = new MemoryKv();
    const mgrA = new CheckpointManager(kv);
    await mgrA.load();
    const a = makeSession({ commitGuard: mgrA.guard(), onCheckpoint: (c) => void mgrA.save(c) });
    a.verifier.setDown(true);
    await say(a.session, a.clock, FBD);
    const ghostId = a.session.currentGhost()!.id;
    a.session.setPresenter("t1");
    a.session.accept();
    await new Promise((r) => setTimeout(r, 0));
    expect(a.canvas.shapes.size).toBe(1);

    // Tab closed. The board survives in the sync room (same canvas); AI context comes from the checkpoint.
    const mgrB = new CheckpointManager(kv);
    const restored = await mgrB.restore();
    expect(restored.status).toBe("restored");
    const b = makeSession({ canvas: a.canvas, commitGuard: mgrB.guard(), presenterId: null });
    const started = Date.now();
    if (restored.status === "restored") b.session.restore(restored.checkpoint);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(b.session.presenterId).toBe("t1");
    expect(b.session.aiElements()).toHaveLength(1);
    expect(b.session.snapshot().ai_action_id).toBe(ghostId);

    // Replaying the same accepted action is a no-op.
    expect(mgrB.guard().isApplied(ghostId)).toBe(true);
    // Mentioning the node again updates the existing shape instead of drawing a duplicate.
    b.clock.advance(GATE.cooldownMs);
    await say(b.session, b.clock, "now let's add friction to the free body diagram");
    expect(a.canvas.shapes.size).toBe(1);
  });

  it("snapshots carry viewport, animation steps and transcript position from the host", async () => {
    const h = makeSession({ viewport: () => ({ x: 5, y: 6, zoom: 2, target_shape_id: null }), animationSteps: () => ({ d1: 3 }) });
    await say(h.session, h.clock, FBD);
    const s = h.session.snapshot();
    expect(s.viewport.zoom).toBe(2);
    expect(s.animation_steps).toEqual({ d1: 3 });
    expect(s.transcript_pos).toBe(1);
    expect(s.board_version).toBe(1);
  });

  it("checkpoints every 15 s while the lecture runs", async () => {
    const saved: number[] = [];
    const h = makeSession({ onCheckpoint: (c) => saved.push(c.ts) });
    await h.session.start();
    h.clock.advance(GATE.checkpointEveryMs * 2 + 1);
    expect(saved.length).toBe(2);
    h.session.stop();
  });
});
