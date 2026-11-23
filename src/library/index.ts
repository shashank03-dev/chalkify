// Seam barrel used by the pipeline and briefing (contracts/README.md "Ownership seams").
import type { ComponentDefinition, Subject } from "@contracts/types";
import { searchComponents as searchHits } from "./registry";

export { getComponent, registry, renderComponentSvg, thumbnailSvg, isLibraryMiss, LIBRARY_MISS_THRESHOLD } from "./registry";
export { STICKERS, getSticker, searchStickers } from "./stickers";

/** Top-k component definitions by relevance (ranked hits from the registry). */
export function searchComponents(query: string, subject?: Subject | null, grade?: number | null, k = 5): ComponentDefinition[] {
  return searchHits(query, subject, grade, k).map((h) => h.definition);
}
