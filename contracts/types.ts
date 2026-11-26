// Shared contracts for the app (name lives in BRAND). Read-only for sub-agents; request changes in your report.
// Import as `@contracts/types`.

export interface ComponentRef {
  component: string; // component id
  version: string; // semver
  params: Record<string, unknown>;
}

export type PlannerAction =
  | { type: "create"; shape_id: string; ref: ComponentRef | null; freeform?: FreeformDiagram; segment_id: string }
  | { type: "update"; shape_id: string; patch: Record<string, unknown>; segment_id: string }
  | { type: "connect"; from_shape_id: string; to_shape_id: string; label?: string; segment_id: string };

/** Picture diagram (icon nodes with labels, and arrows), laid out by src/library/miss.ts in the house style. */
export interface FreeformDiagram {
  /**
   * `icon`: an id from src/library/icons.ts drawn above the label (unknown ids: words only). `color`: an optional hex
   * for the label (else the drawing's ink). `group`: the zone the node sits in (a Demo Pack group label, "Our server");
   * nodes with the same group are drawn inside one hand-drawn loop with that label.
   */
  nodes: { id: string; label: string; icon?: string; color?: string; group?: string }[];
  edges: { from: string; to: string; label?: string }[];
}

export type Subject = "maths" | "chemistry" | "physics" | "biology" | "computer_science";

export type DiagramMode = "static" | "stop-motion" | "smooth";

export interface ComponentStep {
  id: string;
  reveal: string[];
  say: string[];
  frames?: number; // 8..24 for stop-motion
}

export interface ComponentDefinition {
  id: string; // "cmp_free_body_block"
  version: string; // semver, immutable once published
  title: string;
  subject: Subject[];
  grade: number[];
  tags: string[];
  params: Record<string, unknown>; // JSON schema (zod schema lives in the registry)
  renderer: "svg-steps" | "lottie" | "rive";
  asset: string; // storage://components/<name>/<version>/<file>
  steps: ComponentStep[];
  bbox: { w: number; h: number };
  embedding_text: string;
  thumbnail?: string;
}

export interface StickerEntry {
  id: string; // "cat"
  label: string;
  file: string; // "/stickers/cat.svg"
  tags: string[]; // meanings, e.g. ["normal force", "rest", "animal"]
  subjects: Subject[];
}

export interface Rect { x: number; y: number; w: number; h: number }

export interface SafeFrame extends Rect { minFontPx: number }

export interface ProjectorProfile { width: number; height: number; aspect: string; safeInsetPct: number; minFontPx: number }

export interface Viewport { x: number; y: number; zoom: number; target_shape_id: string | null }
