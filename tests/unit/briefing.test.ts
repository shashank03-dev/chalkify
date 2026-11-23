import { describe, expect, it } from "vitest";
import { buildTopicMap, mapKeyterms, prerenderCandidates, validateBriefing, MAX_NODES, type BriefingInput } from "@/briefing/topicMap";
import { buildGateSystemPrompt } from "@/ai/gate/stage2";
import { EMBED_DIM } from "@/ai/gate/embed";

const input = (o: Partial<BriefingInput> = {}): BriefingInput => ({
  lectureId: "l1", topic: "Forces and motion", subject: "physics", grade: 9, syllabus: "NCERT 9",
  objectives: ["Draw a free body diagram", "Explain normal force", "Explain friction", "State Newton's second law"],
  examples: ["Block on a table", "Book pushed across a desk", "Car braking"],
  formulas: ["F = ma", "f = \\mu N"],
  keyterms: ["normal force", "friction", "free body diagram"],
  ...o,
});

describe("briefing -> topic map", () => {
  it("builds 8-25 nodes with keyterms, embeddings, prerequisites and formulas", () => {
    const { map, error } = buildTopicMap(input());
    expect(error).toBeNull();
    expect(map.nodes.length).toBe(10);
    const fbd = map.nodes.find((n) => n.title === "Draw a free body diagram")!;
    expect(fbd.keyterms).toContain("free body diagram");
    expect(fbd.embedding).toHaveLength(EMBED_DIM);
    expect(fbd.prerequisites).toEqual([map.nodes[0]!.id]);
    expect(map.nodes.find((n) => n.formula === "F = ma")!.diagram_type).toBe("equation");
    expect(new Set(map.nodes.map((n) => n.id)).size).toBe(map.nodes.length);
  });
  it("flags too few and too many nodes, and de-duplicates", () => {
    expect(buildTopicMap(input({ objectives: [], examples: [], formulas: [] })).error).toBe("tooFew");
    const many = Array.from({ length: 30 }, (_, i) => `Objective ${i}`);
    const r = buildTopicMap(input({ objectives: many }));
    expect(r.error).toBe("tooMany");
    expect(r.map.nodes.length).toBe(MAX_NODES);
    expect(buildTopicMap(input({ examples: ["Explain friction", " explain friction "] })).map.nodes.filter((n) => n.title.toLowerCase() === "explain friction")).toHaveLength(1);
  });
  it("never invents definitions; sourced ones carry a citation and the paraphrase label", () => {
    const plain = buildTopicMap(input()).map;
    expect(plain.nodes.every((n) => n.definition === null)).toBe(true);
    const sourced = buildTopicMap(input({ definitions: [{ term: "friction", text: "Friction is the force that opposes motion.", simplified: "Friction slows things down.", book: "NCERT Science 9", page: 118 }] })).map;
    const fr = sourced.nodes.find((n) => n.title === "Explain friction")!;
    expect(fr.definition).toMatchObject({ source: { book: "NCERT Science 9", page: 118 }, paraphrase: true });
  });
  it("validates STEM subjects and grade", () => {
    expect(validateBriefing(input())).toBeNull();
    expect(validateBriefing(input({ topic: " " }))).toBe("topic");
    expect(validateBriefing(input({ subject: "history" as never }))).toBe("subject");
    expect(validateBriefing(input({ grade: 13 }))).toBe("grade");
  });
  it("feeds keyterms to ASR and the node list into the cached gate prompt", () => {
    const { map } = buildTopicMap(input());
    expect(mapKeyterms(map)).toEqual(expect.arrayContaining(["normal force", "friction"]));
    const prompt = buildGateSystemPrompt(map);
    for (const n of map.nodes) expect(prompt).toContain(n.id);
  });
  it("pre-renders candidates quickly", () => {
    const { map } = buildTopicMap(input());
    map.nodes[1]!.candidate = { component: "cmp_free_body_block", version: "1.0.0", params: {} };
    const r = prerenderCandidates(map);
    // Nodes may already carry library candidates; every candidate is either cached or reported missing.
    expect(r.cached + r.missing.length).toBe(map.nodes.filter((n) => n.candidate).length);
    expect(r.cached).toBeGreaterThanOrEqual(1);
    expect(r.missing).not.toContain(map.nodes[1]!.id);
    expect(r.ms).toBeLessThan(50);
  });
});
