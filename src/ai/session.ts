// LectureSession: the pure pipeline core (spec 4.2). One implementation runs in /demo (browser),
// in the orchestrator Durable Object, and in unit tests. All I/O is injected, including the clock.
import type {
  ComponentRef, Ghost, GateCandidate, GateResult, LectureCheckpoint, PlannerAction, Rect, TopicMap,
  TopicNode, TranscriptSegment, Viewport,
} from "@contracts/types";
import { GATE } from "@/config/gate";
import { costOf } from "@/config/pricing";
import type { AsrProvider, AsrSegment } from "./asr/provider";
import type { CanvasAdapter, GhostLayer } from "../canvas/adapter";
import { decide } from "./gate/decide";
import { stage0, type Stage0Result } from "./gate/stage0";
import { TOPIC_MATCH_MIN, TopicIndex } from "./gate/stage1";
import { buildGateSystemPrompt, stage2 } from "./gate/stage2";
import { detectCorrection, hasExplanatoryVerb, isAdminOrAnecdote, type Correction } from "./gate/text";
import { ServiceHealth } from "./health";
import type { LlmProvider, LlmUsage } from "./llm/provider";
import type { Metrics } from "./metrics";
import type { Outbox } from "./outbox";
import { uuid, type Clock, type PipelineBus } from "./pipeline";
import { planCached, planFreeform, type Plan } from "./planner/planner";
import { SpeakingRate } from "./rate";
import type { VoiceVerifier } from "./voice/verifier";

export type LayoutFn = (bounds: Rect[], near: { x: number; y: number } | null, size: { w: number; h: number }) => Rect;

export interface CommitGuard {
  isApplied(aiActionId: string): boolean;
  markApplied(aiActionId: string): void;
}

export interface SessionDeps {
  lectureId: string;
  orgId: string;
  topicMap: TopicMap;
  clock: Clock;
  bus: PipelineBus;
  asr: AsrProvider | null;
  llm: LlmProvider;
  /** Rules provider: LLM-down fallback (only cached, topic-matched components, as ghosts). */
  rules: LlmProvider;
  verifier: VoiceVerifier;
  canvas: CanvasAdapter;
  ghosts: GhostLayer;
  presenterId: string | null;
  outbox?: Outbox;
  metrics?: Metrics;
  layout?: LayoutFn;
  componentSize?: (ref: ComponentRef | null) => { w: number; h: number };
  commitGuard?: CommitGuard;
  cursor?: () => { x: number; y: number } | null;
  viewport?: () => Viewport;
  animationSteps?: () => Record<string, number>;
  onCheckpoint?: (cp: LectureCheckpoint) => void;
  audioBuffer?: { append(frame: ArrayBuffer, ts: number): void };
  /** Pass one in when other components (e.g. the outbox) must report into the same badges. */
  health?: ServiceHealth;
}

interface AiElement {
  shape_id: string;
  node_id: string | null;
  segment_id: string;
  ai_action_id: string;
  ai_controlled: boolean;
  terms: Set<string>;
  created_at: number;
}

type InverseOp = { kind: "delete"; shapeId: string } | { kind: "restore"; shapeId: string; prev: Record<string, unknown> };

interface UndoEntry { aiActionId: string; inverse: InverseOp[]; nodeId: string | null }

interface ActiveGhost {
  ghost: Ghost;
  nodeId: string | null;
  plan: Plan;
  result: GateResult;
  segmentId: string;
  fadeTimer: unknown;
  decidedAt: number;
  finalAt: number | null;
  stage: string;
}

export interface DrawResult { status: "committed" | "ghost" | "empty" | "offscript" | "updated" | "ignored" }

const DEFAULT_SIZE = { w: 320, h: 220 };

function defaultLayout(bounds: Rect[], near: { x: number; y: number } | null, size: { w: number; h: number }): Rect {
  // Simple scan to the right of the existing content; G's findFreeSpace replaces this in the live app.
  const right = bounds.reduce((m, b) => Math.max(m, b.x + b.w), near?.x ?? 0);
  return { x: bounds.length ? right + 40 : (near?.x ?? 0), y: near?.y ?? 0, w: size.w, h: size.h };
}

export class LectureSession {
  readonly health: ServiceHealth;
  readonly rate = new SpeakingRate();
  private index: TopicIndex;
  private systemPrompt: string;
  private cacheKey: string;

