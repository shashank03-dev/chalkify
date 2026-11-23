// Sandbox mode (spec 4.11): practice board, separate from any live class, never broadcast.
import type { SyncMessage } from "@contracts/types";

export type BoardMode = "live" | "sandbox" | "rehearsal" | "demo" | "preflight";

export const sandboxRoomId = (teacherId: string) => `sandbox:${teacherId}`;

/** Only a live lecture broadcasts to students. Every other mode's sender drops messages. */
export function guardBroadcast(mode: BoardMode, send: (m: SyncMessage) => void): (m: SyncMessage) => boolean {
  if (mode !== "live") return () => false;
  return (m) => { send(m); return true; };
}
