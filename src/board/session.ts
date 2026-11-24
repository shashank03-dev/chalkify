// BoardSession: finished sentences in, drawings out. One decision call at a time; speech that arrives
// meanwhile is merged into the next call, so every utterance is decided exactly once.
import { INTERIM_SAFE, matchCommand, type FastCommand } from "./commands";
import type { BoardItem, DecideContext, DecideResult, Decision, Item, Op, Target } from "./types";
import { itemKey, itemTitle, normText } from "./types";

export const SESSION = {
  commitAt: 0.8,
  previewAt: 0.55,
  previewMs: 6000,
  recentMs: 30_000,
  recentChars: 1500,
  boardItems: 8,
  /** A final with no sentence end still gets decided after this much quiet (UtteranceEnd usually comes first). */
  flushMs: 4000,
  /** After "AI busy" with no new speech, try the same words again after this long. */
  retryMs: 2500,
  /** A line the AI could not answer is tried at most this many more times. */
  maxCarries: 2,
  /** "make it bigger / smaller" scale factor. */
  scaleBy: 1.5,
  /**
   * Draw while they keep talking: once this many words of an unfinished sentence are waiting, decide them now
   * instead of waiting for the sentence end or a pause. Words that drew nothing are carried into the next call,
   * so a thought split across two calls is still seen whole.
   */
  streamWords: 10,
  /** Held half-sentence words kept at most (the newest), so a run-on that never draws can't grow the request. */
  heldWords: 40,
} as const;

const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** What the board hands back when drawings are removed, so undo can put them back. Opaque to the session. */
export type Removed = { readonly ids: string[] };

/** The board as the session needs it. The tldraw implementation lives in tldrawPort.ts. */
export interface BoardPort {
  /** AI drawings on the board, oldest first. */
  items(): BoardItem[];
  /** Where `item` would go next, for the preview outline. */
  slotFor(item: Item): { x: number; y: number; w: number; h: number };
  /** Places and draws (with its draw-in) one item. Returns its id, or null if it could not be drawn. */
  create(item: Item): string | null;
  /** Frames these drawings together with the camera (one move for everything a decision drew). */
  reveal(ids: string[]): void;
  /** Removes drawings; null when none of them exist any more. */
  remove(ids: string[]): Removed | null;
  /** Removes everything on the board (hand drawings too); null when it was already empty. */
  clear(): Removed | null;
  /** Puts removed drawings back exactly as they were, without replaying their draw-in. */
  restore(r: Removed): void;
  /** Brings a spot into view (same rules as following a new drawing), e.g. for a preview. */
  focus(at: { x: number; y: number; w: number; h: number }): void;
  /** Camera orders. "back" returns to the view before the last camera order; false when there is none. */
  camera(op: "zoom_in" | "zoom_out" | "zoom_fit" | "back"): boolean;
  /** Frames a drawing or one of its parts, even if the teacher just moved the board (they asked). */
  zoomTo(t: Target): boolean;
  /** Draws a hand-drawn ring around a drawing or part for a few seconds and brings it into view. */
  highlight(t: Target): boolean;
  /** Scales a drawing about its centre. */
  scale(t: Target, factor: number): boolean;
}

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(t: unknown): void;
}

export interface Preview {
  items: Item[];
  title: string;
  replace: boolean;
  replaces?: Target;
  at: { x: number; y: number; w: number; h: number };
  expiresAt: number;
}

export type Notice = "ai_busy" | "ai_failed" | "ai_quota" | "undone" | "nothing_to_undo" | "draw_failed" | "cleared" | "removed" | "not_found" | null;

export interface SessionState {
  thinking: boolean;
  /** Where the next drawing would start, shown as a pen mark while the model thinks (null: don't show one). */
  thinkingAt: { x: number; y: number } | null;
  preview: Preview | null;
  notice: Notice;
  /** Bumps on every notice, so the UI can show the same notice twice in a row. */
  noticeId: number;
}

export interface SessionDeps {
  decide(ctx: DecideContext): Promise<DecideResult>;
  board: BoardPort;
  clock: Clock;
}

/** Compare names loosely: case, punctuation and apostrophes ("Newton's" = "Newtons") do not matter. */
const norm = normText;

/** One undoable step: drawings it added and drawings it took away. */
interface Step {
  created: string[];
  removed: Removed | null;
}

/** Ops that can lose work: only on a confident, direct order. */
const DESTRUCTIVE = new Set<Op["op"]>(["clear", "remove"]);