  private finals: { id: string; text: string; t_start: number; t_end: number }[] = [];
  private heard: { text: string; t_end: number; at: number }[] = []; // every English final, for D
  private currentUtterance: string | null = null;

  private queue: TranscriptSegment[] = [];
  private processing = false;
  private idleTimer: unknown = null;
  private checkpointTimer: unknown = null;
  private lastSpeechAt = 0;

  private elements: AiElement[] = [];
  private undoStack: UndoEntry[] = [];
  private dismissCounts = new Map<string, number>();
  readonly mutedNodes = new Set<string>();
  private nodeLastCommit: Record<string, number> = {};
  private lastCommitAt: number | null = null;
  private lastAiActionId: string | null = null;
  private activeNode: string | null = null;
  private boardVersion = 0;
  private ghost: ActiveGhost | null = null;
  private voiceRecognised: boolean | null = null;

  muted = false;
  aiPaused = false;
  presenterId: string | null;
  /** Set when an off-script final arrives; D then offers a dimmed "draw anyway?". */
  offScript: string | null = null;
  drift: string[] = [];

  constructor(private readonly d: SessionDeps) {
    this.health = d.health ?? new ServiceHealth(d.bus);
    this.index = new TopicIndex(d.topicMap);
    this.systemPrompt = buildGateSystemPrompt(d.topicMap);
    this.cacheKey = `gate:${d.lectureId}:${d.topicMap.nodes.length}`;
    this.presenterId = d.presenterId;
    d.canvas.onHumanEdit((id) => this.onHumanEdit(id));
  }

  // ---------- lifecycle ----------

  async start() {
    this.health.set("voice", this.d.verifier.status() === "down" ? "down" : "ok");
    await this.openAsr();
    this.scheduleCheckpoint();
    this.lastSpeechAt = this.d.clock.now();
    this.scheduleIdleCheck();
  }

  stop() {
    this.d.asr?.close();
    this.clearGhost();
    if (this.idleTimer) this.d.clock.clearTimeout(this.idleTimer);
    if (this.checkpointTimer) this.d.clock.clearTimeout(this.checkpointTimer);
    this.idleTimer = this.checkpointTimer = null;
  }

  private async openAsr() {
    const asr = this.d.asr;
    if (!asr) {
      this.health.set("asr", "down");
      return;
    }
    if (asr.isOpen || this.muted) return;
    await asr.open({
      keyterms: this.d.topicMap.nodes.flatMap((n) => n.keyterms),
      endpointingMs: this.rate.endpointingMs(),
      onSegment: (s) => this.onAsrSegment(s),
      onStatus: (s) => this.health.set("asr", s),
    });
  }

  // ---------- audio + idle ASR (edge case 10) ----------

  /** Called by the host with each VAD-classified frame. */
  onAudio(frame: ArrayBuffer, isSpeech: boolean) {
    const now = this.d.clock.now();
    if (this.aiPaused) {
      this.d.audioBuffer?.append(frame, now); // network drop: buffer, transcribe after class
      return;
    }
    if (!isSpeech) return;
    this.lastSpeechAt = now;
    if (this.d.asr && !this.d.asr.isOpen && !this.muted) void this.openAsr();
    this.d.asr?.send(frame);
  }

  private scheduleIdleCheck() {
    this.idleTimer = this.d.clock.setTimeout(() => {
      const asr = this.d.asr;
      if (asr?.isOpen && this.d.clock.now() - this.lastSpeechAt >= GATE.idleAsrCloseMs) asr.close();
      this.scheduleIdleCheck();
    }, 5000);
  }

  // ---------- transcript ----------

