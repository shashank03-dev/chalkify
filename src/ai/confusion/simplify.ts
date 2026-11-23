// Simplified variant for F2: same component, fewer labels, one everyday sticker, a plain caption.
import type { ComponentRef, TopicNode } from "@contracts/types";
import { registry } from "../../library/registry";
import { searchStickers } from "../../library/stickers";

export interface SimplifiedVariant { ref: ComponentRef; sticker: string | null; caption: string }

export function simplifyForNode(node: TopicNode): SimplifiedVariant | null {
  if (!node.candidate) return null;
  const c = registry.get(node.candidate.component, node.candidate.version);
  if (!c) return null;
  // TODO(Chalkify): add a `simple` render flag to components so the variant can hide secondary labels; today it keeps the component as-is and simplifies with the sticker and plain caption [src/ai/confusion/simplify.ts]
  const params = { ...node.candidate.params };
  if (!c.params.safeParse(params).success) return null;
  const sticker = searchStickers([node.title, ...node.keyterms].join(" "), null, 1)[0]?.id ?? null;
  const caption = node.definition?.simplified || node.definition?.text || node.title;
  return { ref: { ...node.candidate, params }, sticker, caption };
}
