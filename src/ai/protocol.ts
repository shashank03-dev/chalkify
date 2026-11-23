// Teacher client <-> orchestrator DO messages. Separate from the sync room: ghosts travel only here,
// to the teacher, and never through a SyncMessage (A5).
import type { OrchestratorEvent, Viewport } from "@contracts/types";
import type { DrawResult } from "./session";

export type ClientMsg =
  | { type: "accept" }
  | { type: "dismiss" }
  | { type: "pick"; n: number }
  | { type: "undo" }
  | { type: "mute" }
  | { type: "draw"; text?: string; anyway?: boolean }
  | { type: "presenter"; user_id: string }
  | { type: "online"; online: boolean }
  | { type: "cursor"; x: number; y: number }
  | { type: "viewport"; viewport: Viewport };

export type ServerMsg =
  | { type: "event"; event: OrchestratorEvent }
  | { type: "restored"; status: "restored" | "reset" }
  | { type: "draw_result"; result: DrawResult }
  | { type: "muted"; muted: boolean };

export function parseClientMsg(raw: string): ClientMsg | null {
  try {
    const m = JSON.parse(raw) as ClientMsg;
    switch (m?.type) {
      case "accept": case "dismiss": case "undo": case "mute":
        return { type: m.type };
      case "pick":
        return Number.isInteger(m.n) && m.n >= 1 && m.n <= 9 ? m : null;
      case "draw":
        return { type: "draw", text: typeof m.text === "string" ? m.text.slice(0, 2000) : undefined, anyway: m.anyway === true };
      case "presenter":
        return typeof m.user_id === "string" ? m : null;
      case "online":
        return typeof m.online === "boolean" ? m : null;
      case "cursor":
        return Number.isFinite(m.x) && Number.isFinite(m.y) ? m : null;
      case "viewport":
        return m.viewport && Number.isFinite(m.viewport.zoom) ? m : null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}
