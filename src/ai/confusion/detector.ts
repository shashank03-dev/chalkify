// F2 student confusion detector (spec 4.15 F2). No student audio, ever.
// Signals: (a) teacher speech cues, (b) identical re-explanations of the same node (>= 3 in 2 min),
// (c) aggregate "I'm lost" share per diagram. One suggestion per topic node per lecture.
import type { GateResult, TopicNode, TranscriptSegment } from "@contracts/types";
import { GATE } from "@/config/gate";
import type { AiActionLogger } from "../log";
import { classifyRepetition, mergeShown, type RepeatKind, type ShownContent } from "./repetition";

export const CONFUSION_CUES = [
  "does everyone get this", "does everyone get it", "do you all get this", "let me explain again", "let me explain that again",
  "no no look here", "let me try again", "any questions", "is that clear", "are you following", "i'll say it again", "one more time",
];
export const WEIGHTS = { cue: 0.4, identicalRepeat: 0.6, lostShare: 1.5 } as const;

const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim()} `;

export type RepetitionOutcome =
  | { kind: "addition"; node_id: string; update_shape_id: string | null } // planner updates the existing diagram in place
  | { kind: "identical"; node_id: string };

export type ConfusionSuggestion =
  | { kind: "simplified"; node_id: string; score: number }
  | { kind: "definition_card"; node_id: string; score: number; definition: string };

export interface DetectorOptions {
  log: AiActionLogger;
  /** Is this segment the teacher? Student questions and overlap are never used (edge 7, 12). */
  isTeacher?: (s: TranscriptSegment) => boolean;
  /** Library hit check for a simplified variant; false = library miss -> definition card only. */
  hasSimplerVariant: (node: TopicNode) => boolean;
}

export const defaultIsTeacher = (s: TranscriptSegment) => s.voice_score !== null && s.voice_score >= GATE.voiceThreshold && !s.overlap;

export class ConfusionDetector {
  private cueHits = new Map<string, number[]>(); // node -> timestamps
  private identical = new Map<string, number[]>();
  private lostShare = new Map<string, number>(); // node -> latest share 0..1
  private shown = new Map<string, ShownContent>();
  private suggested = new Set<string>();
  private activeNode: string | null = null;

  constructor(private opts: DetectorOptions) {}

  /** Register what a placed diagram already shows for a node (labels, step terms, cards). */
  setShown(nodeId: string, shown: ShownContent): void {
    this.shown.set(nodeId, shown);
  }

  setActiveNode(nodeId: string | null): void {
    this.activeNode = nodeId;
  }

  /** Signal (a). Returns true if the segment carried a cue. Non-teacher audio is ignored. */
  onSegment(seg: TranscriptSegment): boolean {
    if (!seg.is_final || !(this.opts.isTeacher ?? defaultIsTeacher)(seg) || !this.activeNode) return false;
    const t = norm(seg.text);
    if (!CONFUSION_CUES.some((c) => t.includes(norm(c)))) return false;
    push(this.cueHits, this.activeNode, seg.t_end);
    return true;
  }

  /** Signal (b) with the repetition-with-addition rule. Call when the gate targets an already-drawn node. */
  onRepeat(gate: GateResult, ts: number): RepetitionOutcome | null {
    const node = gate.target_node;
    if (!node || !this.shown.has(node)) return null;
    const shown = this.shown.get(node)!;
    const kind: RepeatKind = classifyRepetition(gate.new_content, shown);
    this.opts.log({ action: "repeat", node_id: node, confidence: gate.confidence, accepted: false, dismissed: false, meta: { stage: "confusion", repeat_kind: kind } });
    if (kind === "addition") {
      if (gate.new_content) this.shown.set(node, mergeShown(shown, gate.new_content));
      return { kind, node_id: node, update_shape_id: gate.target_shape_id };
    }
    push(this.identical, node, ts);
    return { kind, node_id: node };
  }

  /** Signal (c): aggregate share of the class that tapped "I'm lost" on this node's diagram. */
  onLostShare(nodeId: string, share: number): void {
    this.lostShare.set(nodeId, Math.min(1, Math.max(0, share)));
  }

  score(nodeId: string, now: number): number {
    const win = GATE.confusion.repeatWindowMs;
    const recent = (m: Map<string, number[]>) => (m.get(nodeId) ?? []).filter((t) => now - t <= win).length;
    const reps = recent(this.identical);
    // Signal (b) counts only once the node has been re-explained identically repeatCount times.
    const repeatScore = reps >= GATE.confusion.repeatCount ? WEIGHTS.identicalRepeat * reps : 0;
    return WEIGHTS.cue * recent(this.cueHits) + repeatScore + WEIGHTS.lostShare * (this.lostShare.get(nodeId) ?? 0);
  }

  /** At most one suggestion per node per lecture. Library miss -> definition card alone. */
  maybeSuggest(node: TopicNode, now: number): ConfusionSuggestion | null {
    const score = this.score(node.id, now);
    if (score < GATE.confusion.threshold || this.suggested.has(node.id)) return null;
    this.suggested.add(node.id);
    const simpler = this.opts.hasSimplerVariant(node);
    this.opts.log({ action: "confusion_suggest", node_id: node.id, confidence: Math.min(1, score / (2 * GATE.confusion.threshold)), accepted: false, dismissed: false, meta: { stage: "confusion", confusion_score: score, miss: !simpler } });
    if (simpler) return { kind: "simplified", node_id: node.id, score };
    const definition = node.definition?.simplified || node.definition?.text || node.title;
    return { kind: "definition_card", node_id: node.id, score, definition };
  }
}

function push(m: Map<string, number[]>, k: string, v: number) {
  const a = m.get(k) ?? [];
  a.push(v);
  m.set(k, a);
}
