// What hotkeys and buttons drive: implemented by LectureSession (local/demo) and RemoteSession (orchestrator).
import type { Ghost } from "@contracts/types";
import type { DrawResult } from "./session";

export interface SessionControl {
  accept(): boolean;
  dismiss(): boolean;
  pickAlternative(n: number): boolean;
  undo(): boolean;
  toggleMute(): boolean;
  drawWhatISaid(typed?: string, drawAnyway?: boolean): Promise<DrawResult>;
  setPresenter(userId: string): void;
  setOnline(online: boolean): void;
  currentGhost(): Ghost | null;
}
