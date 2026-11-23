import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ghost, OrchestratorEvent } from "@contracts/types";
import { RemoteSession } from "@/ai/remote";
import { Metrics, percentile } from "@/ai/metrics";
import { ManualClock, PipelineBus, newId, uuid } from "@/ai/pipeline";

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = 0;
  binaryType = "";
  sent: (string | ArrayBuffer)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.last = this;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(d: string | ArrayBuffer) {
    this.sent.push(d);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  server(m: unknown) {
    this.onmessage?.({ data: typeof m === "string" ? m : JSON.stringify(m) });
  }
}

const ghost: Ghost = { id: "g1", action: { type: "create", shape_id: "s", ref: null, segment_id: "x" }, confidence: 0.7, candidates: [{ node_id: "a", score: 0.7 }], created_at: 0, kind: "normal" };

describe("RemoteSession (teacher <-> orchestrator)", () => {
  beforeEach(() => vi.stubGlobal("WebSocket", FakeSocket));
  afterEach(() => vi.unstubAllGlobals());

  it("relays events, tracks the ghost and sends controls", async () => {
    const bus = new PipelineBus();
    const seen: OrchestratorEvent["type"][] = [];
    bus.on((e) => seen.push(e.type));
    const r = new RemoteSession(() => "wss://o/lecture/1", bus);
    const restored: string[] = [];
    r.onRestore = (s) => restored.push(s);
    expect(r.accept()).toBe(false);
    r.connect();
    const ws = FakeSocket.last!;
    expect(r.undo()).toBe(false); // not open yet
    ws.open();
    ws.server({ type: "event", event: { type: "ghost", ghost } });
    expect(r.currentGhost()?.id).toBe("g1");
    expect(r.pickAlternative(5)).toBe(false);
    expect(r.accept()).toBe(true);
    ws.server({ type: "event", event: { type: "ghost", ghost } });
    expect(r.dismiss()).toBe(true);
    ws.server({ type: "event", event: { type: "ghost", ghost } });
    expect(r.pickAlternative(1)).toBe(true);
    ws.server({ type: "event", event: { type: "commit", action: ghost.action, ai_action_id: "a" } });
    expect(r.undo()).toBe(true);
    expect(r.toggleMute()).toBe(true);
    ws.server({ type: "muted", muted: false });
    expect(r.toggleMute()).toBe(true);
    r.setPresenter("u1");
    r.setOnline(false);
    r.sendCursor(1, 2);
    r.sendAudio(new ArrayBuffer(4));
    ws.server({ type: "restored", status: "reset" });
    ws.server("not json");
    ws.onmessage?.({ data: new ArrayBuffer(1) });
    const draw = r.drawWhatISaid("x");
    ws.server({ type: "draw_result", result: { status: "committed" } });
    expect(await draw).toEqual({ status: "committed" });
    expect(restored).toEqual(["reset"]);
    expect(seen).toContain("commit");
    expect(ws.sent.filter((s) => typeof s === "string").map((s) => JSON.parse(s as string).type)).toEqual(
      ["accept", "dismiss", "pick", "undo", "mute", "mute", "presenter", "online", "cursor", "draw"],
    );
    expect(ws.sent.some((s) => s instanceof ArrayBuffer)).toBe(true);
    r.close();
  });

  it("a dropped socket shows listening and AI as down and reconnects with backoff", async () => {
    vi.useFakeTimers();
    const bus = new PipelineBus();
    const st: string[] = [];
    bus.onType("service_status", (e) => st.push(`${e.service}:${e.status}`));
    const r = new RemoteSession(() => "wss://o", bus);
    r.connect();
    const first = FakeSocket.last!;
    first.open();
    first.close();
    expect(st).toEqual(["asr:down", "llm:down"]);
    vi.advanceTimersByTime(600);
    expect(FakeSocket.last).not.toBe(first);
    expect(await r.drawWhatISaid()).toEqual({ status: "ignored" }); // not connected
    FakeSocket.last!.open();
    const pending = r.drawWhatISaid();
    vi.advanceTimersByTime(5001);
    expect(await pending).toEqual({ status: "ignored" }); // orchestrator never answered
    r.close();
    vi.useRealTimers();
  });
});

describe("metrics", () => {
  it("percentiles and sample handling", () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([5, 1, 3], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4], 95)).toBe(4);
    const m = new Metrics();
    const bus = new PipelineBus();
    const off = m.attach(bus);
    let changes = 0;
    const unsub = m.subscribe(() => changes++);
    bus.emit({ type: "latency", stage: "gate", ms: 120 });
    m.recordFirstStroke(-1); // ignored
    m.recordFirstStroke(Number.NaN); // ignored
    for (let i = 0; i < 510; i++) m.recordCachedComponent(1);
    m.addUsage({ asrMinutes: 2 });
    expect(m.snapshot().stages.gate).toEqual([120]);
    expect(m.snapshot().cachedComponentMs).toHaveLength(500);
    expect(m.snapshot().usage.asrMinutes).toBe(2);
    expect(changes).toBeGreaterThan(0);
    off();
    unsub();
  });
  it("ids and the manual clock", () => {
    expect(newId("x")).toMatch(/^x_/);
    expect(uuid()).toMatch(/^[0-9a-f-]{36}$/);
    const c = new ManualClock(0);
    const fired: number[] = [];
    const h = c.setTimeout(() => fired.push(1), 10);
    c.setTimeout(() => fired.push(2), 20);
    c.clearTimeout(h);
    c.advance(25);
    expect(fired).toEqual([2]);
    expect(c.now()).toBe(25);
  });
});