  async onAsrSegment(s: AsrSegment) {
    const now = this.d.clock.now();
    this.lastSpeechAt = now;
    if (!this.currentUtterance) this.currentUtterance = uuid();
    const id = this.currentUtterance;
    if (s.isFinal) this.currentUtterance = null;

    const t0 = this.d.clock.now();
    const match = await this.d.verifier.score(s, null).catch(() => null);
    this.emitLatency("voice", this.d.clock.now() - t0);
    if (match === null && this.d.verifier.status() === "down") this.health.set("voice", "down");
    else if (match !== null) this.health.set("voice", "ok");

    const recognised = match !== null && match.score >= GATE.voiceThreshold;
    const seg: TranscriptSegment = {
      id,
      lecture_id: this.d.lectureId,
      speaker_id: recognised ? match!.speakerId : null,
      text: s.text,
      t_start: s.start,
      t_end: s.end,
      is_final: s.isFinal,
      voice_score: match ? match.score : null,
      asr_confidence: s.confidence,
      language: s.language,
      overlap: !!s.demo?.overlap,
    };
    // Unscored segments keep the presenter as speaker so verifier-down runs ghost-only, not silent.
    if (match === null) seg.speaker_id = null;
    this.d.bus.emit({ type: "transcript", segment: seg });

    if (match !== null && recognised !== this.voiceRecognised) {
      this.voiceRecognised = recognised;
      this.d.bus.emit({ type: "voice_badge", recognised });
    }

    if (seg.is_final) {
      this.rate.add(seg.text, seg.t_end - seg.t_start);
      if (seg.language.startsWith("en")) this.heard.push({ text: seg.text, t_end: seg.t_end, at: now });
      this.d.outbox?.write("transcript_segments", {
        id: seg.id, org_id: this.d.orgId, lecture_id: seg.lecture_id, speaker_id: seg.speaker_id, text: seg.text,
        t_start: seg.t_start, t_end: seg.t_end, is_final: true, voice_score: seg.voice_score,
      });
    }
    this.enqueue(seg);
  }

  private enqueue(seg: TranscriptSegment) {
    this.queue.push(seg);
    if (!this.processing) void this.drain();
  }

  /** Finals are always processed; a partial is skipped if a newer segment is already waiting. */
  private async drain() {
    this.processing = true;
    try {
      while (this.queue.length) {
        const seg = this.queue.shift()!;
        if (!seg.is_final && this.queue.length > 0) continue;
        await this.process(seg).catch(() => undefined); // a bad segment never stops the class
      }
    } finally {
      this.processing = false;
    }
  }

  /** Resolves when every queued segment has been processed (tests and demo). */
  async idle() {
    while (this.processing || this.queue.length) await new Promise((r) => setTimeout(r, 0));
  }

  private windowText(seg: TranscriptSegment): string {
    const windowMs = this.rate.contextWindowMs();
    const from = seg.t_end - windowMs;
    const parts = this.finals.filter((f) => f.t_end >= from && f.id !== seg.id).map((f) => f.text);
    parts.push(seg.text);
    return parts.join(" ");
  }

  // ---------- gate pipeline ----------

  private async process(seg: TranscriptSegment) {
    const now = this.d.clock.now();
    const s0 = stage0({
      segment: seg, now, muted: this.muted, aiPaused: this.aiPaused, presenterId: this.presenterId,
      lastCommitAt: this.lastCommitAt, voiceDown: this.health.get("voice") === "down",
    });
    if (seg.is_final && s0.pass) this.finals.push({ id: seg.id, text: seg.text, t_start: seg.t_start, t_end: seg.t_end });
    if (!s0.pass) return;

    const text20 = this.windowText(seg);
    const correction = detectCorrection(seg.text);
    const candidates = this.index.matchRecent(seg.text, text20).filter((c) => !this.mutedNodes.has(c.node_id));
    const top = candidates[0];

    if (correction === "none" && (!top || top.score < TOPIC_MATCH_MIN)) {
      // Off-script (edge case 11): stay quiet, log drift, offer "draw anyway?" on D.
      if (seg.is_final) {
        this.offScript = seg.text;
        this.drift.push(seg.text);
        this.logAction({ action: "none", node_id: null, confidence: 0, meta: { stage: "stage1", drift: true } });
      }
      if (this.ghost) this.cancelGhostIfDropped(0, seg);
      return;
    }
    if (seg.is_final) this.offScript = null;

    const { result, usage, fallback, latencyMs } = await this.runGate(text20, seg, candidates, correction, s0, false);
    this.emitLatency("gate", latencyMs);
    this.trackUsage(usage);

    const routed = this.route(result, correction, seg);
    if (!routed) {
      this.d.bus.emit({ type: "gate", segment_id: seg.id, result, decision: "ignore", latency_ms: latencyMs });
      if (seg.is_final) this.logAction({ action: result.action, node_id: result.target_node, confidence: result.confidence, meta: { stage: "stage2" } });
      this.cancelGhostIfDropped(result.confidence, seg);
      return;
    }

    const ghostOnly = s0.ghostOnly || fallback || !this.health.autoCommitAllowed();
    const sameGhost = this.ghost && this.ghost.nodeId === routed.target_node ? this.ghost : null;
    const out = decide({ confidence: routed.confidence, isFinal: seg.is_final, ghostOnly, ghostConfidence: sameGhost ? sameGhost.ghost.confidence : null });
    this.d.bus.emit({ type: "gate", segment_id: seg.id, result: routed, decision: out.decision, latency_ms: latencyMs });

    if (out.cancelGhost && this.ghost) this.clearGhost();
    if (out.decision === "ignore") {
      if (seg.is_final) this.logAction({ action: routed.action, node_id: routed.target_node, confidence: routed.confidence, meta: { stage: "decide" } });
      return;
    }
    // Ghosts shown on a final are logged too: kept-rate = accepted ghosts / ghosts shown (ROADMAP gate).
    if (out.decision === "ghost" && seg.is_final) {
      this.logAction({ action: routed.action, node_id: routed.target_node, confidence: routed.confidence, meta: { stage: "ghost_shown" } });
    }

    if (routed.action === "undo") {
      // Undo only acts on a final with commit confidence; a partial "scratch that" waits for the final.
      if (out.decision === "commit") this.undo();
      return;
    }

    const node = this.index.node(routed.target_node);
    const plannerStart = this.d.clock.now();
    let plan = planCached(routed, node, seg.id);
    if (plan.kind === "none" && routed.action === "draw") {
      if (!this.health.llmUsable() || fallback) return; // LLM down: only cached components are offered
      plan = await this.freeform(node, text20, seg.id);
    }
    if (plan.kind === "none") return;
    const plannerMs = this.d.clock.now() - plannerStart;
    this.emitLatency("planner", plannerMs);

    if (out.decision === "commit" && plan.kind !== "freeform") {
      this.clearGhost();
      this.commit(plan, { nodeId: routed.target_node, confidence: routed.confidence, stage: "stage2", finalAt: now, plannerStart, aiActionId: sameGhost?.ghost.id });
    } else {
      this.showGhost(plan, routed, seg, plan.kind === "freeform" ? "library_miss" : "normal", sameGhost ? sameGhost.decidedAt : now, seg.is_final ? now : null);
    }
  }

