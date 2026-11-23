import { describe, expect, it } from "vitest";
import type { TranscriptSegment } from "@contracts/types";
import { GATE } from "@/config/gate";
import { decide } from "@/ai/gate/decide";
import { stage0 } from "@/ai/gate/stage0";
import { TopicIndex, TOPIC_MATCH_MIN } from "@/ai/gate/stage1";
import { buildGateSystemPrompt, parseGate, stage2 } from "@/ai/gate/stage2";
import { correctionTail, detectCorrection, hasExplanatoryVerb, isAdminOrAnecdote } from "@/ai/gate/text";
import { cosine, embed } from "@/ai/gate/embed";
import { RulesLlmProvider } from "@/ai/llm/rules";
import { MAP, SpyLlm } from "../helpers/fixtures";

describe("decide: thresholds (spec 4.2)", () => {
  const d = (confidence: number, isFinal: boolean, ghostConfidence: number | null = null, ghostOnly = false) =>
    decide({ confidence, isFinal, ghostOnly, ghostConfidence });

  it("commits at >= 0.85 on a final", () => {
    expect(d(0.85, true).decision).toBe("commit");
    expect(d(0.99, true).decision).toBe("commit");
  });
  it("ghosts between 0.60 and 0.85", () => {
    expect(d(0.6, true).decision).toBe("ghost");
    expect(d(0.849, true).decision).toBe("ghost");
  });
  it("does nothing below 0.60", () => {
    expect(d(0.599, true).decision).toBe("ignore");
    expect(d(0, false).decision).toBe("ignore");
  });
  it("never commits on a partial, even at 0.99", () => {
    expect(d(0.99, false).decision).toBe("ghost");
  });
  it("ghost-only mode never commits", () => {
    expect(d(0.99, true, null, true).decision).toBe("ghost");
  });
  it("reads thresholds from config", () => {
    const custom = { ...GATE, commitThreshold: 0.95 };
    expect(decide({ confidence: 0.9, isFinal: true, ghostOnly: false, ghostConfidence: null }, custom).decision).toBe("ghost");
  });
});

describe("decide: hysteresis", () => {
  it("keeps a ghost when confidence drops by less than 0.15", () => {
    const out = decide({ confidence: 0.58, isFinal: false, ghostOnly: false, ghostConfidence: 0.7 });
    expect(out).toEqual({ decision: "ghost", cancelGhost: false });
  });
  it("cancels a ghost once confidence drops by 0.15 or more", () => {
    const out = decide({ confidence: 0.55, isFinal: false, ghostOnly: false, ghostConfidence: 0.7 });
    expect(out).toEqual({ decision: "ignore", cancelGhost: true });
  });
  it("boundary: exactly 0.15 drop cancels", () => {
    expect(decide({ confidence: 0.5, isFinal: true, ghostOnly: false, ghostConfidence: 0.65 }).cancelGhost).toBe(true);
  });
});

const seg = (o: Partial<TranscriptSegment> = {}): TranscriptSegment => ({
  id: "s", lecture_id: "l", speaker_id: "t1", text: "the normal force acts up", t_start: 0, t_end: 2000, is_final: true,
  voice_score: 0.9, asr_confidence: 0.95, language: "en", overlap: false, ...o,
});
const s0 = (o: Partial<Parameters<typeof stage0>[0]> = {}) =>
  stage0({ segment: seg(), now: 10_000, muted: false, aiPaused: false, presenterId: "t1", lastCommitAt: null, voiceDown: false, ...o });

describe("stage 0 rules", () => {
  it("passes a clean teacher segment", () => expect(s0()).toEqual({ pass: true, reason: "ok", ghostOnly: false }));
  it("drops segments under 1.5 s", () => expect(s0({ segment: seg({ t_end: 1499 }) }).reason).toBe("too_short"));
  it("allows short partials (the utterance is still growing)", () => expect(s0({ segment: seg({ t_end: 500, is_final: false }) }).pass).toBe(true));
  it("drops inside the 4 s cooldown after a commit", () => {
    expect(s0({ lastCommitAt: 10_000 - GATE.cooldownMs + 1 }).reason).toBe("cooldown");
    expect(s0({ lastCommitAt: 10_000 - GATE.cooldownMs }).pass).toBe(true);
  });
  it("drops failed voice checks", () => expect(s0({ segment: seg({ voice_score: 0.69 }) }).reason).toBe("voice_rejected"));
  it("drops other teachers' voices (presenter token)", () => expect(s0({ segment: seg({ speaker_id: "t2" }) }).reason).toBe("not_presenter"));
  it("skips code-mixed speech by language or low ASR confidence (edge case 5)", () => {
    expect(s0({ segment: seg({ language: "hi" }) }).reason).toBe("code_mixed");
    expect(s0({ segment: seg({ asr_confidence: 0.4 }) }).reason).toBe("code_mixed");
  });
  it("muted and paused drop everything", () => {
    expect(s0({ muted: true }).reason).toBe("muted");
    expect(s0({ aiPaused: true }).reason).toBe("paused");
  });
  it("empty text is dropped", () => expect(s0({ segment: seg({ text: "   " }) }).reason).toBe("empty"));
  it("verifier down or overlap => ghost only", () => {
    expect(s0({ voiceDown: true, segment: seg({ voice_score: null }) }).ghostOnly).toBe(true);
    expect(s0({ segment: seg({ overlap: true }) }).ghostOnly).toBe(true);
  });
});

