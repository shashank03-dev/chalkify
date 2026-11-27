// BoardSession: speech in, board actions out. One AI call at a time; speech that arrives meanwhile is merged into
// the next call, so every utterance is decided exactly once. The AI answers with a Plan (tool calls, plan.ts);
// the session carries it out step by step, keeps one undo step per plan, and reports what it did.
import type { Tone } from "@/library/design";
import { closingLook, lookOf as openingLook, OPENING, openingSteps, STAGES as STAGES_ORDER, stageOf, type OpeningCues, type OpeningLook, type OpeningStage } from "@/demo/opening";
import { MOTION } from "@/canvas/animation/motion";
import { namedIn, type TeamCues, type TeamDrawing } from "@/demo/team";
import { CLOSING, closingSaid, pickRecap, topicSaid, type ClosingCues } from "@/demo/closing";
import { INTERIM_SAFE, matchCommand, type FastCommand } from "./commands";
import { isDestructive, type DiagramEdge, type DiagramNode, type Motion, type Plan, type PlanTarget, type Relation } from "./plan";
import type { BoardItem, DecideContext, DecideResult, Item, Target } from "./types";
import { connectKey, itemKey, itemTitle, normText, notesText, SENT, type TopicNotes } from "./types";

export const SESSION = {
  /** Erasing (one drawing or the whole board) needs this much certainty: it can lose work. */
  commitAt: 0.8,
  /** Below this the AI is guessing: nothing is done, and the activity line says so. */
  minSure: 0.5,
  recentMs: 30_000,
  recentChars: 1500,
  /** Speech before RECENT sent as EARLIER: its opening (the topic is usually announced there) and its latest part. */
  earlierHead: 600,
  earlierTail: 1100,
  /** Drawings listed to the model (the whole board, newest last), and how many of the newest also list their parts. */
  boardItems: 20,
  partsFor: 8,
  /** Repeat check: a drawing the same as one of the newest this many is not drawn again. */
  repeatWindow: 8,
  /** A final with no sentence end still gets decided after this much quiet (UtteranceEnd usually comes first). */
  flushMs: 4000,
  /** After "AI busy" with no new speech, try the same words again after this long. */
  retryMs: 2500,
  /** A line the AI could not answer is tried at most this many more times. */
  maxCarries: 2,
  /**
   * Draw while they keep talking: once this many words of an unfinished sentence are waiting, decide them now
   * instead of waiting for the sentence end or a pause. Words that drew nothing are carried into the next call,
   * so a thought split across two calls is still seen whole.
   */
  streamWords: 10,
  /** Held half-sentence words kept at most (the newest), so a run-on that never draws can't grow the request. */
  heldWords: 40,
  /**
   * A demo stays alive while the presenter talks: a packet runs the newest diagram's arrows at most this often, and
   * not until this long after the board last acted (its own drawing or flow plays first). A part named again rings
   * at most once in mentionMs, and at most mentionMax parts ring per line.
   */
  packetMs: 5000,
  settleMs: 5000,
  mentionMs: 8000,
  mentionMax: 2,
} as const;

/** The line asks the board to point at something itself: the AI's red ring answers it, so no mention ring too. */
const POINTING = /\b(point|highlight|circle|show me|zoom)/;

const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** What the board hands back when drawings are removed or about to change, so undo can put them back. Opaque. */
export type Removed = { readonly ids: string[] };

export type Rect = { x: number; y: number; w: number; h: number };
/** Where a new or moved drawing goes, relative to a drawing on the board. */
export interface PortPlacement { relation: Relation; of: Target }
export interface PortChange { at?: PortPlacement; size?: "bigger" | "smaller"; color?: Tone; label?: string }