  private async runGate(text20: string, seg: TranscriptSegment, candidates: GateCandidate[], correction: Correction, _s0: Stage0Result | null, forced: boolean) {
    const input = {
      context: {
        transcript20s: text20,
        isFinal: seg.is_final,
        voiceScore: seg.voice_score,
        lastAiElements: this.elements.slice(-3).map((e) => ({ shape_id: e.shape_id, node_id: e.node_id, segment_id: e.segment_id })),
        cursor: this.d.cursor?.() ?? null,
      },
      candidates,
      correction,
      explanatory: hasExplanatoryVerb(seg.text),
      adminTalk: isAdminOrAnecdote(seg.text),
      forced,
      onBoard: this.elements.filter((e) => e.ai_controlled && e.node_id).map((e) => ({ node_id: e.node_id!, shape_id: e.shape_id })),
    };
    const now = () => this.d.clock.now();
    if (this.health.llmUsable()) {
      const r = await stage2(this.d.llm, this.systemPrompt, this.cacheKey, input, now);
      if (r.ok) {
        this.health.set("llm", "ok");
        return { result: { ...r.result, candidates: r.result.candidates ?? candidates }, usage: r.usage, fallback: false, latencyMs: r.latencyMs };
      }
      this.health.set("llm", r.reason === "timeout" ? "degraded" : "down");
    }
    const f = await stage2(this.d.rules, this.systemPrompt, this.cacheKey, input, now);
    const result = f.ok ? f.result : { action: "none" as const, target_node: null, target_shape_id: null, confidence: 0, new_content: null };
    return { result: { ...result, candidates }, usage: null as LlmUsage | null, fallback: true, latencyMs: f.latencyMs };
  }

