import { describe, expect, it, vi } from "vitest";
import { agentPrompt, agentTools, agentUserPrompt, paramsLine, type FunctionDeclaration } from "@/board/tools";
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
  it("15 tools, analyze first, every one with a description and an OBJECT schema whose required keys exist", () => {
    const t = agentTools();
    expect(t.map((x) => x.name)).toEqual(["analyze", "nothing", "draw_shape", "draw_picture", "draw_diagram", "write", "draw_sketch", "draw_component", "add_to", "connect", "change", "annotate", "animate", "camera", "erase"]);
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
    for (const rule of ["NEVER INVENT", "BUILD UP, DON'T SCATTER", "ONE PICTURE, NOT TWO", "FRESH UNFINISHED", "analyze on its own does nothing", "can be changed or erased on its own", "Never erase a whole drawing when they asked to remove one part of it", "You run Chalkify", "A TOPIC ANNOUNCED", "THEIR OWN PRODUCT", "DRAW ONLY WHAT IS NEW", "the icon shows the thing itself", "A cycle closes its loop", "EXAMPLES"]) expect(p).toContain(rule);
    // Every icon and tool used in the examples is real, so the examples never teach a wrong id.
    const ex = p.slice(p.indexOf("EXAMPLES"), p.indexOf("LIBRARY ("));
    for (const [, icon] of ex.matchAll(/icon:"([a-z-]+)"/g)) expect(ICONS.map((i) => i.id), icon).toContain(icon);
    for (const [, tool] of ex.matchAll(/^([a-z_]+)\{/gm)) expect(agentTools().map((t) => t.name), tool).toContain(tool);
    // Component params are short types, not raw JSON schema.
    expect(p).not.toContain("$schema");
    expect(p).toContain("cmp_free_body_block: ");
    expect(agentPrompt()).toBe(p);
  });

  it("params are written as short types with defaults", () => {
    expect(paramsLine({ type: "object", properties: { n: { type: "integer", default: 3 }, mode: { type: "string", enum: ["a", "b"] }, pts: { type: "array", items: { type: "object", properties: { v: { type: "number" }, l: { type: "string" } }, required: ["v"] } }, pair: { type: "array", prefixItems: [{ type: "string" }, { type: "boolean" }] }, any: {}, list: { type: "array" } } })).toBe('n:int=3, mode:"a"|"b", pts:[{v:number, l?:string}], pair:[string, boolean], any:any, list:[any]');
    expect(paramsLine({ type: "object", properties: { o: { type: "object" } } })).toBe("o:{}");
    expect(paramsLine({ type: "object" })).toBe("none");
  });

  it("topic notes go before the board, marked as reference only", () => {
    const u = agentUserPrompt({ ...CTX, notes: "Water: Sun [sun], Sea [sea]" });
    expect(u.startsWith("TOPIC NOTES (looked up on the web when the topic was announced; reference only")).toBe(true);
    expect(u).toContain("Never draw anything from here before FRESH says it):\nWater: Sun [sun], Sea [sea]\n\nBOARD:");
  });

  it("speech from earlier in the session goes first, as EARLIER", () => {
    expect(agentUserPrompt({ ...CTX, earlier: "Today we learn the water cycle." })).toBe("EARLIER (said before RECENT, this session):\nToday we learn the water cycle.\n\nBOARD:\n(empty)\n\nRECENT:\nDraw a circle.\n\nFRESH:\nDraw a circle.");
  });

  it("the user prompt shows the board as refs with parts and marks half sentences", () => {
    const u = agentUserPrompt({ recent: "r", fresh: "f", unfinished: true, board: [{ id: "a", kind: "note", title: "Forces", heading: true }, { id: "b", kind: "diagram", title: "Flow", parts: [{ id: "u", label: "user" }], inView: false }] });
    expect(u).toBe('BOARD:\n- s1 heading: Forces\n- s2 diagram: Flow (newest, off screen) | parts: s2.u "user"\n\nRECENT:\nr\n\nFRESH (UNFINISHED: they are still mid-sentence):\nf');
    expect(agentUserPrompt(CTX)).toBe("BOARD:\n(empty)\n\nRECENT:\nDraw a circle.\n\nFRESH:\nDraw a circle.");
  });
  it("the board's name in FRESH is marked as a likely order, with the half-sentence mark when both apply", () => {
    expect(agentUserPrompt({ ...CTX, fresh: "Chalkify, zoom in" })).toContain('FRESH (they said "Chalkify": if it is said to you, it is an order):\nChalkify, zoom in');
    expect(agentUserPrompt({ ...CTX, fresh: "chalkify draw the", unfinished: true })).toContain('FRESH (UNFINISHED: they are still mid-sentence; they said "Chalkify"');
  });
  it("analyze asks who FRESH is said to, and the prompt explains the three listeners", () => {
    const a = agentTools().find((t) => t.name === "analyze")!;
    expect(a.parameters.required).toContain("to");
    expect(a.parameters.properties!.to!.enum).toEqual(["board", "teaching", "people"]);
    expect(agentPrompt()).toContain("WHO THEY ARE TALKING TO");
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
      expect(body.tools[0].functionDeclarations).toHaveLength(15);
      expect(body.systemInstruction.parts).toEqual([{ text: agentPrompt() }]); // no pack: the shared prompt alone, unchanged
      return answer([fc("analyze", { heard: "x", plan: "y", sure: 1 }), fc("draw_shape", { shape: "circle" }), { text: "ignored" }]);
    });
    expect(await askAgent(CTX, LANE, f as unknown as typeof fetch, signal())).toEqual({ ok: true, turns: 1, calls: [{ name: "analyze", args: { heard: "x", plan: "y", sure: 1 } }, { name: "draw_shape", args: { shape: "circle" } }] });
  });

  it("a Demo Pack's brief goes after the shared prompt, on both turns", async () => {
    const seen: unknown[] = [];
    const f = vi.fn(async (_u: string, init?: RequestInit) => {
      seen.push(JSON.parse(String(init!.body)).systemInstruction.parts);
      return seen.length === 1 ? answer([fc("analyze", { plan: "p" })]) : answer([fc("nothing", { why: "w" })]);
    });
    expect(await askAgent(CTX, LANE, f as unknown as typeof fetch, signal(), undefined, "DEMO BRIEF: x")).toMatchObject({ ok: true, turns: 2 });
    expect(seen).toEqual([[{ text: agentPrompt() }, { text: "DEMO BRIEF: x" }], [{ text: agentPrompt() }, { text: "DEMO BRIEF: x" }]]);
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

  it("only analyze, said to the room: no second turn (the plan check would drop its actions), unless the board is named", async () => {
    const people = answer([fc("analyze", { to: "people", plan: "a question to the class" })]);
    const f = vi.fn().mockResolvedValueOnce(people);
    const ctx = { recent: "Rahul, what comes next?", fresh: "Rahul, what comes next?", board: [] };
    expect(await askAgent(ctx, LANE, f as unknown as typeof fetch, signal())).toEqual({ ok: true, turns: 1, calls: [{ name: "analyze", args: { to: "people", plan: "a question to the class" } }] });
    expect(f).toHaveBeenCalledTimes(1);
    // The board's name makes it an order (byAddressee keeps the actions), so the second turn still runs.
    const g = vi.fn().mockResolvedValueOnce(answer([fc("analyze", { to: "people", plan: "p" })])).mockResolvedValueOnce(answer([fc("draw_shape", { shape: "circle" })]));
    const named = { recent: "Chalkify, draw a circle for the class.", fresh: "Chalkify, draw a circle for the class.", board: [] };
    expect(await askAgent(named, LANE, g as unknown as typeof fetch, signal())).toMatchObject({ ok: true, turns: 2 });
    // Said while teaching: still asked for the actions.
    const h = vi.fn().mockResolvedValueOnce(answer([fc("analyze", { to: "teaching", plan: "p" })])).mockResolvedValueOnce(answer([fc("nothing", { why: "w" })]));
    expect(await askAgent(CTX, LANE, h as unknown as typeof fetch, signal())).toMatchObject({ ok: true, turns: 2 });
  });

  it("a heading alone when the plan also names a picture: a second turn asks for the rest, and a repeated heading is dropped", async () => {
    const heading = fc("write", { style: "heading", text: "The water cycle" });
    const first = [fc("analyze", { plan: "heading, then draw the water cycle doodle", sure: 0.9 }), heading];
    const f = vi.fn()
      .mockResolvedValueOnce(answer(first))
      .mockImplementationOnce(async (_u: string, init?: RequestInit) => {
        const body = JSON.parse(String(init!.body));
        expect(body.contents[2].parts.map((p: { functionResponse: { response: { next: string } } }) => p.functionResponse.response.next)).toEqual([expect.stringContaining("heading is written"), expect.stringContaining("heading is written")]);
        return answer([heading, fc("draw_picture", { picture: "water-cycle" })]);
      });
    const second = vi.fn();
    expect(await askAgent(CTX, LANE, f as unknown as typeof fetch, signal(), second)).toEqual({ ok: true, turns: 2, calls: [{ name: "analyze", args: { plan: "heading, then draw the water cycle doodle", sure: 0.9 } }, { name: "write", args: { style: "heading", text: "The water cycle" } }, { name: "draw_picture", args: { picture: "water-cycle" } }] });
    expect(second).toHaveBeenCalledTimes(1);
    // Their own product: the plan is the heading alone, so one turn is the whole answer.
    const g = vi.fn().mockResolvedValueOnce(answer([fc("analyze", { plan: "heading only: their own app" }), heading]));
    expect(await askAgent(CTX, LANE, g as unknown as typeof fetch, signal())).toMatchObject({ ok: true, turns: 1 });
    // A heading with something else already drawn is complete too, and so is an analyze without a plan.
    const h = vi.fn().mockResolvedValueOnce(answer([fc("analyze", { plan: "draw it" }), heading, fc("draw_shape", { shape: "circle" })])).mockResolvedValueOnce(answer([fc("analyze", {}), fc("write", { style: "note", text: "x" })]));
    expect(await askAgent(CTX, LANE, h as unknown as typeof fetch, signal())).toMatchObject({ turns: 1 });
    expect(await askAgent(CTX, LANE, h as unknown as typeof fetch, signal())).toMatchObject({ turns: 1 });
  });

  it("one drawing with a ref when the plan puts something inside it: a second turn asks for the rest", async () => {
    const circle = fc("draw_shape", { ref: "c", shape: "circle" });
    const square = fc("draw_shape", { shape: "square", at: { relation: "inside", of: "c" } });
    const f = vi.fn()
      .mockResolvedValueOnce(answer([fc("analyze", { plan: "the circle, then the square inside it" }), circle]))
      .mockImplementationOnce(async (_u: string, init?: RequestInit) => {
        const body = JSON.parse(String(init!.body));
        expect(body.contents[2].parts[1].functionResponse.response.next).toContain("first drawing is made");
        return answer([square]);
      });
    expect(await askAgent(CTX, LANE, f as unknown as typeof fetch, signal())).toEqual({ ok: true, turns: 2, calls: [{ name: "analyze", args: { plan: "the circle, then the square inside it" } }, { name: "draw_shape", args: { ref: "c", shape: "circle" } }, { name: "draw_shape", args: { shape: "square", at: { relation: "inside", of: "c" } } }] });
    // No ref, a plan with nothing inside, or not a drawing: one turn.
    const g = vi.fn()
      .mockResolvedValueOnce(answer([fc("analyze", { plan: "a circle with a dot inside" }), fc("draw_shape", { shape: "circle" })]))
      .mockResolvedValueOnce(answer([fc("analyze", { plan: "a circle" }), circle]))
      .mockResolvedValueOnce(answer([fc("analyze", { plan: "move it inside" }), fc("change", { target: "s1", ref: "c" })]))
      .mockResolvedValueOnce(answer([circle]));
    for (let i = 0; i < 4; i++) expect(await askAgent(CTX, LANE, g as unknown as typeof fetch, signal())).toMatchObject({ ok: true, turns: 1 });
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
