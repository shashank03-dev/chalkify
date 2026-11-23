// Supabase down (spec 8): the class continues; rows are queued and written once the DB recovers.
import type { Clock } from "./pipeline";
import type { ServiceHealth } from "./health";

export interface DataSink {
  insert(table: string, row: Record<string, unknown>): Promise<void>;
}

interface Pending { table: string; row: Record<string, unknown>; key: string }

export class Outbox {
  private queue: Pending[] = [];
  private keys = new Set<string>();
  private flushing = false;
  private retryTimer: unknown = null;
  private backoffMs = 1000;

  constructor(private readonly sink: DataSink, private readonly health: ServiceHealth, private readonly clock: Clock, private readonly maxQueue = 10_000) {}

  /** `key` de-duplicates retries (e.g. the row id). */
  write(table: string, row: Record<string, unknown>, key = String(row.id ?? `${table}:${this.clock.now()}:${this.queue.length}`)) {
    if (this.keys.has(key)) return;
    if (this.queue.length >= this.maxQueue) {
      const dropped = this.queue.shift()!;
      this.keys.delete(dropped.key);
    }
    this.keys.add(key);
    this.queue.push({ table, row, key });
    void this.flush();
  }

  size() {
    return this.queue.length;
  }

  async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.queue.length) {
        const next = this.queue[0]!;
        try {
          await this.sink.insert(next.table, next.row);
        } catch {
          this.health.set("supabase", "down");
          this.scheduleRetry();
          return;
        }
        this.queue.shift();
        this.keys.delete(next.key);
        this.backoffMs = 1000;
        this.health.set("supabase", "ok");
      }
    } finally {
      this.flushing = false;
    }
  }

  private scheduleRetry() {
    if (this.retryTimer) return;
    this.retryTimer = this.clock.setTimeout(() => {
      this.retryTimer = null;
      void this.flush();
    }, this.backoffMs);
    this.backoffMs = Math.min(this.backoffMs * 2, 30_000);
  }

  dispose() {
    if (this.retryTimer) this.clock.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }
}

export class MemorySink implements DataSink {
  rows: { table: string; row: Record<string, unknown> }[] = [];
  failing = false;
  async insert(table: string, row: Record<string, unknown>) {
    if (this.failing) throw new Error("db down");
    this.rows.push({ table, row });
  }
}
