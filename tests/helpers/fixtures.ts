import type { OrchestratorEvent, TopicMap } from "@contracts/types";
import type { AsrOpenOptions, AsrProvider, AsrSegment } from "@/ai/asr/provider";
import { RulesLlmProvider } from "@/ai/llm/rules";
import type { GateRequest, LlmProvider } from "@/ai/llm/provider";
import { Metrics } from "@/ai/metrics";
import { MemorySink, Outbox } from "@/ai/outbox";
import { ManualClock, PipelineBus } from "@/ai/pipeline";
import { LectureSession, type SessionDeps } from "@/ai/session";
import { DemoVerifier } from "@/ai/voice/verifier";
import { GhostLayer, MemoryCanvasAdapter } from "@/canvas/adapter";

export const MAP: TopicMap = {
  lecture_id: "lec1",
  subject: "physics",
  grade: 9,
  nodes: [
    {
      id: "n_fbd", title: "Free body diagram", keyterms: ["free body diagram", "normal force", "gravity", "friction"],
      prerequisites: [], formula: "F = ma", diagram_type: "free_body",
      candidate: { component: "cmp_free_body_block", version: "1.0.0", params: { forces: ["gravity", "normal"] } }, definition: null,
    },
    {
      id: "n_newton2", title: "Newton's second law", keyterms: ["newton's second law", "acceleration", "net force", "mass"],
      prerequisites: ["n_fbd"], formula: "F = ma", diagram_type: "equation",
      candidate: { component: "cmp_formula_card", version: "1.0.0", params: { tex: "F = ma" } }, definition: null,
    },
    {
      id: "n_incline", title: "Inclined plane", keyterms: ["inclined plane", "slope", "angle", "component"],
      prerequisites: ["n_fbd"], formula: null, diagram_type: "incline", candidate: null, definition: null,
    },
  ],
};

export class FakeAsr implements AsrProvider {
  readonly name = "fake";
  isOpen = false;
  opens = 0;
  closes = 0;
  sent = 0;
  opts: AsrOpenOptions | null = null;
  async open(o: AsrOpenOptions) {
    this.opts = o;
    this.isOpen = true;
    this.opens++;
    o.onStatus("ok");
  }
  send() {
    this.sent++;
  }
  close() {
    if (this.isOpen) this.closes++;
    this.isOpen = false;
  }
}

export class SpyLlm implements LlmProvider {
  readonly name = "spy";
  calls: GateRequest[] = [];
  fail: "none" | "error" | "hang" = "none";
  constructor(private readonly inner: LlmProvider) {}
  async gate(req: GateRequest) {
    this.calls.push(req);
    if (this.fail === "error") throw new Error("llm down");
    if (this.fail === "hang") return new Promise<never>(() => undefined);
    return this.inner.gate(req);
  }
  planFreeform(req: Parameters<LlmProvider["planFreeform"]>[0]) {
    if (this.fail !== "none") return Promise.reject(new Error("llm down"));
    return this.inner.planFreeform(req);
  }
}

export function makeSession(over: Partial<SessionDeps> = {}) {
  const clock = new ManualClock(1_000_000);
  const bus = new PipelineBus();
  const events: OrchestratorEvent[] = [];
  bus.on((e) => events.push(e));
  const canvas = new MemoryCanvasAdapter();
  const ghosts = new GhostLayer();
  const asr = new FakeAsr();
  const rules = new RulesLlmProvider(MAP);
  const llm = new SpyLlm(rules);
  const verifier = new DemoVerifier("t1");
  const sink = new MemorySink();
  const metrics = new Metrics();
  metrics.attach(bus);
  const deps: SessionDeps = {
    lectureId: "lec1", orgId: "org1", topicMap: MAP, clock, bus, asr, llm, rules, verifier, canvas, ghosts,
    presenterId: "t1", metrics, ...over,
  };
  const session = new LectureSession(deps);
  // The outbox reports DB health through the session's ServiceHealth; deps is read lazily.
  const outbox = over.outbox ?? new Outbox(sink, session.health, clock);
  deps.outbox = outbox;
  return { session, clock, bus, events, canvas, ghosts, asr, llm, verifier, sink, metrics, outbox, deps };
}

let t = 0;
/** Feeds one utterance as a partial then (optionally) a final, 2 s long. */
export async function say(
  s: LectureSession, clock: ManualClock, text: string,
  o: { final?: boolean; voice?: number | null; speaker?: string | null; language?: string; confidence?: number; overlap?: boolean; durationMs?: number; partialFirst?: boolean } = {},
) {
  const dur = o.durationMs ?? 2000;
  t += dur + 500;
  const base: AsrSegment = {
    text, isFinal: false, start: t, end: t + dur, confidence: o.confidence ?? 0.95, language: o.language ?? "en",
    demo: { speakerId: o.speaker === undefined ? "t1" : o.speaker, voice: o.voice === undefined ? 0.95 : o.voice, overlap: o.overlap },
  };
  if (o.partialFirst !== false) {
    await s.onAsrSegment(base);
    await s.idle();
  }
  if (o.final !== false) {
    clock.advance(10);
    await s.onAsrSegment({ ...base, isFinal: true });
    await s.idle();
  }
}
