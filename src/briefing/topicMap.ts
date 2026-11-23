// Briefing -> topic map (spec 4.1, A2). Deterministic builder from the wizard answers: every objective,
// example and formula becomes a node with keyterms, a diagram type, a candidate component and an embedding.
// TODO(Chalkify): let Gemini propose prerequisites and extra nodes from the syllabus PDF and the spoken 60 s intro [src/briefing/topicMap.ts]
import type { ComponentRef, Subject, TopicMap, TopicNode } from "@contracts/types";
import { getComponent, searchComponents } from "@/library";
import { embed, tokens } from "@/ai/gate/embed";

export const MIN_NODES = 8;
export const MAX_NODES = 25;
export const SUBJECTS: Subject[] = ["maths", "chemistry", "physics", "biology", "computer_science"];

export interface BriefingInput {
  lectureId: string;
  topic: string;
  subject: Subject;
  grade: number;
  syllabus: string;
  objectives: string[];
  examples: string[];
  formulas: string[]; // TeX
  keyterms: string[];
  /** Definitions extracted from uploaded textbook pages, each with its citation. */
  definitions?: { term: string; text: string; simplified: string; book: string; page: number }[];
}

const lines = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);

function slug(s: string, used: Set<string>): string {
  const base = s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 32) || "node";
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base}_${i}`;
  used.add(id);
  return id;
}

function candidateFor(title: string, subject: Subject, grade: number): ComponentRef | null {
  const hit = searchComponents(title, subject, grade, 1)[0];
  return hit ? { component: hit.id, version: hit.version, params: {} } : null;
}

export function validateBriefing(i: BriefingInput): string | null {
  if (!i.topic.trim()) return "topic";
  if (!SUBJECTS.includes(i.subject)) return "subject"; // STEM only
  if (!Number.isInteger(i.grade) || i.grade < 1 || i.grade > 12) return "grade";
  return null;
}

export function buildTopicMap(i: BriefingInput): { map: TopicMap; error: "tooFew" | "tooMany" | null } {
  const used = new Set<string>();
  const extra = lines(i.keyterms).map((k) => k.toLowerCase());
  const raw: { title: string; kind: "concept" | "example" | "equation"; formula: string | null }[] = [
    { title: i.topic.trim(), kind: "concept", formula: null },
    ...lines(i.objectives).map((t) => ({ title: t, kind: "concept" as const, formula: null })),
    ...lines(i.examples).map((t) => ({ title: t, kind: "example" as const, formula: null })),
    ...lines(i.formulas).map((t) => ({ title: t, kind: "equation" as const, formula: t })),
  ];
  const seen = new Set<string>();
  const unique = raw.filter((r) => {
    const k = r.title.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const rootId = slug(unique[0]?.title ?? "topic", new Set());
  const nodes: TopicNode[] = unique.slice(0, MAX_NODES).map((r, idx) => {
    const id = idx === 0 ? (used.add(rootId), rootId) : slug(r.title, used);
    const own = [...new Set(tokens(r.title).filter((t) => t.length >= 4))].slice(0, 4);
    const lower = r.title.toLowerCase();
    const keyterms = [...new Set([...extra.filter((k) => lower.includes(k)), ...own])];
    const def = i.definitions?.find((d) => lower.includes(d.term.toLowerCase()));
    const node: TopicNode = {
      id,
      title: r.title,
      keyterms: keyterms.length ? keyterms : [lower],
      prerequisites: idx === 0 ? [] : [rootId],
      formula: r.formula,
      diagram_type: r.kind,
      candidate: candidateFor(r.title, i.subject, i.grade),
      // Never invent a definition: only textbook-sourced text, always cited; the simplification is a paraphrase.
      definition: def ? { text: def.text, simplified: def.simplified, source: { book: def.book, page: def.page }, paraphrase: def.simplified !== def.text } : null,
    };
    node.embedding = embed([node.title, ...node.keyterms, ...node.keyterms].join(" "));
    return node;
  });
  const error = raw.length > MAX_NODES ? "tooMany" : nodes.length < MIN_NODES ? "tooFew" : null;
  return { map: { lecture_id: i.lectureId, subject: i.subject, grade: i.grade, nodes }, error };
}

/** Pre-render: resolve every candidate now so live drawing is slot-filling (spec 7). */
export function prerenderCandidates(map: TopicMap): { cached: number; missing: string[]; ms: number } {
  const t0 = performance.now();
  let cached = 0;
  const missing: string[] = [];
  for (const n of map.nodes) {
    if (!n.candidate) continue;
    if (getComponent(n.candidate.component, n.candidate.version)) cached++;
    else missing.push(n.id);
  }
  return { cached, missing, ms: performance.now() - t0 };
}

/** All keyterms for Deepgram keyterm prompting. */
export const mapKeyterms = (map: TopicMap) => [...new Set(map.nodes.flatMap((n) => n.keyterms))];
