// The component library as the model sees it, and the check that turns a model pick into a valid ref.
import { registry } from "@/library/registry";

export interface CatalogEntry {
  id: string;
  title: string;
  tags: string[];
  /** JSON schema of the params (derived from the component's zod schema). */
  params: Record<string, unknown>;
}

export function catalog(): CatalogEntry[] {
  return registry.latestAll().map((c) => ({ id: c.definition.id, title: c.definition.title, tags: c.definition.tags, params: c.definition.params }));
}

/** Latest version of `id` with params parsed by its zod schema (defaults filled). Null if unknown or invalid. */
export function resolveComponent(id: string, params: unknown): { component: string; version: string; params: Record<string, unknown> } | null {
  const c = registry.latest(id);
  if (!c) return null;
  const parsed = c.params.safeParse(params ?? {});
  if (!parsed.success) return null;
  return { component: id, version: c.definition.version, params: parsed.data as Record<string, unknown> };
}
