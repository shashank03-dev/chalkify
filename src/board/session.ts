// BoardSession: finished sentences in, drawings out. One decision call at a time; speech that arrives
// meanwhile is merged into the next call, so every utterance is decided exactly once.
import type { BoardItem, DecideContext, DecideResult, Decision, Item } from "./types";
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
} as const;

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
  /** Removes an AI drawing. False if it no longer exists. */
  remove(id: string): boolean;
  /** Brings a spot into view (same rules as following a new drawing), e.g. for a preview. */
  focus(at: { x: number; y: number; w: number; h: number }): void;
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
  at: { x: number; y: number; w: number; h: number };
  expiresAt: number;
}

export type Notice = "ai_busy" | "ai_failed" | "undone" | "nothing_to_undo" | "draw_failed" | null;

export interface SessionState {
  thinking: boolean;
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

export class BoardSession {
  private finals: { text: string; at: number }[] = [];
  private pending: string[] = [];
  /** True when `pending` ends at a sentence boundary (or the teacher paused): only then is it decided. */
  private ready = false;
  /** Words from a call the AI could not answer, tried again with the next call. */
  private carry = "";
  private carries = 0;
  private inFlight = false;
  private flushTimer: unknown = null;
  private retryTimer: unknown = null;
  private previewTimer: unknown = null;
  private aiIds: string[] = [];
  private listeners = new Set<(s: SessionState) => void>();
  private s: SessionState = { thinking: false, preview: null, notice: null, noticeId: 0 };

  constructor(private readonly d: SessionDeps) {
    // Drawings already on the board (reload) can be undone too.
    this.aiIds = d.board.items().map((i) => i.id);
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
    this.finals.push({ text: t, at: this.d.clock.now() });
    this.pending.push(t);
    this.clearTimer("flushTimer");
    if (sentenceEnd) void this.trigger();
    else {
      this.ready = false; // mid-sentence: wait for the rest
      this.flushTimer = this.d.clock.setTimeout(() => void this.trigger(), SESSION.flushMs);
    }
  }

  /** Interim words: still mid-sentence, so push the quiet-flush back. */
  onSpeech() {
    if (!this.flushTimer) return;
    this.d.clock.clearTimeout(this.flushTimer);
    this.flushTimer = this.d.clock.setTimeout(() => void this.trigger(), SESSION.flushMs);
  }

  /** Deepgram's UtteranceEnd: the teacher paused, decide whatever is pending. */
  onUtteranceEnd() {
    if (this.pending.length) void this.trigger();
  }

  /** Tab: draw the preview. */
  accept(): boolean {
    const p = this.s.preview;
    if (!p) return false;
    this.clearPreview();
    this.commit(p.items, p.replace);
    return true;
  }

  /** Esc: drop the preview. */
  dismiss(): boolean {
    if (!this.s.preview) return false;
    this.clearPreview();
    return true;
  }

  /** Z or "scratch that": remove the last AI drawing that still exists. */
  undo(): boolean {
    while (this.aiIds.length) {
      const id = this.aiIds.pop()!;
      if (this.d.board.remove(id)) {
        this.set({ notice: "undone" });
        return true;
      }
    }
    this.set({ notice: "nothing_to_undo" });
    return false;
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

  private async trigger() {
    this.clearTimer("flushTimer");
    this.ready = true;
    if (this.inFlight) return; // the running loop picks up what is ready when its call ends
    this.inFlight = true;
    this.set({ thinking: true });
    try {
      await this.loop();
    } finally {
      // Whatever happens, the session must keep listening: never leave it stuck on "Drawing…".
      this.inFlight = false;
      this.set({ thinking: false });
    }
  }

  private async loop() {
    while (this.ready && (this.pending.length || this.carry)) {
      this.clearTimer("retryTimer");
      const said = this.pending.splice(0).join(" ");
      const fresh = [this.carry, said].filter(Boolean).join(" ");
      this.carry = "";
      const r = await this.d.decide(this.context(fresh)).catch((): DecideResult => ({ ok: false, error: "failed" }));
      if (r.ok) {
        this.carries = 0;
        try {
          this.apply(r.decision);
        } catch {
          this.set({ notice: "draw_failed" }); // model-made input the board could not draw
        }
        continue;
      }
      this.set({ notice: r.error === "failed" ? "ai_failed" : "ai_busy" });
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

  private apply(d: Decision) {
    if (d.action === "none" || d.confidence < SESSION.previewAt) return;
    if (d.action === "undo") {
      if (d.confidence >= SESSION.commitAt) this.undo();
      return;
    }
    const replace = d.action === "replace_last";
    // The model was told not to redraw; this catches it when it does.
    // Same kind and same name only: a heading and a formula may share a title and are not duplicates.
    const recent = this.d.board.items().slice(-SESSION.boardItems);
    const keys = new Set(recent.map((b) => b.key).filter(Boolean));
    const names = new Set(recent.map((b) => `${b.kind}:${norm(b.title)}`));
    const items = replace ? d.items : d.items.filter((i) => !keys.has(itemKey(i)) && !names.has(`${i.kind}:${norm(itemTitle(i))}`));
    if (items.length === 0) return;
    if (d.confidence >= SESSION.commitAt) {
      this.clearPreview();
      this.commit(items, replace);
    } else this.showPreview(items, replace);
  }

  /** Draws items in the order they were said; a correction replaces the last AI drawing with the first. */
  private commit(items: Item[], replace: boolean) {
    if (replace) {
      const last = this.aiIds.pop();
      if (last) this.d.board.remove(last);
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
    this.aiIds.push(...created);
    if (created.length) this.d.board.reveal(created);
  }

  private showPreview(items: Item[], replace: boolean) {
    this.clearPreview();
    const expiresAt = this.d.clock.now() + SESSION.previewMs;
    this.previewTimer = this.d.clock.setTimeout(() => this.clearPreview(), SESSION.previewMs);
    const at = this.d.board.slotFor(items[0]!);
    this.d.board.focus(at); // a preview off screen is a preview nobody can accept
    this.set({ preview: { items, title: items.map(itemTitle).join(" + "), replace, at, expiresAt } });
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
