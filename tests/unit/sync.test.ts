import { describe, expect, expectTypeOf, it } from "vitest";
import { createTLSchema, defaultShapeSchemas } from "@tldraw/tlschema";
import type { Ghost, SyncMessage } from "@contracts/types";
import { arrowProps, aiMeta, aiShapeRecord, geoRecord, richText, shapeLabel, toShapeId } from "@/canvas/records";
import { CHALK_SHAPE_SCHEMAS } from "@/canvas/shapes/schema";
import { shapeForAction, stickerRef } from "@/canvas/shapes/mapping";
import { SyncRoomCanvas } from "../../workers/orchestrator/syncCanvas";
import type { AiWrite } from "../../workers/sync/types";
import { makeSession, say } from "../helpers/fixtures";

const FBD = "let's draw the free body diagram with gravity and normal force on the block";

describe("AI shape records are valid tldraw records", () => {
  const schema = createTLSchema();
  it("geo record with origin ai meta passes the tldraw schema validator", () => {
    const meta = { ...aiMeta({ type: "create", shape_id: "s1", ref: { component: "cmp_x", version: "1.0.0", params: { a: 1 } }, segment_id: "seg" }, "aia1", "n1"), title: "FBD" };
    const rec = geoRecord("s1", { x: 10, y: 20, w: 300, h: 200 }, "FBD\nfriction", meta);
    expect(() => schema.types.shape.validate(rec)).not.toThrow();
    expect(rec.meta.origin).toBe("ai");
  });
  it("server-side creates use the custom component/sticker shapes and validate against the room schema", () => {
    const roomSchema = createTLSchema({ shapes: { ...defaultShapeSchemas, ...CHALK_SHAPE_SCHEMAS } });
    const ref = { component: "cmp_free_body_block", version: "1.0.0", params: {} };
    for (const action of [
      { type: "create" as const, shape_id: "c1", ref, segment_id: "seg" },
      { type: "create" as const, shape_id: "c2", ref: stickerRef("pizza-slice"), segment_id: "seg" },
    ]) {
      const spec = shapeForAction(action, "ai");
      expect(spec).not.toBeNull();
      const rec = aiShapeRecord(action.shape_id, { x: 0, y: 0, w: 200, h: 150 }, "x", { ...aiMeta(action, "aia", null), title: "x" }, spec);
      expect(rec.type).toBe(spec!.type);
      expect(() => roomSchema.types.shape.validate(rec)).not.toThrow();
    }
    // No spec (unknown component) falls back to the labelled box.
    expect(aiShapeRecord("g1", { x: 0, y: 0, w: 10, h: 10 }, "x", { ...aiMeta({ type: "create", shape_id: "g1", ref: null, segment_id: "s" }, "a", null), title: "x" }, null).type).toBe("geo");
  });
  it("arrow props validate too", () => {
    const rec = { id: "shape:a1", typeName: "shape", type: "arrow", x: 0, y: 0, rotation: 0, index: "a2", parentId: "page:page", isLocked: false, opacity: 1, meta: {}, props: arrowProps({ x: 0, y: 0, w: 10, h: 10 }, { x: 100, y: 0, w: 10, h: 10 }, "acts on") };
    expect(() => schema.types.shape.validate(rec)).not.toThrow();
  });
  it("helpers", () => {
    expect(toShapeId("abc")).toBe("shape:abc");
    expect(toShapeId("shape:abc")).toBe("shape:abc");
    expect(richText("a\n\nb").content).toHaveLength(3);
    expect(shapeLabel("T", [])).toBe("T");
    expect(shapeLabel("T", ["x", "y"])).toBe("T\nx · y");
  });
});

describe("orchestrator writes through the sync room as origin ai", () => {
  it("writes in order and drops AI control when the room reports a human edit", async () => {
    const writes: AiWrite[] = [];
    const rpc = {
      applyAi: async (w: AiWrite[]) => {
        writes.push(...w);
        const skipped = w.filter((x) => x.kind === "update").map((x) => x.id);
        return { applied: w.filter((x) => x.kind !== "update").map((x) => x.id), skipped };
      },
    };
    const canvas = new SyncRoomCanvas(rpc);
    const statuses: boolean[] = [];
    canvas.onSyncStatus = (ok) => statuses.push(ok);
    const h = makeSession({ canvas });
    await say(h.session, h.clock, FBD);
    await canvas.flush();
    expect(writes[0]).toMatchObject({ kind: "create", meta: { origin: "ai", node_id: "n_fbd" } });
    const id = writes[0]!.id;
    h.clock.advance(5000);
    await say(h.session, h.clock, "now let's add friction to the free body diagram");
    await canvas.flush();
    expect(writes.at(-1)).toMatchObject({ kind: "update", id });
    expect(canvas.isAiControlled(id)).toBe(false); // room said a teacher had edited it
    h.session.undo();
    await canvas.flush();
    expect(statuses.every(Boolean)).toBe(true);
  });
  it("a failing room marks sync degraded but never throws into the pipeline", async () => {
    const canvas = new SyncRoomCanvas({ applyAi: async () => { throw new Error("down"); } });
    const statuses: boolean[] = [];
    canvas.onSyncStatus = (ok) => statuses.push(ok);
    const h = makeSession({ canvas });
    await say(h.session, h.clock, FBD);
    await canvas.flush();
    expect(statuses).toEqual([false]);
    expect(canvas.shapes.size).toBe(1); // local mirror keeps going
  });
  it("seeds the mirror from room shapes after a restart", () => {
    const canvas = new SyncRoomCanvas({ applyAi: async () => ({ applied: [], skipped: [] }) });
    canvas.seed([
      { id: "a", meta: { origin: "ai", ai_controlled: true, node_id: "n1", segment_id: "s", ai_action_id: "x", title: "A" }, x: 0, y: 0, w: 10, h: 10 },
      { id: "b", meta: {}, x: 0, y: 0, w: 10, h: 10 },
    ]);
    expect(canvas.listAiShapes().map((s) => s.shape_id)).toEqual(["a"]);
    expect(canvas.isAiControlled("b")).toBe(false);
  });
});

describe("ghosts stay local", () => {
  it("a Ghost can never be part of a SyncMessage (type level)", () => {
    type CarriesGhost = Extract<SyncMessage, { ghost: unknown }> | Extract<SyncMessage, { op: Ghost }>;
    expectTypeOf<CarriesGhost>().toBeNever();
  });
  it("showing a ghost writes nothing to the sync room", async () => {
    const writes: AiWrite[] = [];
    const canvas = new SyncRoomCanvas({ applyAi: async (w) => { writes.push(...w); return { applied: [], skipped: [] }; } });
    const h = makeSession({ canvas });
    h.verifier.setDown(true);
    await say(h.session, h.clock, FBD);
    await canvas.flush();
    expect(h.session.currentGhost()).not.toBeNull();
    expect(writes).toHaveLength(0);
  });
});
