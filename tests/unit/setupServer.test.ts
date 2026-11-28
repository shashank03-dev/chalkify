// The demo setup's routes (spec section 6): analysis, feedback edits, the inline pack check, and decide with an
// inline pack. The model is a recorded Gemini answer; search is SearXNG answered by the test.
import { describe, expect, it, vi } from "vitest";
import { RateLimiter } from "@/server/guard";
import { Pool, lanesFromEnv } from "@/server/pool";
import { askOne, inlinePackHandler, packLook, reviseHandler, SETUP } from "@/server/setup";
import { decideHandler } from "@/server/handlers";
import { DEMO, DRAFT_TOOL, draftToPack, packBytes, type DemoForm } from "@/setup/demo";

const req = (body: unknown, headers: Record<string, string> = {}) => new Request("http://localhost:3000/api/x", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const gemini = (calls: { name: string; args: unknown }[]) => new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: calls.map((functionCall) => ({ functionCall })) } }] }), { status: 200 });
const pool = () => new Pool(lanesFromEnv({ GEMINI_API_KEYS: "k1,k2" }));
const form: DemoForm = { product: "Chalkify", oneLiner: "A board that draws what you say", audience: "Devs", minutes: "5", script: "The browser streams audio to Deepgram, which sends text back.", url: "https://chalkify.example" };
const DRAFT = { groups: [{ id: "room", label: "In the room" }], parts: [{ id: "browser", label: "Browser", picture: "browser", group: "room", source: "script", inferred: false }, { id: "deepgram", label: "Deepgram", picture: "mic", source: "script", inferred: false }, { id: "cache", label: "Cache", picture: "database", source: "script", inferred: true }], links: [{ from: "browser", to: "deepgram", inferred: false }], topics: [{ title: "How it listens", kind: "system" }] };
const deps = (fetchFn: unknown, more: object = {}) => ({ env: {}, fetchFn: fetchFn as typeof fetch, limiter: new RateLimiter(100), pool: pool(), ...more });

describe("askOne", () => {
  it("the tool's arguments from the first lane that answers with it; a second lane when the first doesn't; null when none do", async () => {
    const answers = [gemini([{ name: "other", args: {} }]), gemini([{ name: "draft_pack", args: { ok: 1 } }])];
    const f = vi.fn(async () => answers.shift()!);
    expect(await askOne(pool(), f as never, "p", DRAFT_TOOL, 100)).toEqual({ ok: 1 });
    expect(f).toHaveBeenCalledTimes(2);
    expect(await askOne(pool(), vi.fn(async () => new Response("{}", { status: 500 })) as never, "p", DRAFT_TOOL, 100)).toBeNull();
    expect(await askOne(new Pool([]), vi.fn() as never, "p", DRAFT_TOOL, 100)).toBeNull();
  });
});

