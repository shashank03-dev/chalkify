// The slice of R's CanvasAdapter (contracts/README.md) that G's UI calls. R's adapter.ts satisfies it.
import type { PlannerAction, Rect, Viewport } from "@contracts/types";

export interface CreateOpts { ghost: boolean; at?: { x: number; y: number } }

export interface CanvasAdapterLike {
  createShape(action: PlannerAction, opts: CreateOpts): unknown;
  getBounds?(): Rect[];
  setViewport?(v: Viewport): void;
}