  /** Correction routing, repetition -> update, muted nodes. Returns null when nothing should happen. */
  private route(r: GateResult, correction: Correction, seg: TranscriptSegment): GateResult | null {
    const last = this.elements.at(-1) ?? null;
    if (correction !== "none") {
      // Edge case 6: corrections act on the most recent AI shape, never create a new drawing.
      if (!last) return null;
      if (correction === "undo" || r.action === "undo") return { ...r, action: "undo", target_shape_id: last.shape_id, target_node: last.node_id, confidence: Math.max(r.confidence, GATE.commitThreshold) };
      return this.asUpdate({ ...r, action: "update", target_shape_id: last.shape_id, target_node: last.node_id }, last);
    }
    if (r.action === "none") return null;
    if (r.target_node && this.mutedNodes.has(r.target_node)) return null;
    if (r.action === "undo") return last ? r : null;

    if (r.action === "draw" && r.target_node) {
      const existing = [...this.elements].reverse().find((e) => e.node_id === r.target_node);
      if (existing?.ai_controlled) return this.asUpdate({ ...r, action: "update", target_shape_id: existing.shape_id }, existing);
      const lastAt = this.nodeLastCommit[r.target_node];
      if (existing && lastAt !== undefined && this.d.clock.now() - lastAt < GATE.perNodeRepeatMs) return null; // one diagram per node per 20 s
    }
    if (r.action === "update") {
      const el = this.elements.find((e) => e.shape_id === r.target_shape_id) ?? [...this.elements].reverse().find((e) => e.node_id === r.target_node);
      if (!el) return null;
      return this.asUpdate({ ...r, target_shape_id: el.shape_id }, el);
    }
    void seg;
    return r;
  }

  /** Repetition: only new terms become an update; an identical mention does nothing. */
  private asUpdate(r: GateResult, el: AiElement): GateResult | null {
    if (!el.ai_controlled) return null; // the AI never overwrites a human change
    const terms = (r.new_content?.terms ?? []).filter((t) => !el.terms.has(t.toLowerCase()));
    const claims = r.new_content?.claims ?? [];
    if (terms.length === 0 && claims.length === 0) {
      this.logAction({ action: "update", node_id: el.node_id, confidence: r.confidence, meta: { stage: "route", repeat_kind: "identical" } });
      return null;
    }
    return { ...r, action: "update", target_shape_id: el.shape_id, target_node: el.node_id, new_content: { terms, claims, angle: r.new_content?.angle ?? null } };
  }

  private async freeform(node: TopicNode | null, text: string, segmentId: string): Promise<Plan> {
    const ctrl = new AbortController();
    try {
      const plan = await planFreeform(this.d.llm, node, text, segmentId, ctrl.signal);
      return plan;
    } catch {
      return planFreeform(this.d.rules, node, text, segmentId, ctrl.signal).catch(() => ({ kind: "none" }) as Plan);
    }
  }

  // ---------- ghosts (local only) ----------

  private showGhost(plan: Plan, result: GateResult, seg: TranscriptSegment, kind: Ghost["kind"], decidedAt: number, finalAt: number | null) {
    const action = plan.kind === "none" ? null : plan.actions[0];
    if (!action) return;
    const keep = this.ghost && this.ghost.nodeId === result.target_node ? this.ghost : null;
    const ghost: Ghost = {
      id: keep?.ghost.id ?? uuid(),
      action,
      confidence: result.confidence,
      candidates: (result.candidates ?? []).slice(0, 3),
      created_at: this.d.clock.now(),
      kind,
    };
    if (this.ghost) this.d.clock.clearTimeout(this.ghost.fadeTimer);
    const at = this.place(action, result.target_node);
    this.d.ghosts.clear();
    this.d.ghosts.set(ghost, at, this.labelFor(action, result.target_node));
    const fadeTimer = this.d.clock.setTimeout(() => {
      // Fades after 4 s untouched; not a dismissal signal.
      if (this.ghost?.ghost.id === ghost.id) this.clearGhost();
    }, GATE.ghostFadeMs);
    this.ghost = { ghost, nodeId: result.target_node, plan, result, segmentId: seg.id, fadeTimer, decidedAt, finalAt: finalAt ?? keep?.finalAt ?? null, stage: "stage2" };
    this.d.bus.emit({ type: "ghost", ghost });
  }

  private cancelGhostIfDropped(confidence: number, seg: TranscriptSegment) {
    if (!this.ghost) return;
    if (this.ghost.ghost.confidence - confidence >= GATE.hysteresisDrop - 1e-9 && !seg.is_final) this.clearGhost();
  }

  private clearGhost() {
    if (!this.ghost) return;
    this.d.clock.clearTimeout(this.ghost.fadeTimer);
    this.ghost = null;
    this.d.ghosts.clear();
  }

  currentGhost(): Ghost | null {
    return this.ghost?.ghost ?? null;
  }

  /** Tab / Space / PageDown. */
  accept(): boolean {
    const g = this.ghost;
    if (!g) return false;
    this.clearGhost();
    this.commit(g.plan, { nodeId: g.nodeId, confidence: g.ghost.confidence, stage: "ghost_accept", finalAt: g.finalAt, plannerStart: this.d.clock.now(), aiActionId: g.ghost.id });
    return true;
  }