export class BoardSession {
  private finals: { text: string; at: number }[] = [];
  private pending: string[] = [];
  /** True when `pending` ends at a sentence boundary (or the teacher paused): only then is it decided. */
  private ready = false;
  /** Words from a call the AI could not answer, tried again with the next call. */
  private carry = "";
  private carries = 0;
  /** An unfinished sentence already decided mid-speech that drew nothing: sent again with the rest of it. */
  private held = "";
  private heldAt = 0;
  /** The running call was started mid-sentence (SESSION.streamWords), not at a sentence end or pause. */
  private partial = false;
  private inFlight = false;
  private flushTimer: unknown = null;
  private retryTimer: unknown = null;
  private previewTimer: unknown = null;
  private history: Step[] = [];
  /** The last thing the teacher did was a camera order, so "go back" means the previous view, not undo. */
  private lastWasCamera = false;
  /** Interim command seen once (it must repeat in the next interim before it runs) and the one already run. */
  private interimCmd: FastCommand | null = null;
  private firedCmd: FastCommand | null = null;
  private listeners = new Set<(s: SessionState) => void>();
  private s: SessionState = { thinking: false, thinkingAt: null, preview: null, notice: null, noticeId: 0 };

  constructor(private readonly d: SessionDeps) {
    // Drawings already on the board (reload) can be undone too.
    this.history = d.board.items().map((i) => ({ created: [i.id], removed: null }));
  }

  get state(): SessionState {
    return this.s;
  }