/** The board as the session needs it. The tldraw implementation lives in tldrawPort.ts. */
export interface BoardPort {
  /** AI drawings on the board, oldest first. */
  items(): BoardItem[];
  /** Where `item` would go next (for the pen mark while the AI thinks). */
  slotFor(item: Item): Rect;
  /** Places and draws (with its draw-in) one item, in reading order or relative to another drawing. Its id, or null. */
  create(item: Item, at?: PortPlacement): string | null;
  /** Removes one node from a diagram (and the arrows to it); false when that part can't be removed. */
  removePart(t: Target): boolean;
  /** Grows a diagram on the board with new nodes and arrows; only the new parts draw in. False if it can't. */
  addTo(t: Target, nodes: DiagramNode[], edges: DiagramEdge[]): boolean;
  /** An arrow between two drawings. Its id, or null. */
  connect(from: Target, to: Target, label?: string): string | null;
  /** Moves, resizes, recolours or rewrites a drawing (and anything placed inside or around it). */
  change(t: Target, c: PortChange): boolean;
  /** Motion that matches the meaning (point = the red ring). */
  animate(t: Target, motion: Motion): boolean;
  /**
   * A demo's opening (or closing) step: drawn the first time (at `at`, else in reading order), then that drawing
   * morphs into each next step. Its id.
   */
  open(look: OpeningLook, at?: PortPlacement): string | null;
  /** A demo's recap row: a small picture of each of these drawings, captioned. Its id. */
  recap(picks: { id: string; title: string }[]): string | null;
  /** A demo's team, all members named so far: drawn the first time, then only the new members draw in. Its id. */
  team(t: TeamDrawing): string | null;
  /** Background motion in a demo (no camera move, none under reduced motion): a packet on the arrows, or a part named. */
  ambient(t: Target, kind: "packet" | "mention", color?: string): boolean;
  /** Frames these drawings together with the camera (one move for everything a plan drew); `force`: even right after a camera move. */
  reveal(ids: string[], force?: boolean): void;
  /** Removes drawings (and what was placed inside or around them); null when none of them exist any more. */
  remove(ids: string[]): Removed | null;
  /** Removes everything on the board (hand drawings too); null when it was already empty. */
  clear(): Removed | null;
  /** The drawings as they are now, before a change, so undo can put them back; null when none exist. */
  snapshot(ids: string[]): Removed | null;
  /** Of a snapshot, only the drawings that differ from it now; null when none do. */
  trim(r: Removed): Removed | null;
  /** Puts drawings back exactly as they were (recreated if removed, reverted if changed), without replaying draw-in. */
  restore(r: Removed): void;
  /** Camera orders. "back" returns to the view before the last camera order; false when there is none. */
  camera(op: "zoom_in" | "zoom_out" | "zoom_fit" | "back"): boolean;
  /** Frames a drawing or one of its parts, even if the teacher just moved the board (they asked). */
  zoomTo(t: Target): boolean;
  /** A short name for a drawing or part, for the activity line ("the circle", "server"). */
  nameOf(t: Target): string;
}

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(t: unknown): void;
}

export type Notice = "ai_busy" | "ai_failed" | "ai_quota" | "undone" | "nothing_to_undo" | "draw_failed" | "cleared" | "removed" | "not_found" | null;

/** One thing the board did (or refused) for a line of speech, shown in the activity line. */
export type Did =
  | { k: "drew" | "added" | "connected" | "moved" | "resized" | "recoloured" | "relabelled" | "zoomed" | "erased"; what: string }
  | { k: "animated"; what: string; motion: Motion }
  | { k: "cleared" | "undid" | "camera" | "unsure" | "missing" | "repeat" | "failed" | "whole_only" };

/** What the board did for the last line it acted on: the words, then each result. */
export interface Activity { id: number; said: string; did: Did[] }

export interface SessionState {
  thinking: boolean;
  /** Where the next drawing would start, shown as a pen mark while the model thinks (null: don't show one). */
  thinkingAt: { x: number; y: number } | null;
  notice: Notice;
  /** Bumps on every notice, so the UI can show the same notice twice in a row. */
  noticeId: number;
  activity: Activity | null;
}

export interface SessionDeps {
  decide(ctx: DecideContext): Promise<DecideResult>;
  /** Looks a lesson topic up on the web in the background (src/server/research.ts); optional. */
  research?(topic: string): Promise<TopicNotes | null>;
  board: BoardPort;
  clock: Clock;
}

/**
 * A board line cut to what the decide route accepts (SENT): a long title is shortened, a part whose id is too long
 * is left out (its id must come back exactly as stored), and the content key stays here (only the repeat check
 * needs it). Without this, one long note or formula made every later request fail.
 */