  /** Esc: logged as a signal. Three dismissals of a node mute it for the lecture (edge case 9). */
  dismiss(): boolean {
    const g = this.ghost;
    if (!g) return false;
    this.clearGhost();
    this.logAction({ action: g.result.action, node_id: g.nodeId, confidence: g.ghost.confidence, dismissed: true, meta: { stage: "ghost_dismiss" } });
    if (g.nodeId) {
      const n = (this.dismissCounts.get(g.nodeId) ?? 0) + 1;
      this.dismissCounts.set(g.nodeId, n);
      if (n >= GATE.dismissMuteCount) this.mutedNodes.add(g.nodeId);
    }
    return true;
  }

  /** 1-9: commit the n-th alternative from the candidate tray. */
  pickAlternative(n: number): boolean {
    const g = this.ghost;
    const cand = g?.ghost.candidates[n - 1];
    if (!g || !cand) return false;
    const node = this.index.node(cand.node_id);
    const plan = planCached({ action: "draw", target_node: cand.node_id, target_shape_id: null, confidence: cand.score, new_content: null }, node, g.segmentId);
    if (plan.kind === "none") return false;
    this.clearGhost();
    this.commit(plan, { nodeId: cand.node_id, confidence: cand.score, stage: "tray_pick", finalAt: null, plannerStart: this.d.clock.now() });
    return true;
  }

  // ---------- commit + undo ----------

  private labelFor(action: PlannerAction, nodeId: string | null): string {
    const node = this.index.node(nodeId);
    if (action.type === "create" && action.freeform) return action.freeform.nodes.map((n) => n.label).join(" → ");
    if (action.type === "create" && action.ref?.component === "annotation") return String(action.ref.params.text ?? "");
    return node?.title ?? "";
  }

  private place(action: PlannerAction, nodeId: string | null): Rect {
    const t = this.d.clock.now();
    const size = action.type === "create" ? (this.d.componentSize?.(action.ref) ?? DEFAULT_SIZE) : DEFAULT_SIZE;
    const rect = (this.d.layout ?? defaultLayout)(this.d.canvas.getBounds(), this.d.cursor?.() ?? null, size);
    this.emitLatency("layout", this.d.clock.now() - t);
    void nodeId;
    return rect;
  }

  private commit(plan: Plan, c: { nodeId: string | null; confidence: number; stage: string; finalAt: number | null; plannerStart: number; aiActionId?: string }) {
    if (plan.kind === "none") return;
    const aiActionId = c.aiActionId ?? uuid();
    if (this.d.commitGuard?.isApplied(aiActionId)) return; // F6: never replay an AI action twice
    const inverse: InverseOp[] = [];
    const syncStart = this.d.clock.now();
    let applied = false;

    for (const action of plan.actions) {
      if (action.type === "create" || action.type === "connect") {
        if (action.type === "connect" && (!this.d.canvas.exists(action.to_shape_id))) continue;
        const at = this.place(action, c.nodeId);
        const id = this.d.canvas.createShape(action, { ghost: false, aiActionId, at, nodeId: c.nodeId, label: this.labelFor(action, c.nodeId) });
        inverse.push({ kind: "delete", shapeId: id });
        applied = true;
        if (action.type === "create") {
          this.elements.push({ shape_id: id, node_id: c.nodeId, segment_id: action.segment_id, ai_action_id: aiActionId, ai_controlled: true, terms: new Set(), created_at: this.d.clock.now() });
        }
      } else {
        const el = this.elements.find((e) => e.shape_id === action.shape_id);
        const patch = { ...action.patch };
        if (Array.isArray(patch.add_terms) && el) patch.add_terms = [...new Set([...el.terms, ...(patch.add_terms as string[]).map((t) => t.toLowerCase())])];
        const prev = this.d.canvas.updateShape(action.shape_id, patch);
        if (prev === null) continue; // human-edited: leave it alone
        if (el && Array.isArray(patch.add_terms)) el.terms = new Set(patch.add_terms as string[]);
        inverse.push({ kind: "restore", shapeId: action.shape_id, prev });
        applied = true;
      }
      this.d.bus.emit({ type: "commit", action, ai_action_id: aiActionId });
    }
    if (!applied) return;

    const now = this.d.clock.now();
    this.emitLatency("sync", now - syncStart);
    if (plan.kind === "cached") this.d.metrics?.recordCachedComponent(now - c.plannerStart);
    if (c.finalAt !== null) this.d.metrics?.recordFirstStroke(now - c.finalAt);
    this.d.commitGuard?.markApplied(aiActionId);
    this.undoStack.push({ aiActionId, inverse, nodeId: c.nodeId });
    this.lastCommitAt = now;
    this.lastAiActionId = aiActionId;
    this.boardVersion += 1;
    if (c.nodeId) {
      this.nodeLastCommit[c.nodeId] = now;
      this.activeNode = c.nodeId;
    }
    this.logAction({ id: aiActionId, action: plan.kind === "update" ? "update" : "draw", node_id: c.nodeId, confidence: c.confidence, accepted: true, meta: { stage: c.stage } });
    this.checkpoint();
  }

