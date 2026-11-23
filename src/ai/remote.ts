"use client";
// Teacher-side client for the orchestrator DO. Audio frames go up as binary; events come down as JSON.
import type { Ghost } from "@contracts/types";
import type { SessionControl } from "./control";
import type { PipelineBus } from "./pipeline";
import type { ClientMsg, ServerMsg } from "./protocol";
import type { DrawResult } from "./session";

export class RemoteSession implements SessionControl {
  private ws: WebSocket | null = null;
  private ghost: Ghost | null = null;
  private muted = false;
  private pendingDraw: ((r: DrawResult) => void) | null = null;
  private retry = 0;
  private closed = false;
  onRestore: ((status: "restored" | "reset") => void) | null = null;

  constructor(private readonly url: () => string, private readonly bus: PipelineBus) {}

  connect() {
    this.closed = false;
    const ws = new WebSocket(this.url());
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      let m: ServerMsg;
      try {
        m = JSON.parse(e.data) as ServerMsg;
      } catch {
        return;
      }
      if (m.type === "event") {
        const ev = m.event;
        if (ev.type === "ghost") this.ghost = ev.ghost;
        if (ev.type === "commit" || ev.type === "undo") this.ghost = null;
        this.bus.emit(ev);
      } else if (m.type === "restored") this.onRestore?.(m.status);
      else if (m.type === "draw_result") {
        this.pendingDraw?.(m.result);
        this.pendingDraw = null;
      } else if (m.type === "muted") this.muted = m.muted;
    };
    ws.onclose = () => {
      this.ws = null;
      if (this.closed) return;
      // The board keeps working; listening and AI show as down until we reconnect.
      this.bus.emit({ type: "service_status", service: "asr", status: "down" });
      this.bus.emit({ type: "service_status", service: "llm", status: "down" });
      const wait = Math.min(15_000, 500 * 2 ** this.retry++);
      setTimeout(() => !this.closed && this.connect(), wait);
    };
  }

  close() {
    this.closed = true;
    this.ws?.close(1000);
  }

  get connected() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  sendAudio(frame: ArrayBuffer) {
    if (this.connected) this.ws!.send(frame);
  }

  private send(m: ClientMsg): boolean {
    if (!this.connected) return false;
    this.ws!.send(JSON.stringify(m));
    return true;
  }

  currentGhost() {
    return this.ghost;
  }
  accept() {
    if (!this.ghost) return false;
    this.ghost = null;
    return this.send({ type: "accept" });
  }
  dismiss() {
    if (!this.ghost) return false;
    this.ghost = null;
    return this.send({ type: "dismiss" });
  }
  pickAlternative(n: number) {
    if (!this.ghost?.candidates[n - 1]) return false;
    this.ghost = null;
    return this.send({ type: "pick", n });
  }
  undo() {
    return this.send({ type: "undo" });
  }
  toggleMute() {
    this.muted = !this.muted;
    this.send({ type: "mute" });
    return this.muted;
  }
  drawWhatISaid(text?: string, anyway = false): Promise<DrawResult> {
    if (!this.send({ type: "draw", text, anyway })) return Promise.resolve({ status: "ignored" });
    return new Promise((resolve) => {
      this.pendingDraw = resolve;
      setTimeout(() => {
        if (this.pendingDraw === resolve) {
          this.pendingDraw = null;
          resolve({ status: "ignored" });
        }
      }, 5000);
    });
  }
  setPresenter(userId: string) {
    this.send({ type: "presenter", user_id: userId });
  }
  setOnline(online: boolean) {
    this.send({ type: "online", online });
  }
  sendCursor(x: number, y: number) {
    this.send({ type: "cursor", x, y });
  }
}