const sendable = ({ key: _key, ...b }: BoardItem): BoardItem => ({
  ...b, title: b.title.slice(0, SENT.title),
  ...(b.parts ? { parts: b.parts.filter((p) => p.id.length <= SENT.partId).map((p) => ({ id: p.id, label: p.label.slice(0, SENT.partLabel) })) } : {}),
});

/** Compare names loosely: case, punctuation and apostrophes ("Newton's" = "Newtons") do not matter. */
const norm = normText;
/** `name` said as whole words in `text` ("the app server" says "App server"; "servers" does not say "server"). */
const saidIn = (text: string, name: string) => !!norm(name) && ` ${norm(text)} `.includes(` ${norm(name)} `);

/** What a demo's background motion needs from its pack: each part's names, and the brand colour. */
export interface DemoLook { names: { label: string; aliases: string[] }[]; brand?: string; opening?: OpeningCues; team?: TeamCues; closing?: ClosingCues }

/** One undoable step: drawings it added, drawings it took away, and drawings as they were before it changed them. */
interface Step {
  created: string[];
  removed: Removed[];
  before: Removed[];
}

export class BoardSession {
  private finals: { text: string; at: number }[] = [];
  /** Everything said this session that has left RECENT, oldest first (only its head and tail are ever sent). */
  private before: string[] = [];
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
  private history: Step[] = [];
  /** The last thing the teacher did was a camera order, so "go back" means the previous view, not undo. */
  private lastWasCamera = false;
  /** Interim command seen once (it must repeat in the next interim before it runs) and the one already run. */
  private interimCmd: FastCommand | null = null;
  private firedCmd: FastCommand | null = null;
  private listeners = new Set<(s: SessionState) => void>();
  private s: SessionState = { thinking: false, thinkingAt: null, notice: null, noticeId: 0, activity: null };
  /** The Demo Pack this board runs, named in every decide request (the server adds its brief). */
  private pack: string | null = null;
  /** The pack's part names (label and aliases) and brand colour, for the background motion. */
  private demo: DemoLook = { names: [] };
  private lastPacket = -Infinity;
  /** The opening reached "Up next": it never starts again this session (erasing the board doesn't restart it). */
  private openingDone = false;
  /** Opening steps waiting their turn (a line that said several plays them one after another). */
  private openingTimers: unknown[] = [];
  /** The talk topic being presented (its index in the pack's topics), and the topic each drawing was made in. */
  private topicNow: number | null = null;
  private topicOf = new Map<string, number | null>();
  /** The closing started (once a session), and its steps still waiting. */
  private closingStarted = false;
  private closingTimers: unknown[] = [];
  private lastActed = -Infinity;
  private mentioned = new Map<string, number>();
  /** The lesson topic last looked up, and its notes once they came back (sent with every later request). */
  private notesTopic: string | null = null;
  private notes: string | null = null;
  private activityId = 0;

  constructor(private readonly d: SessionDeps) {
    // Drawings already on the board (reload) can be undone too.
    this.history = d.board.items().map((i) => ({ created: [i.id], removed: [], before: [] }));
  }

  get state(): SessionState {
    return this.s;
  }