  /** Z: undo the last AI action as one atomic step. Human edits are never reverted. */
  undo(): boolean {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    for (const op of [...entry.inverse].reverse()) {
      if (op.kind === "delete") {
        if (this.d.canvas.isAiControlled(op.shapeId)) this.d.canvas.deleteShape(op.shapeId);
        this.elements = this.elements.filter((e) => e.shape_id !== op.shapeId);
      } else {
        this.d.canvas.updateShape(op.shapeId, op.prev);
        const el = this.elements.find((e) => e.shape_id === op.shapeId);
        if (el && "add_terms" in op.prev) el.terms = new Set((op.prev.add_terms as string[] | undefined) ?? []);
      }
    }
    this.boardVersion += 1;
    this.d.bus.emit({ type: "undo", ai_action_id: entry.aiActionId });
    this.logAction({ action: "undo", node_id: entry.nodeId, confidence: 1, accepted: true, meta: { stage: "undo" } });
    this.checkpoint();
    return true;
  }

  private onHumanEdit(shapeId: string) {
    const el = this.elements.find((e) => e.shape_id === shapeId);
    if (el) el.ai_controlled = false;
  }

  // ---------- D: draw what I just said (edge cases 7, 11; ASR-down typed input) ----------

  async drawWhatISaid(typed?: string, drawAnyway = false): Promise<DrawResult> {
    const now = this.d.clock.now();
    const text = (typed ?? this.heard.filter((h) => now - h.at <= GATE.contextWindowMs).map((h) => h.text).join(" ")).trim();
    if (!text) return { status: "empty" };
    const segId = uuid();
    const seg: TranscriptSegment = {
      id: segId, lecture_id: this.d.lectureId, speaker_id: this.presenterId, text, t_start: now, t_end: now,
      is_final: true, voice_score: 1, asr_confidence: 1, language: "en", overlap: false,
    };
    const candidates = this.index.match(text);
    const top = candidates[0];
    if (!top || top.score < TOPIC_MATCH_MIN) {
      this.drift.push(text);
      this.logAction({ action: "draw", node_id: null, confidence: 0, meta: { stage: "d_key", drift: true, miss: true } });
      if (!drawAnyway) {
        this.offScript = text;
        return { status: "offscript" };
      }
      const plan = await this.freeform(null, text, segId);
      if (plan.kind === "none") return { status: "empty" };
      this.showGhost(plan, { action: "draw", target_node: null, target_shape_id: null, confidence: GATE.ghostThreshold, new_content: null, candidates }, seg, "library_miss", now, now);
      return { status: "ghost" };
    }
    const { result } = await this.runGate(text, seg, candidates, "none", null, true);
    const base: GateResult = result.action === "none" || result.action === "undo"
      ? { action: "draw", target_node: top.node_id, target_shape_id: null, confidence: top.score, new_content: null, candidates }
      : result;
    const routed = this.route(base.action === "update" ? base : { ...base, action: "draw" }, "none", seg);
    if (!routed) return { status: "ignored" };
    const plan = planCached(routed, this.index.node(routed.target_node), segId);
    if (plan.kind === "none") return { status: "ignored" };
    this.clearGhost();
    this.commit(plan, { nodeId: routed.target_node, confidence: Math.max(routed.confidence, GATE.commitThreshold), stage: "d_key", finalAt: now, plannerStart: now });
    return { status: plan.kind === "update" ? "updated" : "committed" };
  }

  // ---------- controls ----------

