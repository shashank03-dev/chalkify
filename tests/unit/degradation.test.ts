import { describe, expect, it } from "vitest";
import { GATE } from "@/config/gate";
import { RulesLlmProvider } from "@/ai/llm/rules";
import type { LlmProvider } from "@/ai/llm/provider";
import { Outbox, MemorySink } from "@/ai/outbox";
import { ManualClock, PipelineBus } from "@/ai/pipeline";
import { ServiceHealth } from "@/ai/health";
import { MAP, makeSession, say } from "../helpers/fixtures";

const FBD = "let's draw the free body diagram with gravity and normal force on the block";

describe("degradation matrix (spec 8)", () => {
  it("ASR down: listening off with a badge; D works on typed text; board usable", async () => {
    const h = makeSession({ asr: null });
    await h.session.start();
    expect(h.session.health.get("asr")).toBe("down");
    expect(h.session.health.listening()).toBe(false);
    expect(h.events.some((e) => e.type === "service_status" && e.service === "asr" && e.status === "down")).toBe(true);
    expect((await h.session.drawWhatISaid("free body diagram with normal force")).status).toBe("committed");
    expect(h.canvas.shapes.size).toBe(1);
  });

  it("LLM down: only cached, topic-matched components are offered, as ghosts", async () => {
    const h = makeSession();
    h.llm.fail = "error";
    await say(h.session, h.clock, FBD);
    expect(h.session.health.get("llm")).toBe("down");
    expect(h.canvas.shapes.size).toBe(0);
    const g = h.session.currentGhost();
    expect(g?.action).toMatchObject({ type: "create", ref: { component: "cmp_free_body_block" } });
    // A node without a cached component offers nothing while the LLM is down (no freeform).
    h.session.dismiss();
    h.clock.advance(GATE.cooldownMs);
    await say(h.session, h.clock, "let's draw the inclined plane with the slope angle");
    expect(h.session.currentGhost()?.kind ?? "none").not.toBe("library_miss");
    expect(h.canvas.shapes.size).toBe(0);
  });

  it("LLM timeout degrades to the rules gate without blocking", async () => {
    const h = makeSession();
    h.llm.fail = "hang";
    await say(h.session, h.clock, FBD);
    expect(h.session.health.get("llm")).toBe("degraded");
    expect(h.session.currentGhost()).not.toBeNull();
  }, 10_000);

  it("voice verifier down: ghost-only, nothing auto-commits", async () => {
    const h = makeSession();
    h.verifier.setDown(true);
    await h.session.start();
    expect(h.session.health.get("voice")).toBe("down");
    await say(h.session, h.clock, FBD);
    expect(h.canvas.shapes.size).toBe(0);
    expect(h.session.currentGhost()).not.toBeNull();
    h.session.accept();
    expect(h.canvas.shapes.size).toBe(1);
  });

  it("Supabase down: the class continues and rows are written once it recovers", async () => {
    const clock = new ManualClock(0);
    const bus = new PipelineBus();
    const health = new ServiceHealth(bus);
    const sink = new MemorySink();
    const ob = new Outbox(sink, health, clock);
    sink.failing = true;
    ob.write("ai_actions", { id: "a" });
    ob.write("ai_actions", { id: "a" }); // de-duplicated
    ob.write("ai_actions", { id: "b" });
    await ob.flush();
    expect(health.get("supabase")).toBe("down");
    expect(ob.size()).toBe(2);
    sink.failing = false;
    clock.advance(1000);
    await new Promise((r) => setTimeout(r, 0));
    await ob.flush();
    expect(sink.rows.map((r) => r.row.id)).toEqual(["a", "b"]);
    expect(health.get("supabase")).toBe("ok");
    ob.dispose();
  });

  it("outbox caps its queue so memory stays bounded", async () => {
    const sink = new MemorySink();
    sink.failing = true;
    const clock = new ManualClock(0);
    const ob = new Outbox(sink, new ServiceHealth(new PipelineBus()), clock, 3);
    for (const id of ["1", "2", "3", "4"]) ob.write("t", { id });
    expect(ob.size()).toBe(3);
    ob.dispose();
  });

  it("sync down: local-first, AI paused until the network returns", async () => {
    const h = makeSession();
    h.session.setOnline(false);
    expect(h.session.health.get("sync")).toBe("down");
    expect(h.session.aiPaused).toBe(true);
    h.session.setOnline(true);
    expect(h.session.health.get("sync")).toBe("ok");
  });

  it("status changes emit once per transition", () => {
    const bus = new PipelineBus();
    const seen: string[] = [];
    bus.onType("service_status", (e) => seen.push(`${e.service}:${e.status}`));
    const hh = new ServiceHealth(bus);
    hh.set("llm", "down");
    hh.set("llm", "down");
    hh.set("llm", "ok");
    expect(seen).toEqual(["llm:down", "llm:ok"]);
    expect(hh.all().llm).toBe("ok");
  });
});

describe("multi-shape AI actions undo atomically", () => {
  it("annotate creates a note plus connector; Z removes both in one step", async () => {
    const rules = new RulesLlmProvider(MAP);
    let target: string | null = null;
    const annotating: LlmProvider = {
      name: "annot",
      gate: async (req) => {
        if (!target) return rules.gate(req);
        return { text: JSON.stringify({ action: "annotate", target_node: "n_fbd", target_shape_id: target, confidence: 0.95, new_content: { terms: ["friction"], claims: [], angle: null } }), usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 } };
      },
      planFreeform: rules.planFreeform.bind(rules),
    };
    const h = makeSession({ llm: annotating });
    await say(h.session, h.clock, FBD);
    target = [...h.canvas.shapes.keys()][0]!;
    h.clock.advance(GATE.cooldownMs);
    await say(h.session, h.clock, "label friction on the block here, it points left");
    expect(h.canvas.shapes.size).toBe(3); // diagram + annotation + connector
    h.session.undo();
    expect(h.canvas.shapes.size).toBe(1);
  });
});

describe("library miss", () => {
  it("a node with no cached component becomes a freeform ghost, never a direct commit", async () => {
    const h = makeSession();
    await say(h.session, h.clock, "let's draw the inclined plane with the slope angle and its component");
    expect(h.canvas.shapes.size).toBe(0);
    expect(h.session.currentGhost()?.kind).toBe("library_miss");
    h.session.accept();
    expect(h.canvas.shapes.size).toBe(1);
  });
});

describe("gate logging and usage", () => {
  it("emits one gate event per processed segment and logs ghosts shown on finals", async () => {
    const h = makeSession();
    h.verifier.setDown(true);
    await say(h.session, h.clock, FBD);
    const gates = h.events.filter((e) => e.type === "gate");
    expect(gates).toHaveLength(2); // partial + final, once each
    await h.outbox.flush();
    expect(h.sink.rows.some((r) => r.table === "ai_actions" && (r.row.meta as { stage?: string }).stage === "ghost_shown")).toBe(true);
  });
  it("writes batched LLM token usage to usage_events at checkpoints", async () => {
    const h = makeSession();
    await h.session.start();
    await say(h.session, h.clock, FBD);
    h.clock.advance(GATE.checkpointEveryMs + 1);
    await h.outbox.flush();
    const usage = h.sink.rows.filter((r) => r.table === "usage_events").map((r) => r.row.kind);
    expect(usage).toEqual(expect.arrayContaining(["llm_input_tokens", "llm_output_tokens"]));
    h.session.stop();
  });
});
