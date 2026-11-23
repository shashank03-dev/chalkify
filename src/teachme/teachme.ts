// Teach-me mode (spec 4.10): step-by-step re-explanation of a diagram after class.
// Read-only: works from the pinned component, the topic node's textbook definition and the style profile.
import type { ComponentRef, StyleProfile, TopicNode } from "@contracts/types";
import { buildStylePrompt } from "../ai/style/profile";
import { registry } from "../library/registry";

export interface TeachMeStep { step: number; title: string; terms: string[]; text: string }

/** Deterministic walkthrough built from the component's own steps; works with no LLM. */
export function teachMeSteps(ref: ComponentRef, node: TopicNode | null): TeachMeStep[] {
  const c = registry.get(ref.component, ref.version);
  if (!c) return [];
  const steps: TeachMeStep[] = c.definition.steps.map((s, i) => ({
    step: i,
    title: s.say[0] ? s.say[0][0].toUpperCase() + s.say[0].slice(1) : `Step ${i + 1}`,
    terms: s.say,
    text: `${c.definition.title}: look at the ${s.reveal.map((r) => r.replace(/_/g, " ")).join(" and ")}.`,
  }));
  const def = node?.definition;
  if (def) steps.push({ step: steps.length, title: node!.title, terms: node!.keyterms, text: def.simplified || def.text });
  return steps;
}

/** Prompt for an LLM re-explanation in the teacher's style (R's planner endpoint runs it). */
export function buildTeachMePrompt(ref: ComponentRef, node: TopicNode | null, style: StyleProfile, examples: string[], question?: string): string {
  const c = registry.get(ref.component, ref.version);
  const steps = c ? c.definition.steps.map((s, i) => `${i + 1}. shows ${s.reveal.join(", ")} (terms: ${s.say.join(", ")})`).join("\n") : "";
  return [
    buildStylePrompt(style, examples),
    "You are re-explaining a diagram to one student after class. Do not change the board.",
    `Diagram: ${c?.definition.title ?? ref.component}.`,
    steps && `Its steps:\n${steps}`,
    node?.definition ? `Textbook definition${node.definition.source ? ` (${node.definition.source.book}, p.${node.definition.source.page})` : ""}: ${node.definition.text}` : "",
    question ? `Student asks: ${question}` : "Explain it step by step, one short paragraph per step.",
  ].filter(Boolean).join("\n\n");
}
