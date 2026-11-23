// Stage 3 planner: turns a gate result into typed actions (create / update / connect).
// Cached path: the briefing pre-filled node.candidate, so drawing is slot-filling with no model call.
import type { GateResult, PlannerAction, TopicNode } from "@contracts/types";
import { newId } from "../pipeline";
import type { LlmProvider } from "../llm/provider";

export type Plan =
  | { kind: "cached"; actions: PlannerAction[] }
  | { kind: "freeform"; actions: PlannerAction[] } // library miss: always a ghost
  | { kind: "update"; actions: PlannerAction[] }
  | { kind: "none" };

export function planCached(result: GateResult, node: TopicNode | null, segmentId: string): Plan {
  if (result.action === "update" && result.target_shape_id) {
    const patch: Record<string, unknown> = {};
    if (result.new_content?.terms.length) patch.add_terms = result.new_content.terms;
    if (result.new_content?.claims.length) patch.claims = result.new_content.claims;
    if (result.new_content?.angle) patch.angle = result.new_content.angle;
    return { kind: "update", actions: [{ type: "update", shape_id: result.target_shape_id, patch, segment_id: segmentId }] };
  }
  if (result.action === "annotate") {
    const text = [...(result.new_content?.terms ?? []), ...(result.new_content?.claims ?? [])].join(", ") || node?.title || "";
    const id = newId("shape");
    const actions: PlannerAction[] = [
      { type: "create", shape_id: id, ref: { component: "annotation", version: "1.0.0", params: { text } }, segment_id: segmentId },
    ];
    if (result.target_shape_id) actions.push({ type: "connect", from_shape_id: id, to_shape_id: result.target_shape_id, segment_id: segmentId });
    return { kind: "cached", actions };
  }
  if (result.action === "draw" && node?.candidate) {
    return {
      kind: "cached",
      actions: [{ type: "create", shape_id: newId("shape"), ref: { ...node.candidate, params: { ...node.candidate.params } }, segment_id: segmentId }],
    };
  }
  return { kind: "none" };
}

export async function planFreeform(llm: LlmProvider, node: TopicNode | null, transcript: string, segmentId: string, signal: AbortSignal): Promise<Plan> {
  const { diagram } = await llm.planFreeform({ node, transcript, signal });
  if (diagram.nodes.length === 0) return { kind: "none" };
  return { kind: "freeform", actions: [{ type: "create", shape_id: newId("shape"), ref: null, freeform: diagram, segment_id: segmentId }] };
}