describe("POST /api/setup/revise", () => {
  const pack = draftToPack(DRAFT, form).pack;
  it("the small edits the feedback asked for, and what changed", async () => {
    const f = vi.fn(async () => gemini([{ name: "edit_pack", args: { ops: [{ op: "add_part", id: "db", label: "Database", picture: "database" }] } }]));
    const body = await (await reviseHandler(req({ pack, feedback: "add a database" }), deps(f))).json();
    expect(body.applied).toEqual(["added Database"]);
    expect(body.pack.system.parts).toHaveLength(3);
  });
  it("an edit that would break the pack is not kept: the pack as it was, and why", async () => {
    // A pack just under 24 KB: one more part takes it over.
    const full = structuredClone(pack);
    for (let i = 0; packBytes(full) < DEMO.packMax - 60; i++) full.facts.push({ id: `f${i}`, text: "x".repeat(200), source: `https://x.example/${"p".repeat(i % 2 ? 270 : 20)}`, kind: "found", approved: true }); // at most 80 facts: big ones
    while (packBytes(full) > DEMO.packMax - 60) full.facts.pop();
    // Then one fact sized to leave 50 bytes: two new parts take it over.
    const room = DEMO.packMax - 50 - packBytes(full) - JSON.stringify({ id: "fill", text: "x", source: "", kind: "found", approved: true }).length - 1;
    full.facts.push({ id: "fill", text: "x", source: "s".repeat(Math.max(1, Math.min(300, room))), kind: "found", approved: true });
    const add = { ops: [{ op: "add_part", id: "db", label: "Database server", picture: "database" }, { op: "add_part", id: "db2", label: "Second database", picture: "database" }] };
    const body = await (await reviseHandler(req({ pack: full, feedback: "add a database" }), deps(vi.fn(async () => gemini([{ name: "edit_pack", args: add }]))))).json();
    expect(body.applied).toEqual([]);
    expect(body.pack).toEqual(full);
    expect(body.problems[0]).toMatch(/24 KB/);
  });
  it("refuses a bad request or a bad pack, needs a model, says when it failed, and is guarded", async () => {
    expect((await reviseHandler(req("{bad"), deps(vi.fn()))).status).toBe(400);
    expect((await reviseHandler(req({ pack, feedback: "" }), deps(vi.fn()))).status).toBe(400);
    const bad = await reviseHandler(req({ pack: { schema: 9 }, feedback: "x" }), deps(vi.fn()));
    expect([bad.status, (await bad.json()).error]).toEqual([422, "bad_pack"]);
    expect((await reviseHandler(req({ pack, feedback: "x" }), { ...deps(vi.fn()), pool: null })).status).toBe(503);
    expect((await reviseHandler(req({ pack, feedback: "x" }), deps(vi.fn(async () => new Response("{}", { status: 400 }))))).status).toBe(502);
    expect((await reviseHandler(req({ pack, feedback: "x" }, { origin: "https://evil.example" }), deps(vi.fn()))).status).toBe(403);
  });
});

describe("POST /api/demo/pack/check and decide with an inline pack", () => {
  const pack = draftToPack(DRAFT, form).pack;
  it("a good pack gives the board its look; a bad one is refused with its problems; guarded", async () => {
    const ok = await inlinePackHandler(req({ pack }), { limiter: new RateLimiter(10) });
    expect(await ok.json()).toEqual(JSON.parse(JSON.stringify(packLook(pack))));
    expect(packLook(pack)).toMatchObject({ product: "Chalkify", topics: ["How it listens"], brand: "#3B3FD8" });
    const bad = await inlinePackHandler(req({ pack: { schema: 1 } }), { limiter: new RateLimiter(10) });
    expect([bad.status, (await bad.json()).error]).toEqual([422, "bad_pack"]);
    expect((await inlinePackHandler(req("{bad"), { limiter: new RateLimiter(10) })).status).toBe(400);
    expect((await inlinePackHandler(req(null), { limiter: new RateLimiter(10) })).status).toBe(422);
    expect((await inlinePackHandler(req({ pack }, { origin: "https://evil.example" }), { limiter: new RateLimiter(10) })).status).toBe(403);
  });
  it("decide uses an inline pack's brief when it checks out; a broken one means no brief, never a failed request", async () => {
    const prompts: string[] = [];
    const f = vi.fn(async (_u: string, init?: RequestInit) => { prompts.push(String(init?.body)); return gemini([{ name: "analyze", args: { heard: "", plan: "", sure: 0.9 } }]); });
    const d = { env: { GEMINI_API_KEY: "k" }, fetchFn: f as typeof fetch, limiter: new RateLimiter(100), pool: new Pool(lanesFromEnv({ GEMINI_API_KEY: "k" })) };
    expect((await decideHandler(req({ recent: "x", fresh: "the browser", board: [], inlinePack: pack }), d)).status).toBe(200);
    expect(prompts[0]).toContain("DEMO BRIEF");
    expect((await decideHandler(req({ recent: "x", fresh: "the browser", board: [], inlinePack: { schema: 1 } }), d)).status).toBe(200);
    expect(prompts.at(-1)).not.toContain("DEMO BRIEF");
  });
  it("a pack with no system and parts with aliases still give the board its look", () => {
    const bare = draftToPack({ topics: [] }, form).pack;
    expect(packLook(bare).names).toEqual([]);
    const aliased = draftToPack({ ...DRAFT, parts: [{ ...DRAFT.parts[0], aliases: ["the page"] }] }, form).pack;
    expect(packLook(aliased).names).toEqual([{ label: "Browser", aliases: ["the page"] }]);
  });
  it("its limits are what the spec says", () => {
    expect(SETUP.lanes).toBe(2);
  });
});
