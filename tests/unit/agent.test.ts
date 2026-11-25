import { describe, expect, it, vi } from "vitest";
import { agentPrompt, agentTools, agentUserPrompt, type FunctionDeclaration } from "@/board/tools";
import { AGENT_GENERATION, askAgent } from "@/server/agent";
import { doodleCatalog } from "@/library/doodles";
import { ICONS } from "@/library/icons";

const LANE = { key: "KEY1", model: "gemini-x" };
const CTX = { recent: "Draw a circle.", fresh: "Draw a circle.", board: [] };
const answer = (parts: unknown[], finishReason = "STOP") => new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts }, finishReason }] }), { status: 200 });
const fc = (name: string, args: unknown, extra: Record<string, unknown> = {}) => ({ functionCall: { name, args, ...extra }, ...("sig" in extra ? {} : {}) });
const signal = () => new AbortController().signal;

/** Every schema node, depth first. */
function nodes(s: FunctionDeclaration["parameters"], out: FunctionDeclaration["parameters"][] = []) {
  out.push(s);
  for (const p of Object.values(s.properties ?? {})) nodes(p, out);
  if (s.items) nodes(s.items, out);
  return out;
}

describe("board tools", () => {
  it("13 tools, analyze first, every one with a description and an OBJECT schema whose required keys exist", () => {
    const t = agentTools();
    expect(t.map((x) => x.name)).toEqual(["analyze", "nothing", "draw_shape", "draw_picture", "draw_diagram", "write", "draw_component", "add_to", "connect", "change", "animate", "camera", "erase"]);
    for (const x of t) {
      expect(x.description.length).toBeGreaterThan(10);
      expect(x.parameters.type).toBe("OBJECT");
      for (const r of x.parameters.required ?? []) expect(x.parameters.properties).toHaveProperty(r);
    }
    expect(agentTools()).toBe(t); // built once: identical declarations on every call, so they can be cached
  });

  it("no long enums: Gemini refuses schemas with that much branching (seen live with ~100 picture ids)", () => {
    for (const x of agentTools()) for (const n of nodes(x.parameters)) expect(n.enum?.length ?? 0).toBeLessThanOrEqual(12);
  });

  it("the prompt lists every doodle, icon and library id, and the rules that matter", () => {
    const p = agentPrompt();
    for (const d of doodleCatalog()) expect(p).toContain(`${d.id}: `);
    for (const i of ICONS) expect(p).toContain(`${i.id} (`);
    expect(p).toContain("cmp_binary_tree");
    for (const rule of ["NEVER INVENT", "BUILD UP, DON'T SCATTER", "ONE PICTURE, NOT TWO", "FRESH UNFINISHED", "analyze on its own does nothing"]) expect(p).toContain(rule);
    expect(agentPrompt()).toBe(p);
  });

  it("the user prompt shows the board as refs with parts and marks half sentences", () => {
    const u = agentUserPrompt({ recent: "r", fresh: "f", unfinished: true, board: [{ id: "a", kind: "note", title: "Forces", heading: true }, { id: "b", kind: "diagram", title: "Flow", parts: [{ id: "u", label: "user" }], inView: false }] });
    expect(u).toBe('BOARD:\n- s1 heading: Forces\n- s2 diagram: Flow (newest, off screen) | parts: s2.u "user"\n\nRECENT:\nr\n\nFRESH (UNFINISHED: they are still mid-sentence):\nf');
    expect(agentUserPrompt(CTX)).toBe("BOARD:\n(empty)\n\nRECENT:\nDraw a circle.\n\nFRESH:\nDraw a circle.");
  });
});

