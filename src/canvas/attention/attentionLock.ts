// F5 student attention lock (spec 4.15 F5). Teacher side decides focus_state; student side follows it.
import type { BoardOp, FocusState, SyncMessage, Viewport } from "@contracts/types";
import { GATE } from "@/config/gate";

/** Teacher/orchestrator side. Locked while drawing in the focused element; free after 10 s idle or on L. */
export class AttentionLock {
  private state: FocusState = "free";
  private lastActivity = -Infinity;
  private manualFree = false;

  constructor(private broadcast: (m: Extract<SyncMessage, { type: "focus_state" }>) => void) {}

  get current(): FocusState {
    return this.state;
  }

  /** Called on every AI or teacher drawing op in the focused element (and on animation steps). */
  onDrawing(viewport: Viewport, ts: number): void {
    this.lastActivity = ts;
    if (this.manualFree) return; // the teacher unlocked the class; respect it until they lock again
    this.set("locked", viewport, ts);
  }

  /** Run on a timer (e.g. every second). */
  tick(viewport: Viewport, ts: number): void {
    if (this.state === "locked" && ts - this.lastActivity >= GATE.focusIdleUnlockMs) this.set("free", viewport, ts);
  }

  /** L key: the teacher can always unlock; pressing again re-enables auto-lock and locks now. */
  toggle(viewport: Viewport, ts: number): void {
    if (this.state === "locked") {
      this.manualFree = true;
      this.set("free", viewport, ts);
    } else {
      this.manualFree = false;
      this.lastActivity = ts;
      this.set("locked", viewport, ts);
    }
  }

  private set(state: FocusState, viewport: Viewport, ts: number) {
    if (state === this.state && state === "free") return;
    this.state = state;
    this.broadcast({ type: "focus_state", state, viewport, ts });
  }
}

export type StudentViewInput = "pan" | "zoom" | "a11y_zoom";

/** Student side. Never blocks accessibility zoom. Offline -> lock ignored, view replays on reconnect. */
export class StudentFollow {
  focus: FocusState = "free";
  teacherViewport: Viewport | null = null;
  detached = false;
  online = true;

  setOnline(online: boolean): void {
    this.online = online;
  }

  onMessage(m: SyncMessage): void {
    if (m.type === "focus_state") {
      this.focus = m.state;
      this.teacherViewport = m.viewport;
    } else if (m.type === "viewport") this.teacherViewport = m.viewport;
  }

  /** Whether a student gesture may move their camera. */
  allows(input: StudentViewInput): boolean {
    if (input === "a11y_zoom") return true;
    if (!this.online) return true;
    return this.focus === "free";
  }

  /** A student who scrolls away during a lock is not blocked by force; they get the pill. */
  onUserMoved(): void {
    this.detached = true;
  }

  get showBackToClass(): boolean {
    return this.online && this.focus === "locked" && this.detached;
  }

  /** Pill pressed: morph back (caller runs planMorph to teacherViewport). */
  backToClass(): Viewport | null {
    this.detached = false;
    return this.teacherViewport;
  }

  /** Viewport the student should show right now, or null to keep their own. */
  followTarget(): Viewport | null {
    if (!this.online || this.detached) return null;
    return this.teacherViewport;
  }
}

export const CATCHUP_MIN_MS = 10_000;
export const CATCHUP_MAX_MS = 20_000;

export interface CatchupPlan { durationMs: number; schedule: { op: BoardOp; atMs: number }[] }

/**
 * Late join / reconnect: fast replay of the missed ops compressed into 10–20 s, preserving their order
 * and relative spacing, then the student joins the live view.
 */
export function planCatchup(ops: BoardOp[], fromTs: number, toTs: number): CatchupPlan {
  const missed = ops.filter((o) => o.ts >= fromTs && o.ts <= toTs).sort((a, b) => a.ts - b.ts);
  if (!missed.length) return { durationMs: 0, schedule: [] };
  const span = Math.max(toTs - fromTs, 1);
  const durationMs = Math.min(CATCHUP_MAX_MS, Math.max(CATCHUP_MIN_MS, 500 * missed.length));
  // Leave the last 10% of the time for the final state to settle before going live.
  const usable = durationMs * 0.9;
  return { durationMs, schedule: missed.map((op) => ({ op, atMs: Math.round(((op.ts - fromTs) / span) * usable) })) };
}
