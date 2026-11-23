// F6 lecture recovery checkpoints (spec 4.15 F6).
// The orchestrator DO snapshots lecture state every 15 s and on every committed AI action.
// Snapshots are idempotent, keyed by ai_action_id, so restoring never replays an AI action twice.
import type { LectureCheckpoint } from "@contracts/types";

/** Minimal key-value view of Durable Object storage (also implemented in memory for tests). */
export interface KvStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

export const AI_CONTEXT_RESET_MESSAGE_KEY = "live.aiContextReset";

export type RestoreOutcome =
  | { status: "restored"; checkpoint: LectureCheckpoint }
  | { status: "reset" }; // snapshot unavailable: restore the board only and show the reset message

const LATEST = "checkpoint:latest";
const APPLIED = "checkpoint:applied";
const MAX_APPLIED = 5000;

export class CheckpointManager {
  private applied: Set<string> | null = null;
  private lastKey: string | null = null;

  constructor(private readonly storage: KvStorage, private readonly mirror?: (cp: LectureCheckpoint) => void) {}

  private async appliedSet(): Promise<Set<string>> {
    if (!this.applied) this.applied = new Set((await this.storage.get<string[]>(APPLIED)) ?? []);
    return this.applied;
  }

  /** Same (ai_action_id, board_version) twice is a no-op, so retries and timer races write once. */
  async save(cp: LectureCheckpoint): Promise<boolean> {
    const key = `${cp.ai_action_id ?? "none"}:${cp.board_version}:${cp.presenter_token ?? ""}:${cp.transcript_pos}`;
    if (key === this.lastKey) return false;
    const prev = await this.storage.get<LectureCheckpoint>(LATEST);
    if (prev && prev.ts > cp.ts) return false; // never move backwards
    await this.storage.put(LATEST, cp);
    this.lastKey = key;
    this.mirror?.(cp); // Supabase lecture_checkpoints via the outbox
    return true;
  }

  async restore(): Promise<RestoreOutcome> {
    try {
      const cp = await this.storage.get<LectureCheckpoint>(LATEST);
      if (!cp) return { status: "reset" };
      await this.appliedSet();
      return { status: "restored", checkpoint: cp };
    } catch {
      return { status: "reset" };
    }
  }

  /** Synchronous guard used by the session; persisted in the background. */
  guard() {
    return {
      isApplied: (id: string) => this.applied?.has(id) ?? false,
      markApplied: (id: string) => {
        this.applied ??= new Set();
        this.applied.add(id); // visible to isApplied immediately
        void this.persistApplied();
      },
    };
  }

  async load(): Promise<void> {
    await this.appliedSet();
  }

  async markApplied(id: string): Promise<void> {
    const set = await this.appliedSet();
    if (set.has(id)) return;
    set.add(id);
    await this.persistApplied();
  }

  private async persistApplied() {
    const list = [...(this.applied ?? [])];
    if (list.length > MAX_APPLIED) this.applied = new Set(list.slice(-MAX_APPLIED));
    try {
      await this.storage.put(APPLIED, [...this.applied!]);
    } catch {
      /* storage hiccup: the in-memory set still guards this DO instance */
    }
  }

  async isApplied(id: string): Promise<boolean> {
    return (await this.appliedSet()).has(id);
  }
}

export class MemoryKv implements KvStorage {
  data = new Map<string, unknown>();
  failing = false;
  async get<T>(key: string) {
    if (this.failing) throw new Error("storage down");
    const v = this.data.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async put<T>(key: string, value: T) {
    if (this.failing) throw new Error("storage down");
    this.data.set(key, structuredClone(value));
  }
}