  /** M: mute closes the ASR socket (cost control); unmute reopens it. */
  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.muted) {
      this.clearGhost();
      this.d.asr?.close();
    } else {
      void this.openAsr();
    }
    return this.muted;
  }

  setPresenter(userId: string) {
    this.presenterId = userId;
    this.checkpoint();
  }

  /** Network drop (edge case 8): the board keeps working locally; the AI pauses; audio is buffered. */
  setOnline(online: boolean) {
    this.aiPaused = !online;
    this.health.set("sync", online ? "ok" : "down");
    if (!online) this.clearGhost();
  }

  // ---------- checkpoints (F6) ----------

  private scheduleCheckpoint() {
    this.checkpointTimer = this.d.clock.setTimeout(() => {
      this.checkpoint();
      this.scheduleCheckpoint();
    }, GATE.checkpointEveryMs);
  }

  snapshot(): LectureCheckpoint {
    return {
      lecture_id: this.d.lectureId,
      board_version: this.boardVersion,
      active_node: this.activeNode,
      gate_cooldowns: { ...this.nodeLastCommit },
      viewport: this.d.viewport?.() ?? { x: 0, y: 0, zoom: 1, target_shape_id: null },
      presenter_token: this.presenterId,
      animation_steps: this.d.animationSteps?.() ?? {},
      transcript_pos: this.finals.length,
      ai_action_id: this.lastAiActionId,
      ts: this.d.clock.now(),
    };
  }

  private checkpoint() {
    this.flushUsage();
    const cp = this.snapshot();
    this.d.onCheckpoint?.(cp);
    this.d.bus.emit({ type: "checkpoint", ai_action_id: cp.ai_action_id, ts: cp.ts });
  }

  /** Restore AI context after a crash. The board itself comes back from the sync room. */
  restore(cp: LectureCheckpoint) {
    this.boardVersion = cp.board_version;
    this.activeNode = cp.active_node;
    this.nodeLastCommit = { ...cp.gate_cooldowns };
    this.presenterId = cp.presenter_token ?? this.presenterId;
    this.lastAiActionId = cp.ai_action_id;
    const commits = Object.values(cp.gate_cooldowns);
    this.lastCommitAt = commits.length ? Math.max(...commits) : null;
    this.elements = this.d.canvas.listAiShapes().map((s) => ({
      shape_id: s.shape_id, node_id: s.node_id, segment_id: s.segment_id, ai_action_id: s.ai_action_id,
      ai_controlled: s.ai_controlled, terms: new Set(s.terms), created_at: cp.ts,
    }));
    if (cp.viewport) this.d.canvas.setViewport(cp.viewport);
  }

  // ---------- logging ----------

  private emitLatency(stage: "voice" | "gate" | "planner" | "layout" | "sync", ms: number) {
    this.d.bus.emit({ type: "latency", stage, ms });
  }

  private pendingTokens = { input: 0, output: 0 };

  private trackUsage(u: LlmUsage | null) {
    if (!u) return;
    this.d.metrics?.addUsage({ llmInputTokens: u.inputTokens, llmOutputTokens: u.outputTokens, llmCachedTokens: u.cachedInputTokens });
    this.pendingTokens.input += u.inputTokens;
    this.pendingTokens.output += u.outputTokens;
  }

  /** Token usage goes to usage_events in batches (each checkpoint), not one row per partial. */
  private flushUsage() {
    const { input, output } = this.pendingTokens;
    this.pendingTokens = { input: 0, output: 0 };
    const ts = new Date(this.d.clock.now()).toISOString();
    const row = (kind: "llm_input_tokens" | "llm_output_tokens", units: number) => ({
      id: uuid(), org_id: this.d.orgId, lecture_id: this.d.lectureId, kind, units, cost_usd: costOf(kind, units), ts,
    });
    if (input > 0) this.d.outbox?.write("usage_events", row("llm_input_tokens", input));
    if (output > 0) this.d.outbox?.write("usage_events", row("llm_output_tokens", output));
  }

  private logAction(a: { id?: string; action: string; node_id: string | null; confidence: number; accepted?: boolean; dismissed?: boolean; meta: Record<string, unknown> }) {
    this.d.outbox?.write("ai_actions", {
      id: a.id ?? uuid(), org_id: this.d.orgId, lecture_id: this.d.lectureId, action: a.action, node_id: a.node_id,
      confidence: a.confidence, accepted: a.accepted ?? false, dismissed: a.dismissed ?? false, meta: a.meta,
      ts: new Date(this.d.clock.now()).toISOString(),
    });
  }

  /** Read-only view for UI and tests. */
  aiElements() {
    return this.elements.map((e) => ({ ...e, terms: [...e.terms] }));
  }
}