  subscribe(fn: (s: SessionState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** A final transcript chunk. Decided at a sentence end, at UtteranceEnd, or after SESSION.flushMs of quiet. */
  onFinal(text: string, sentenceEnd: boolean) {
    const t = text.trim();
    if (!t) return;
    // A short order to the board runs here, without the model. Already run from the interim? Then just drop it.
    // A final can be the tail of an unfinished sentence ("... and then we" + "go back"): only camera orders,
    // which are harmless, may run then; anything that changes the board waits for a clean start.
    const midSentence = (this.pending.length > 0 && !this.ready) || this.liveHeld() !== "";
    const found = matchCommand(t);
    const cmd = found && (!midSentence || INTERIM_SAFE.has(found)) ? found : null;
    const fired = this.firedCmd;
    this.interimCmd = this.firedCmd = null;
    if (cmd) {
      if (cmd !== fired) this.runCommand(cmd);
      return;
    }
    this.finals.push({ text: t, at: this.d.clock.now() });
    this.pending.push(t);
    this.clearTimer("flushTimer");
    if (sentenceEnd) void this.trigger();
    else {
      this.ready = false; // mid-sentence: wait for the rest
      this.flushTimer = this.d.clock.setTimeout(() => void this.trigger(), SESSION.flushMs);
      // A long run-on sentence: don't make them stop talking before anything is drawn.
      if (wordCount(this.pending.join(" ")) >= SESSION.streamWords) void this.trigger(true);
    }
  }

  /**
   * Interim words: still mid-sentence, so push the quiet-flush back. A harmless camera order seen in two
   * interims in a row runs at once, without waiting for the final (interim text can still change).
   */
  onSpeech(text = "") {
    const cmd = matchCommand(text);
    if (cmd && INTERIM_SAFE.has(cmd)) {
      if (cmd === this.interimCmd && cmd !== this.firedCmd) {
        this.firedCmd = cmd;
        this.runCommand(cmd);
      }
      this.interimCmd = cmd;
    } else this.interimCmd = null;
    if (!this.flushTimer) return;
    this.d.clock.clearTimeout(this.flushTimer);
    this.flushTimer = this.d.clock.setTimeout(() => void this.trigger(), SESSION.flushMs);
  }

  /** Deepgram's UtteranceEnd: the teacher paused, decide whatever is pending. */
  onUtteranceEnd() {
    if (this.pending.length) void this.trigger();
    else this.held = ""; // the utterance is over: what was held was already decided once
  }

  /** Held words, unless the speaker has been quiet longer than a flush since: then that sentence is over. */
  private liveHeld(): string {
    if (this.held && this.d.clock.now() - this.heldAt > SESSION.flushMs) this.held = "";
    return this.held;
  }

  /** Tab: draw the preview. */
  accept(): boolean {
    const p = this.s.preview;
    if (!p) return false;
    this.clearPreview();
    this.commit(p.items, p.replace, p.replaces);
    return true;
  }

  /** Esc: drop the preview. */
  dismiss(): boolean {
    if (!this.s.preview) return false;
    this.clearPreview();
    return true;
  }

  /** Z or "scratch that": take back the last step (a drawing, a removal or a cleared board) that still applies. */
  undo(): boolean {
    this.lastWasCamera = false;
    while (this.history.length) {
      const step = this.history.pop()!;
      const took = step.created.length ? this.d.board.remove(step.created) : null;
      if (step.removed) this.d.board.restore(step.removed);
      if (took || step.removed) {
        this.set({ notice: "undone" });
        return true;
      }
    }
    this.set({ notice: "nothing_to_undo" });
    return false;
  }

  /** A short order matched by the browser grammar (commands.ts). */
  runCommand(cmd: FastCommand) {
    if (cmd === "undo") this.undo();
    else if (cmd === "focus") {
      // "Focus on this": the newest drawing still on the board.
      const id = this.lastCreated() ?? this.d.board.items().at(-1)?.id;
      if (id) this.run({ op: "zoom_to", target: { id } });
      else this.set({ notice: "not_found" });
    } else this.run({ op: cmd });
  }

  private run(op: Op) {
    switch (op.op) {
      case "clear":
      case "remove": {
        const r = "target" in op ? this.d.board.remove([op.target.id]) : this.d.board.clear();
        this.lastWasCamera = false;
        if (!r) return this.set({ notice: op.op === "clear" ? "nothing_to_undo" : "not_found" });
        this.history.push({ created: [], removed: r });
        return this.set({ notice: op.op === "clear" ? "cleared" : "removed" });
      }
      case "back":
        // "Go back" after a camera order = the previous view; otherwise it takes back the last drawing.
        if (this.lastWasCamera && this.d.board.camera("back")) return;
        this.undo();
        return;
      case "zoom_in":
      case "zoom_out":
      case "zoom_fit":
        this.lastWasCamera = this.d.board.camera(op.op) || this.lastWasCamera;
        return;
      case "zoom_to":
      case "highlight": {
        const ok = op.op === "zoom_to" ? this.d.board.zoomTo(op.target) : this.d.board.highlight(op.target);
        if (ok) this.lastWasCamera = true;
        else this.set({ notice: "not_found" });
        return;
      }
      case "enlarge":
      case "shrink":
        if (!this.d.board.scale(op.target, op.op === "enlarge" ? SESSION.scaleBy : 1 / SESSION.scaleBy)) this.set({ notice: "not_found" });
        return;
    }
  }

  dispose() {
    this.clearTimer("flushTimer");
    this.clearTimer("retryTimer");
    this.clearTimer("previewTimer");
    this.listeners.clear();
  }

  private clearTimer(k: "flushTimer" | "retryTimer" | "previewTimer") {
    if (this[k]) this.d.clock.clearTimeout(this[k]);
    this[k] = null;
  }

  /** `partial`: decide an unfinished sentence now (SESSION.streamWords); otherwise everything pending is ready. */
  private async trigger(partial = false) {
    if (!partial) {
      this.clearTimer("flushTimer");
      this.ready = true;
      if (!this.pending.length && !this.carry) this.held = ""; // quiet with nothing new: that sentence is over
    }
    if (this.inFlight) return; // the running loop picks up what is ready (or long enough) when its call ends
    this.partial = partial;
    this.inFlight = true;
    this.set({ thinking: true, thinkingAt: this.nextSpot() });
    try {
      await this.loop();
    } finally {
      // Whatever happens, the session must keep listening: never leave it stuck on "Drawing…".
      this.inFlight = false;
      this.set({ thinking: false, thinkingAt: null });
    }
  }

  private async loop() {
    while ((this.ready || this.partial) && (this.pending.length || this.carry)) {
      this.clearTimer("retryTimer");
      const partial = !this.ready;
      this.partial = false;
      const said = this.pending.splice(0).join(" ");
      const fresh = [this.carry, this.liveHeld(), said].filter(Boolean).join(" ");
      this.carry = this.held = "";
      const r = await this.d.decide(this.context(fresh)).catch((): DecideResult => ({ ok: false, error: "failed" }));
      if (r.ok) {
        this.carries = 0;
        let acted = false;
        try {
          acted = this.apply(r.decision);
        } catch {
          this.set({ notice: "draw_failed" }); // model-made input the board could not draw
        }
        // Half a sentence that drew nothing yet: decide it again with the rest of the sentence.
        if (partial && !acted) {
          this.held = fresh.split(/\s+/).slice(-SESSION.heldWords).join(" ");
          this.heldAt = this.d.clock.now();
        }
        // More of the run-on arrived during the call: keep up with them, don't wait for the full stop.
        if (!this.ready && wordCount(this.pending.join(" ")) >= SESSION.streamWords) this.partial = true;
        continue;
      }
      this.set({ notice: r.error === "failed" ? "ai_failed" : r.error === "quota" ? "ai_quota" : "ai_busy" });
      if (r.error === "quota") break; // hours, not seconds: drop the line, don't queue retries
      if (this.carries < SESSION.maxCarries) {
        this.carries++;
        this.carry = fresh;
      } else this.carries = 0; // give up on those words; never an ever-growing backlog
      if (this.pending.length && this.ready) continue; // more finished speech already waiting: go now
      if (this.carry) {
        // No new speech coming? Try again shortly instead of waiting for the next sentence.
        this.retryTimer = this.d.clock.setTimeout(() => {
          this.retryTimer = null;
          if (this.pending.length === 0) void this.trigger();
        }, SESSION.retryMs);
      }
      break;
    }
  }

  private context(fresh: string): DecideContext {
    const from = this.d.clock.now() - SESSION.recentMs;
    this.finals = this.finals.filter((f) => f.at >= from);
    let recent = this.finals.map((f) => f.text).join(" ");
    if (recent.length > SESSION.recentChars) recent = recent.slice(-SESSION.recentChars);
    return { recent, fresh: fresh.slice(-2000), board: this.d.board.items().slice(-SESSION.boardItems) };
  }

  /** True when the decision did something on the board (a drawing, a preview, an order or an undo). */
  private apply(d: Decision): boolean {
    if (d.action === "none" || d.confidence < SESSION.previewAt) return false;
    if (d.action === "undo") {
      if (d.confidence < SESSION.commitAt) return false;
      this.undo();
      return true;
    }
    // Orders run first ("draw X and point out Y" needs X before Y only when Y is X: the model orders ops after).
    let ran = false;
    for (const op of d.ops ?? []) if (!DESTRUCTIVE.has(op.op) || d.confidence >= SESSION.commitAt) { this.run(op); ran = true; }
    if (d.action === "command") return ran;
    const replace = d.action === "replace_last";
    // The model was told not to redraw; this catches it when it does.
    // Same kind and same name only: a heading and a formula may share a title and are not duplicates.
    const recent = this.d.board.items().slice(-SESSION.boardItems);
    const keys = new Set(recent.map((b) => b.key).filter(Boolean));
    const names = new Set(recent.map((b) => `${b.kind}:${norm(b.title)}`));
    const items = replace ? d.items : d.items.filter((i) => !keys.has(itemKey(i)) && !names.has(`${i.kind}:${norm(itemTitle(i))}`));
    if (items.length === 0) return ran;
    if (d.confidence >= SESSION.commitAt) {
      this.clearPreview();
      this.commit(items, replace, d.replaces);
    } else this.showPreview(items, replace, d.replaces);
    return true;
  }

  /** Top-left of where a drawing would go next; null if the board can't say. */
  private nextSpot(): { x: number; y: number } | null {
    try {
      const r = this.d.board.slotFor({ kind: "note", style: "text", text: "…" });
      return { x: r.x, y: r.y };
    } catch {
      return null;
    }
  }

  /** The newest AI drawing still on the board. */
  private lastCreated(): string | undefined {
    const live = new Set(this.d.board.items().map((i) => i.id));
    for (let i = this.history.length - 1; i >= 0; i--) {
      const id = this.history[i]!.created.findLast((c) => live.has(c));
      if (id) return id;
    }
  }

  /** Draws items in the order they were said; a correction replaces the target (default: the last AI drawing). */
  private commit(items: Item[], replace: boolean, replaces?: Target) {
    this.lastWasCamera = false;
    let removed: Removed | null = null;
    if (replace) {
      const id = replaces?.id ?? this.lastCreated();
      if (id) removed = this.d.board.remove([id]);
    }
    const created: string[] = [];
    for (const item of items) {
      let id: string | null = null;
      try {
        id = this.d.board.create(item);
      } catch {
        id = null; // one bad item never stops the others
      }
      if (id) created.push(id);
      else this.set({ notice: "draw_failed" });
    }
    if (created.length || removed) this.history.push({ created, removed });
    if (created.length) this.d.board.reveal(created);
  }

  private showPreview(items: Item[], replace: boolean, replaces?: Target) {
    this.clearPreview();
    const expiresAt = this.d.clock.now() + SESSION.previewMs;
    this.previewTimer = this.d.clock.setTimeout(() => this.clearPreview(), SESSION.previewMs);
    const at = this.d.board.slotFor(items[0]!);
    this.d.board.focus(at); // a preview off screen is a preview nobody can accept
    this.set({ preview: { items, title: items.map(itemTitle).join(" + "), replace, ...(replaces ? { replaces } : {}), at, expiresAt } });
  }

  private clearPreview() {
    this.clearTimer("previewTimer");
    if (this.s.preview) this.set({ preview: null });
  }

  private set(patch: Partial<SessionState>) {
    this.s = { ...this.s, ...patch, noticeId: this.s.noticeId + (patch.notice ? 1 : 0) };
    for (const l of this.listeners) l(this.s);
  }
}