describe("stage 1 topic match", () => {
  const idx = new TopicIndex(MAP);
  it("ranks the explained node first", () => {
    const c = idx.match("so here the normal force and gravity act on the block, the free body diagram");
    expect(c[0]!.node_id).toBe("n_fbd");
    expect(c[0]!.score).toBeGreaterThan(TOPIC_MATCH_MIN);
  });
  it("off-topic talk scores below the match threshold", () => {
    const c = idx.match("my weekend was lovely, we went to the beach");
    expect(c[0]?.score ?? 0).toBeLessThan(TOPIC_MATCH_MIN);
  });
  it("returns at most 3 candidates and finds nodes by id", () => {
    expect(idx.match("force mass acceleration slope angle normal force").length).toBeLessThanOrEqual(3);
    expect(idx.node("n_newton2")?.title).toBe("Newton's second law");
    expect(idx.node(null)).toBeNull();
  });
  it("embeddings are unit length and cosine handles zero vectors", () => {
    const v = embed("normal force");
    expect(cosine(v, v)).toBeCloseTo(1, 5);
    expect(cosine(embed(""), v)).toBe(0);
  });
});

describe("text heuristics", () => {
  it("detects corrections and their tail", () => {
    expect(detectCorrection("no wait, I mean the friction")).toBe("update");
    expect(detectCorrection("scratch that")).toBe("undo");
    expect(detectCorrection("the force acts down")).toBe("none");
    expect(correctionTail("no wait, I mean the friction force")).toBe("the friction force");
  });
  it("detects explanatory verbs and admin talk", () => {
    expect(hasExplanatoryVerb("let's draw the forces")).toBe(true);
    expect(hasExplanatoryVerb("gravity")).toBe(false);
    expect(isAdminOrAnecdote("remember to submit your homework")).toBe(true);
  });
});

describe("stage 2 LLM gate", () => {
  const input = {
    context: { transcript20s: "let's draw the free body diagram with normal force", isFinal: true, voiceScore: 0.9, lastAiElements: [], cursor: null },
    candidates: new TopicIndex(MAP).match("free body diagram normal force"),
    correction: "none" as const, explanatory: true, adminTalk: false, forced: false, onBoard: [],
  };
  it("system prompt carries every topic-map node (cached prompt)", () => {
    const p = buildGateSystemPrompt(MAP);
    for (const n of MAP.nodes) expect(p).toContain(n.id);
    expect(p).toContain('Default to action "none"');
  });
  it("parses strict JSON and rejects junk", () => {
    expect(parseGate('{"action":"draw","target_node":"n_fbd","target_shape_id":null,"confidence":0.9}')?.action).toBe("draw");
    expect(parseGate("```json\n{\"action\":\"none\",\"confidence\":0}\n```")?.action).toBe("none");
    expect(parseGate('{"action":"explode","confidence":0.9}')).toBeNull();
    expect(parseGate('{"action":"draw","confidence":7}')).toBeNull();
    expect(parseGate("not json")).toBeNull();
    expect(parseGate("{bad json}")).toBeNull();
  });
  it("returns a result with usage from the provider", async () => {
    const r = await stage2(new RulesLlmProvider(MAP), "sys", "k", input, Date.now);
    expect(r.ok && r.result.action).toBe("draw");
  });
  it("times out instead of blocking the class", async () => {
    const spy = new SpyLlm(new RulesLlmProvider(MAP));
    spy.fail = "hang";
    const r = await stage2(spy, "sys", "k", input, Date.now, 20);
    expect(r).toMatchObject({ ok: false, reason: "timeout" });
  });
  it("maps provider errors and invalid output", async () => {
    const spy = new SpyLlm(new RulesLlmProvider(MAP));
    spy.fail = "error";
    expect(await stage2(spy, "s", "k", input, Date.now)).toMatchObject({ ok: false, reason: "error" });
    const bad = { name: "bad", gate: async () => ({ text: "nope", usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 } }), planFreeform: async () => { throw new Error(); } };
    expect(await stage2(bad, "s", "k", input, Date.now)).toMatchObject({ ok: false, reason: "invalid" });
  });
});
