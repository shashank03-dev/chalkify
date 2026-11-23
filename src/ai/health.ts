// Graceful degradation matrix (spec 8). One place decides what the AI may do per service status.
import type { ServiceName, ServiceStatus } from "@contracts/types";
import type { PipelineBus } from "./pipeline";

export const SERVICES: ServiceName[] = ["asr", "llm", "voice", "sync", "supabase"];

export class ServiceHealth {
  private s: Record<ServiceName, ServiceStatus> = { asr: "ok", llm: "ok", voice: "ok", sync: "ok", supabase: "ok" };
  constructor(private readonly bus: PipelineBus) {}

  get(name: ServiceName) {
    return this.s[name];
  }

  all() {
    return { ...this.s };
  }

  set(name: ServiceName, status: ServiceStatus) {
    if (this.s[name] === status) return;
    this.s[name] = status;
    this.bus.emit({ type: "service_status", service: name, status });
  }

  /** ASR down: listening off; D still works on typed text. */
  listening() {
    return this.s.asr !== "down";
  }
  /** Verifier down: ghost-only mode. LLM down: only cached topic-matched components, as ghosts. */
  autoCommitAllowed() {
    return this.s.voice !== "down" && this.s.llm !== "down";
  }
  llmUsable() {
    return this.s.llm !== "down";
  }
}