  /** Runs this board as a product demo with the named Demo Pack (checked and loaded by the page). */
  setPack(name: string | null, look: DemoLook = { names: [] }) {
    this.pack = name;
    this.demo = look;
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
    this.alive(t);
    this.opening(t);
    this.teamIntro(t);
    const k = this.demo.closing ? topicSaid(this.demo.closing, t) : null;
    if (k !== null) this.topicNow = k;
    this.closing(t);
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
    this.alive();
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

  /** Z or "scratch that": take back the last step (drawings, removals, a cleared board or changes) that still applies. */
  undo(): boolean {
    this.lastWasCamera = false;
    // Opening and closing steps still waiting are part of what is being taken back; a closing no longer on the board
    // can start again.
    for (const t of this.openingTimers) this.d.clock.clearTimeout(t);
    this.openingTimers = [];
    for (const t of this.closingTimers) this.d.clock.clearTimeout(t);
    this.closingTimers = [];
    const done = this.undoStep();
    this.closingStarted = this.d.board.items().some((i) => i.kind === "closing");
    return done;
  }

  private undoStep(): boolean {
    while (this.history.length) {
      const step = this.history.pop()!;
      // Newest first, so each drawing ends as it was before the plan (not after its first change); erased ones
      // come back before their old state is put back; what the plan drew goes last (even if a snapshot held it).
      for (const r of [...step.removed].reverse()) this.d.board.restore(r);
      for (const r of [...step.before].reverse()) this.d.board.restore(r);
      const took = step.created.length ? this.d.board.remove(step.created) : null;
      if (took || step.removed.length || step.before.length) {
        this.set({ notice: "undone" });
        return true;
      }
    }
    this.set({ notice: "nothing_to_undo" });
    return false;
  }

  /** A short order matched by the browser grammar (commands.ts), run without the AI. */
  runCommand(cmd: FastCommand) {
    switch (cmd) {
      case "undo":
        this.undo();
        return;
      case "clear": {
        const r = this.d.board.clear();
        this.lastWasCamera = false;
        if (!r) return this.set({ notice: "nothing_to_undo" });
        this.history.push({ created: [], removed: [r], before: [] });
        return this.set({ notice: "cleared" });
      }
      case "back":
        // "Go back" after a camera order = the previous view; otherwise it takes back the last drawing.
        if (this.lastWasCamera && this.d.board.camera("back")) return;
        this.undo();
        return;
      case "focus": {
        // "Focus on this": the newest drawing still on the board.
        const id = this.lastCreated() ?? this.d.board.items().at(-1)?.id;
        if (id && this.d.board.zoomTo({ id })) this.lastWasCamera = true;
        else this.set({ notice: "not_found" });
        return;
      }
      default:
        this.lastWasCamera = this.d.board.camera(cmd) || this.lastWasCamera;
    }
  }

  dispose() {
    this.clearTimer("flushTimer");
    this.clearTimer("retryTimer");
    for (const t of [...this.openingTimers, ...this.closingTimers]) this.d.clock.clearTimeout(t);
    this.openingTimers = this.closingTimers = [];
    this.listeners.clear();
  }

  private clearTimer(k: "flushTimer" | "retryTimer") {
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
      const r = await this.d.decide(this.context(fresh, partial)).catch((): DecideResult => ({ ok: false, error: "failed" }));
      if (r.ok) {
        this.carries = 0;
        let acted = false;
        try {
          acted = this.execute(r.plan, fresh);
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

  private context(fresh: string, unfinished: boolean): DecideContext {
    const from = this.d.clock.now() - SESSION.recentMs;
    this.before.push(...this.finals.filter((f) => f.at < from).map((f) => f.text));
    this.finals = this.finals.filter((f) => f.at >= from);
    let recent = this.finals.map((f) => f.text).join(" ");
    if (recent.length > SESSION.recentChars) recent = recent.slice(-SESSION.recentChars);
    const all = this.before.join(" "), { earlierHead: head, earlierTail: tail } = SESSION;
    const earlier = all.length > head + tail ? `${all.slice(0, head)} … ${all.slice(-tail)}` : all;
    // Keep only what can still be sent: the opening and the latest part.
    if (all.length > 4 * (head + tail)) this.before = [all.slice(0, head), all.slice(-tail)];
    const items = this.d.board.items().slice(-SESSION.boardItems).map(sendable);
    // Parts only for the newest drawings: older ones are listed by name (still a ref the model can use).
    const board = items.map((b, i) => (i < items.length - SESSION.partsFor ? (({ parts: _p, ...rest }) => rest)(b) : b));
    return { recent, fresh: fresh.slice(-2000), board, ...(earlier ? { earlier } : {}), ...(this.pack ? { pack: this.pack } : {}), ...(this.notes ? { notes: this.notes } : {}), ...(unfinished ? { unfinished: true } : {}) };
  }

  /**
   * Carries out a plan, step by step, in order. Every step is checked again here against the live board (a target
   * may be gone); a failed step never stops the others. One undo step for the whole plan. True if anything ran.
   */
  private execute(plan: Plan, said: string): boolean {
    // The board draws the opening and the team itself: the model's own copy of their words (a heading, a name note,
    // a picture titled with the tagline) is dropped, so they are never drawn twice. Only words and pictures: a diagram
    // is content even when its title is the topic's (seen live: the "How it listens" system diagram).
    const echo = this.openingEcho();
    if (echo) plan = { ...plan, steps: plan.steps.filter((s) => s.do !== "draw" || (s.item.kind !== "note" && s.item.kind !== "doodle" && s.item.kind !== "sketch") || !echo(itemTitle(s.item))) };
    if (!plan.steps.length) return false;
    if (plan.sure < SESSION.minSure) {
      this.report(said, [{ k: "unsure" }]);
      return false;
    }
    this.lastActed = this.d.clock.now();
    const board = this.d.board;
    const refs = new Map<string, string>();
    const resolve = (t: PlanTarget): Target | null => {
      if (!("ref" in t)) return t;
      const id = refs.get(t.ref);
      return id ? (t.part ? { id, part: t.part } : { id }) : null;
    };
    const step: Step = { created: [], removed: [], before: [] };
    const did: Did[] = [];
    let moved = false; // the plan moved the camera itself: don't also follow the new drawings
    let guessed = false; // an erase was skipped as not sure enough: the activity line says so
    // The AI was told not to redraw; this catches it when it does. Same kind and same name only.
    const recent = board.items().slice(-SESSION.repeatWindow);
    const keys = new Set(recent.map((b) => b.key).filter(Boolean));
    const names = new Set(recent.map((b) => `${b.kind}:${norm(b.title)}`));
    // "Draw another circle", "one more box": a second plain shape was asked for, so it is not a repeat. Only shapes:
    // "another way to see Newton's law" must not let the same formula be drawn twice.
    const more = /\b(another|one more)\b/.test(norm(said));
    const keep = (r: Removed | null) => r && step.before.push(r);
    // A step can push other drawings aside and re-route arrows. Everything is snapshotted before it and, once it
    // worked, only what it changed is kept: undo takes back this plan and nothing done by hand since.
    // What this plan drew is left out: undo removes it anyway.
    const tracked = <T>(run: () => T, worked: (r: T) => boolean): T => {
      const wide = board.snapshot(board.items().map((b) => b.id).filter((id) => !step.created.includes(id)));
      const r = run();
      if (wide && worked(r)) keep(board.trim(wide));
      return r;
    };

    for (const s of plan.steps) {
      if (isDestructive(s) && plan.sure < SESSION.commitAt) { guessed = true; continue; } // erasing needs a clear, direct order
      try {
        switch (s.do) {
          case "draw": {
            const at = s.at ? resolve(s.at.of) : null;
            if (s.at && !at) { did.push({ k: "missing" }); break; }
            if (!s.at && !(more && s.item.kind === "shape") && (keys.has(itemKey(s.item)) || names.has(`${s.item.kind}:${norm(itemTitle(s.item))}`))) { did.push({ k: "repeat" }); break; }
            // Placed by another drawing, it may push others aside; in reading order it never does.
            const id = at ? tracked(() => board.create(s.item, { relation: s.at!.relation, of: at }), (x) => !!x) : board.create(s.item);
            if (!id) { did.push({ k: "failed" }); break; }
            step.created.push(id);
            if (s.ref) refs.set(s.ref, id);
            did.push({ k: "drew", what: itemTitle(s.item) });
            if (s.item.kind === "note" && s.item.style === "heading") this.lookUp(s.item.text);
            break;
          }
          case "add_to": {
            const t = resolve(s.target);
            if (!t) { did.push({ k: "missing" }); break; }
            if (tracked(() => board.addTo(t, s.nodes, s.edges), (x) => x)) did.push({ k: "added", what: board.nameOf(t) });
            else did.push({ k: "failed" });
            break;
          }
          case "connect": {
            const from = resolve(s.from), to = resolve(s.to);
            if (from && to && board.items().some((b) => b.key === connectKey(from, to, s.label))) { did.push({ k: "repeat" }); break; }
            const id = from && to ? tracked(() => board.connect(from, to, s.label), (x) => !!x) : null; // may make room
            if (id) { step.created.push(id); did.push({ k: "connected", what: `${board.nameOf(from!)} → ${board.nameOf(to!)}` }); }
            else did.push({ k: from && to ? "failed" : "missing" });
            break;
          }
          case "change": {
            const t = resolve(s.target), of = s.at ? resolve(s.at.of) : null;
            if (!t || (s.at && !of)) { did.push({ k: "missing" }); break; }
            const ok = tracked(() => board.change(t, { ...(s.at ? { at: { relation: s.at.relation, of: of! } } : {}), ...(s.size ? { size: s.size } : {}), ...(s.color ? { color: s.color } : {}), ...(s.label ? { label: s.label } : {}) }), (x) => x);
            if (!ok) { did.push({ k: "failed" }); break; }
            const what = board.nameOf(t);
            did.push({ k: s.at ? "moved" : s.size ? "resized" : s.color ? "recoloured" : "relabelled", what });
            break;
          }
          case "animate": {
            const t = resolve(s.target);
            if (t && board.animate(t, s.motion)) { did.push({ k: "animated", what: board.nameOf(t), motion: s.motion }); moved ||= s.motion === "point"; }
            else did.push({ k: "missing" });
            break;
          }
          case "camera": {
            if (s.op === "zoom_to") {
              const t = s.target ? resolve(s.target) : null;
              if (t && board.zoomTo(t)) { did.push({ k: "zoomed", what: board.nameOf(t) }); moved = this.lastWasCamera = true; }
              else did.push({ k: "missing" });
            } else if (board.camera(s.op)) { did.push({ k: "camera" }); moved = this.lastWasCamera = true; }
            break;
          }
          case "erase": {
            if (s.what === "last") { if (this.undo()) did.push({ k: "undid" }); break; }
            const t = s.target ? resolve(s.target) : null;
            // One part: a diagram node can be taken out of its diagram; any other part never takes the whole drawing.
            if (t?.part) {
              const name = board.nameOf(t);
              did.push(tracked(() => board.removePart(t), (x) => x) ? { k: "erased", what: name } : { k: "whole_only" });
              break;
            }
            const what = t ? board.nameOf(t) : "";
            const r = s.what === "all" ? board.clear() : t ? board.remove([t.id]) : null;
            if (r) { step.removed.push(r); did.push(s.what === "all" ? { k: "cleared" } : { k: "erased", what }); }
            else did.push({ k: "missing" });
            break;
          }
        }
      } catch {
        did.push({ k: "failed" }); // one bad step never stops the others
      }
    }
    if (step.created.length || step.removed.length || step.before.length) {
      this.lastWasCamera = moved;
      this.history.push(step);
    }
    for (const id of step.created) this.topicOf.set(id, this.topicNow); // for the closing's recap
    if (step.created.length && !moved) board.reveal(step.created);
    if (guessed) did.push({ k: "unsure" });
    if (did.length) this.report(said, did);
    const nothingRan = new Set<Did["k"]>(["missing", "failed", "repeat", "whole_only", "unsure"]);
    return did.some((x) => !nothingRan.has(x.k));
  }

  /**
   * A topic heading was written: look the topic up in the background, so later drawings get its key things, icons
   * and links right. Not in a demo (its pack is the research), and once per topic; a new topic replaces the notes.
   */
  /** The opening step on the board now (null: not started; "next" once it has finished, even if erased since). */
  private openingAt(c: OpeningCues): OpeningStage | null {
    const o = this.d.board.items().find((i) => i.kind === "opening");
    if (o) return stageOf(c, o.title) ?? "next";
    return this.openingDone ? "next" : null;
  }

  /**
   * A demo's opening, played from the presenter's words (src/demo/opening.ts), no model call: the first step the line
   * says now, each further one after the one before has drawn and been read (OPENING.holdMs).
   */
  private opening(said: string) {
    const c = this.demo.opening;
    if (!this.pack || !c) return;
    const at = this.openingAt(c);
    // It only ever opens the talk: never once a topic, a drawing of the talk or the closing has begun (seen in a
    // run: "So, try Chalkify today" named the product and started an opening at the very end).
    const cl = this.demo.closing;
    const underway = this.topicNow !== null || this.closingStarted || (!!cl && closingSaid(cl, said)) ||
      this.d.board.items().some((i) => ["diagram", "doodle", "sketch", "component", "formula"].includes(i.kind));
    if (!at && underway) return;
    const steps = openingSteps(c, at, said);
    steps.forEach((stage, i) => {
      if (!i) return this.playOpening(c, stage, said);
      const t = this.d.clock.setTimeout(() => {
        this.openingTimers = this.openingTimers.filter((x) => x !== t);
        // Still on the board, and still ahead of the step there? A later line may have moved it on meanwhile, and an
        // opening erased since (by hand or by the AI) stays erased.
        const at = this.openingAt(c);
        if (at && STAGES_ORDER.indexOf(stage) > STAGES_ORDER.indexOf(at)) this.playOpening(c, stage, said);
      }, i * (OPENING.holdMs + MOTION.maxRevealMs));
      this.openingTimers.push(t);
    });
  }

  /** One opening step on the board, undoable on its own (Z puts the step before back, or removes the first). */
  private playOpening(c: OpeningCues, stage: OpeningStage, said: string) {
    const board = this.d.board;
    const look = openingLook(c, stage)!; // openingSteps only gives steps the pack has words for
    const had = board.items().some((i) => i.kind === "opening");
    const wide = had ? board.snapshot(board.items().map((b) => b.id)) : null;
    const id = board.open(look);
    if (!id) return;
    const changed = wide && board.trim(wide);
    this.history.push({ created: had ? [] : [id], removed: [], before: changed ? [changed] : [] });
    this.lastActed = this.d.clock.now();
    if (stage === "next") {
      this.openingDone = true;
      // "Up next: <topic>" starts that topic.
      const k = this.demo.closing?.topics.findIndex((t) => t.title === c.next!.title) ?? -1;
      if (k >= 0) this.topicNow = k;
    }
    board.reveal([id]);
    this.report(said, [{ k: "drew", what: look.text }]);
  }

  /**
   * Whether a drawing's title is words the board draws itself: the opening's (once it is on the board) and the team's
   * names and roles (once the team is). Null when neither is on the board.
   */
  private openingEcho(): ((title: string) => boolean) | null {
    const items = this.d.board.items(), o = this.demo.opening, t = this.demo.team, cl = this.demo.closing;
    const opening = !!o && items.some((i) => i.kind === "opening"), team = !!t && items.some((i) => i.kind === "team");
    const closing = !!cl && this.closingStarted;
    if (!opening && !team && !closing) return null;
    const own = new Set([
      ...(opening ? [o!.product, o!.saidAs, o!.problem, o!.line, o!.next?.title] : []),
      ...(closing ? [cl!.cta, cl!.product] : []),
      ...(team ? t!.members.flatMap((m) => [m.name, m.saidAs, m.role, m.role && `${m.name} ${m.role}`]) : []),
    ].filter((x): x is string => !!x).map(norm));
    return (title) => own.has(norm(title)) || (opening && norm(title).startsWith("up next"));
  }

  /**
   * A demo's team intro (src/demo/team.ts), from the presenter's words, no model call: each teammate the line names
   * joins the team drawing, in the order said. One undo step for the line.
   */
  private teamIntro(said: string) {
    const c = this.demo.team;
    if (!this.pack || !c) return;
    const board = this.d.board;
    const on = board.items().find((i) => i.kind === "team");
    const drawn = (on?.parts ?? []).map((p) => p.label);
    const fresh = namedIn(c, drawn, said);
    if (!fresh.length) return;
    const members = [...drawn.flatMap((n) => c.members.filter((m) => m.name === n)), ...fresh].map(({ saidAs: _said, ...m }) => m);
    const wide = on ? board.snapshot(board.items().map((b) => b.id)) : null;
    const id = board.team({ product: c.product, brand: c.brand, ...(c.logo ? { logo: c.logo } : {}), members });
    if (!id) return;
    const changed = wide && board.trim(wide);
    this.history.push({ created: on ? [] : [id], removed: [], before: changed ? [changed] : [] });
    this.lastActed = this.d.clock.now();
    board.reveal([id]);
    this.report(said, fresh.map((m) => ({ k: "drew", what: m.name })));
  }

  /**
   * A demo's closing, "Bookend" (src/demo/closing.ts), once, when the line says the call to action or a closing cue:
   * the whole board shows; then the recap row (one picture per topic) and the call to action draw under everything;
   * once it has been read, it turns back into the product name with the underline and logo.
   */
  private closing(said: string) {
    const c = this.demo.closing;
    if (!this.pack || !c || this.closingStarted || !closingSaid(c, said)) return;
    this.closingStarted = true;
    const board = this.d.board, clock = this.d.clock;
    board.camera("zoom_fit");
    this.report(said, [{ k: "camera" }]);
    const later = (ms: number, fn: () => void) => {
      const t = clock.setTimeout(() => { this.closingTimers = this.closingTimers.filter((x) => x !== t); fn(); }, ms);
      this.closingTimers.push(t);
    };
    later(CLOSING.showMs, () => {
      const items = board.items();
      const picks = pickRecap(c, items.map((i) => ({ id: i.id, kind: i.kind, topic: this.topicOf.get(i.id) ?? null })));
      const recap = picks.length ? board.recap(picks) : null;
      const lockup = board.open(closingLook(c, "cta"), recap ? { relation: "below", of: { id: recap } } : undefined);
      const created = [recap, lockup].filter((x): x is string => !!x);
      if (!created.length) return;
      this.history.push({ created, removed: [], before: [] });
      this.lastActed = clock.now();
      board.reveal(created, true); // right after "show everything": the camera would otherwise stay put
      this.report(said, [{ k: "drew", what: c.cta }]);
      if (lockup) later(MOTION.maxRevealMs + CLOSING.holdMs, () => {
        const wide = board.snapshot([lockup]);
        if (!wide) return; // taken off the board meanwhile
        board.open(closingLook(c, "end"));
        this.history.push({ created: [], removed: [], before: [board.trim(wide)!] }); // the lockup just changed
        this.lastActed = clock.now();
        this.report(said, [{ k: "drew", what: c.product }]);
      });
    });
  }

  /**
   * The board stays alive while a demo is presented (SESSION.packetMs): a packet runs the newest diagram on screen
   * and, for a final line (`said`), each part already drawn that it names (label or pack alias) rings and wiggles.
   */
  private alive(said?: string) {
    if (!this.pack) return;
    const now = this.d.clock.now(), board = this.d.board, color = this.demo.brand;
    const diagrams = board.items().filter((i) => i.kind === "diagram" && i.inView !== false && (i.parts?.length ?? 0) > 1);
    if (said && !POINTING.test(norm(said))) {
      let rung = 0;
      for (const d of diagrams) for (const p of d.parts!) {
        const key = `${d.id}.${p.id}`;
        const names = [p.label, ...(this.demo.names.find((n) => norm(n.label) === norm(p.label))?.aliases ?? [])];
        if (rung >= SESSION.mentionMax || now - (this.mentioned.get(key) ?? -Infinity) < SESSION.mentionMs || !names.some((n) => saidIn(said, n))) continue;
        if (board.ambient({ id: d.id, part: p.id }, "mention", color)) { this.mentioned.set(key, now); rung++; }
      }
    }
    const newest = diagrams.at(-1);
    if (!newest || now - this.lastPacket < SESSION.packetMs || now - this.lastActed < SESSION.settleMs) return;
    if (board.ambient({ id: newest.id }, "packet", color)) this.lastPacket = now;
  }

  private lookUp(topic: string) {
    if (this.pack || !this.d.research || norm(topic) === norm(this.notesTopic ?? "")) return;
    this.notesTopic = topic;
    this.notes = null;
    void this.d.research(topic).then(
      (n) => { if (this.notesTopic === topic && n) this.notes = notesText(n).slice(0, 1500); },
      () => undefined, // research is a bonus: a failure changes nothing
    );
  }

  private report(said: string, did: Did[]) {
    this.set({ activity: { id: ++this.activityId, said, did } });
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

  private set(patch: Partial<SessionState>) {
    this.s = { ...this.s, ...patch, noticeId: this.s.noticeId + (patch.notice ? 1 : 0) };
    for (const l of this.listeners) l(this.s);
  }
}
