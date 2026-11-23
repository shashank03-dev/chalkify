import { describe, expect, it } from "vitest";
import { DemoAsr } from "@/ai/asr/demo";
import { DEMO_SCRIPT, DEMO_TOPIC_MAP } from "@/ai/asr/demoScript";
import { RulesLlmProvider } from "@/ai/llm/rules";
import { Metrics } from "@/ai/metrics";
import { ManualClock, PipelineBus } from "@/ai/pipeline";
import { LectureSession } from "@/ai/session";
import { DemoVerifier } from "@/ai/voice/verifier";
import { GhostLayer, MemoryCanvasAdapter } from "@/canvas/adapter";

async function runDemo() {
  const clock = new ManualClock(0);
  const bus = new PipelineBus();
  const canvas = new MemoryCanvasAdapter();
  const metrics = new Metrics();
  metrics.attach(bus);
  const asr = new DemoAsr(DEMO_SCRIPT, clock, 0);
  const rules = new RulesLlmProvider(DEMO_TOPIC_MAP);
  const session = new LectureSession({
    lectureId: "demo", orgId: "demo", topicMap: DEMO_TOPIC_MAP, clock, bus, asr, llm: rules, rules,
    verifier: new DemoVerifier("teacher"), canvas, ghosts: new GhostLayer(), presenterId: "teacher", metrics,
  });
  await session.start();
  const total = asr.play();
  for (let t = 0; t < total + 100; t += 100) {
    clock.advance(100);
    await session.idle();
  }
  return { session, canvas, metrics, asr };
}

describe("/demo scripted lecture through the real pipeline", () => {
  it("draws the taught nodes, updates on repetition, ignores jokes, students and code-mixed speech", async () => {
    const { canvas, metrics, session } = await runDemo();
    const nodes = [...canvas.shapes.values()].map((s) => s.nodeId);
    expect(nodes).toContain("fbd");
    expect(nodes).toContain("newton2");
    expect(nodes).toContain("newton3");
    expect(nodes.filter((n) => n === "fbd")).toHaveLength(1); // repetition became an update
    const fbd = [...canvas.shapes.values()].find((s) => s.nodeId === "fbd")!;
    expect(fbd.props.add_terms).toEqual(expect.arrayContaining(["friction"]));
    expect(session.drift.length).toBeGreaterThan(0); // canteen aside logged as drift
    const snap = metrics.snapshot();
    expect(snap.firstStrokeMs.length).toBeGreaterThan(0);
    expect(snap.cachedComponentMs.length).toBeGreaterThan(0);
    expect(Math.max(...snap.cachedComponentMs)).toBeLessThan(50);
  });
  it("stop() cancels the remaining lines", async () => {
    const clock = new ManualClock(0);
    const asr = new DemoAsr(DEMO_SCRIPT, clock, 0);
    const seen: string[] = [];
    await asr.open({ keyterms: [], endpointingMs: 300, onSegment: (s) => seen.push(s.text), onStatus: () => undefined });
    asr.play();
    clock.advance(5000);
    const n = seen.length;
    asr.stop();
    clock.advance(60_000);
    expect(seen.length).toBe(n);
    asr.send();
  });
});

describe("demo replay after idle", () => {
  it("Play works even after the idle timer closed the scripted ASR", async () => {
    const clock = new ManualClock(0);
    const bus = new PipelineBus();
    const canvas = new MemoryCanvasAdapter();
    const asr = new DemoAsr(DEMO_SCRIPT, clock, 0);
    const rules = new RulesLlmProvider(DEMO_TOPIC_MAP);
    const session = new LectureSession({
      lectureId: "demo", orgId: "demo", topicMap: DEMO_TOPIC_MAP, clock, bus, asr, llm: rules, rules,
      verifier: new DemoVerifier("teacher"), canvas, ghosts: new GhostLayer(), presenterId: "teacher",
    });
    await session.start();
    clock.advance(45_000); // teacher reads the intro before pressing Play
    expect(asr.isOpen).toBe(false);
    const total = asr.play();
    for (let t = 0; t < total + 100; t += 100) {
      clock.advance(100);
      await session.idle();
    }
    expect(canvas.shapes.size).toBeGreaterThan(0);
  });
});
