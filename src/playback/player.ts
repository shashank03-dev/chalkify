// Playback's scrubber and clicks (spec section 7): topic markers from the roadmap as it was recorded, and the moment a
// drawing on screen was said.
import type { Timed } from "./chunks";
import type { Roadmap } from "@/board/roadmap";
import type { Scene } from "./replay";

/** Each roadmap item the talk covered, at the time it was first covered (ms into the recording), in order. */
export function topicMarkers(events: Timed[], startedAt: number): { at: number; title: string }[] {
  const last = events.filter((e) => e.k === "roadmap").at(-1)?.roadmap as Roadmap | undefined;
  return (last?.items ?? []).filter((i) => typeof i.startedAt === "number").map((i) => ({ at: Math.max(0, i.startedAt! - startedAt), title: i.title })).sort((a, b) => a.at - b.at);
}

/** When the drawing `id` was drawn (ms into the recording), a moment before it, so its words are heard; null if unknown. */
export function saidAt(scene: Scene, id: string, startedAt: number, lead = 1500): number | null {
  const a = (scene.records.get(id)?.rec.meta as { appear_at?: unknown } | undefined)?.appear_at;
  return typeof a === "number" ? Math.max(0, a - startedAt - lead) : null;
}