describe("askAgent", () => {
  it("one turn when the model calls analyze and the actions together; tools forced, key only in a header", async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent");
      expect(url).not.toContain("KEY1");
      expect((init!.headers as Record<string, string>)["x-goog-api-key"]).toBe("KEY1");
      const body = JSON.parse(String(init!.body));
      expect(body.toolConfig).toEqual({ functionCallingConfig: { mode: "ANY" } });
      expect(body.generationConfig).toEqual(AGENT_GENERATION);
      expect(body.tools[0].functionDeclarations).toHaveLength(13);
      return answer([fc("analyze", { heard: "x", plan: "y", sure: 1 }), fc("draw_shape", { shape: "circle" }), { text: "ignored" }]);
    });
    expect(await askAgent(CTX, LANE, f as unknown as typeof fetch, signal())).toEqual({ ok: true, turns: 1, calls: [{ name: "analyze", args: { heard: "x", plan: "y", sure: 1 } }, { name: "draw_shape", args: { shape: "circle" } }] });
  });

  it("only analyze: a second turn hands its calls back and allows only the action tools", async () => {
    const first = [{ functionCall: { name: "analyze", args: { plan: "draw a circle" }, id: "c1" }, thoughtSignature: "sig" }];
    const f = vi.fn()
      .mockResolvedValueOnce(answer(first))
      .mockImplementationOnce(async (_u: string, init?: RequestInit) => {
        const body = JSON.parse(String(init!.body));
        expect(body.contents[1]).toEqual({ role: "model", parts: first }); // thought signature kept
        expect(body.contents[2].parts).toEqual([{ functionResponse: { name: "analyze", id: "c1", response: { ok: true, next: expect.stringContaining("carry out") } } }]);
        expect(body.toolConfig.functionCallingConfig.allowedFunctionNames).not.toContain("analyze");
        expect(body.toolConfig.functionCallingConfig.allowedFunctionNames).toContain("draw_shape");
        return answer([{ functionCall: { name: "draw_shape" } }]);
      });
    expect(await askAgent(CTX, LANE, f as unknown as typeof fetch, signal())).toEqual({ ok: true, turns: 2, calls: [{ name: "analyze", args: { plan: "draw a circle" } }, { name: "draw_shape", args: {} }] });
  });

  it("an analyze with no call id is answered without one; a failing second turn fails the attempt", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(answer([fc("analyze", {})]))
      .mockImplementationOnce(async (_u: string, init?: RequestInit) => {
        expect(JSON.parse(String(init!.body)).contents[2].parts[0].functionResponse).not.toHaveProperty("id");
        return new Response("{}", { status: 503 });
      });
    expect(await askAgent(CTX, LANE, f as unknown as typeof fetch, signal())).toEqual({ ok: false, kind: "busy" });
  });

  it("maps failures to the pool's terms: quota per day or minute, busy, dead, cut off, no tool call, thrown", async () => {
    const one = async (r: Response | Error) => askAgent(CTX, LANE, vi.fn(async () => { if (r instanceof Error) throw r; return r; }) as unknown as typeof fetch, signal());
    expect(await one(new Response("requests per day", { status: 429 }))).toEqual({ ok: false, kind: "quota_day" });
    expect(await one(new Response("slow down", { status: 429 }))).toEqual({ ok: false, kind: "quota_minute" });
    const unreadable = new Response("x", { status: 429 });
    vi.spyOn(unreadable, "text").mockRejectedValue(new Error("stream"));
    expect(await one(unreadable)).toEqual({ ok: false, kind: "quota_minute" });
    expect(await one(new Response("{}", { status: 500 }))).toEqual({ ok: false, kind: "busy" });
    expect(await one(new Response("{}", { status: 400 }))).toEqual({ ok: false, kind: "dead" });
    expect(await one(answer([fc("analyze", {}), fc("draw_diagram", {})], "MAX_TOKENS"))).toEqual({ ok: false, kind: "busy" });
    expect(await one(answer([{ text: "words only" }]))).toEqual({ ok: false, kind: "busy" });
    expect(await one(new Response(JSON.stringify({ candidates: [] })))).toEqual({ ok: false, kind: "busy" });
    expect(await one(new Response(JSON.stringify({ candidates: [{ content: { role: "model" } }] })))).toEqual({ ok: false, kind: "busy" });
    expect(await one(new Error("network"))).toEqual({ ok: false, kind: "busy" });
  });
});
