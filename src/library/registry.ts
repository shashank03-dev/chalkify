// Component registry (spec 4.6, A6): exact version lookup, semver pinning, explicit migrate, top-k search.
import type { ComponentDefinition, ComponentRef, Subject } from "@contracts/types";
import { SEED_COMPONENTS } from "./components";
import { compareSemver, parseSemver, SAY_STOP, type LibraryComponent } from "./schema";
import { composeSvg } from "./svg";

// TODO(Chalkify): load published component_versions from Supabase and rank with pgvector on embedding_text, fused with the lexical score below [src/library/registry.ts]

/** Below this best score the planner takes the library-miss path (A6). Tune on recorded lectures. */
export const LIBRARY_MISS_THRESHOLD = 0.3;

export type Migration = (params: Record<string, unknown>) => Record<string, unknown>;

export class ComponentRegistry {
  private byKey = new Map<string, LibraryComponent>();
  private migrations = new Map<string, Migration>(); // `${id}@${fromMajor}->${toMajor}`

  constructor(components: LibraryComponent[] = []) {
    for (const c of components) this.register(c);
  }

  register(c: LibraryComponent): void {
    const key = `${c.definition.id}@${c.definition.version}`;
    if (this.byKey.has(key)) throw new Error(`component version is immutable and already published: ${key}`);
    this.byKey.set(key, c);
  }

  addMigration(id: string, fromMajor: number, toMajor: number, fn: Migration): void {
    this.migrations.set(`${id}@${fromMajor}->${toMajor}`, fn);
  }

  /** Exact pinned version. Boards always render the version they placed. */
  get(id: string, version: string): LibraryComponent | null {
    return this.byKey.get(`${id}@${version}`) ?? null;
  }

  versions(id: string): string[] {
    return [...this.byKey.values()].filter((c) => c.definition.id === id).map((c) => c.definition.version).sort(compareSemver);
  }

  latest(id: string): LibraryComponent | null {
    const v = this.versions(id);
    return v.length ? this.get(id, v[v.length - 1]) : null;
  }

  latestAll(): LibraryComponent[] {
    const ids = new Set([...this.byKey.values()].map((c) => c.definition.id));
    return [...ids].map((id) => this.latest(id)!);
  }

  /** True when a newer version exists, so the UI can offer an explicit "migrate". Never automatic. */
  canMigrate(ref: ComponentRef): boolean {
    const l = this.latest(ref.component);
    return !!l && compareSemver(l.definition.version, ref.version) > 0;
  }

  /**
   * Explicit "migrate" action. Same major: params carry over. Major bump: runs each registered
   * migration step; throws if a step is missing or the result fails the target params schema.
   */
  migrate(ref: ComponentRef, toVersion?: string): ComponentRef {
    const target = toVersion ? this.get(ref.component, toVersion) : this.latest(ref.component);
    if (!target) throw new Error(`unknown target version for ${ref.component}`);
    if (!this.get(ref.component, ref.version)) throw new Error(`unknown source version ${ref.component}@${ref.version}`);
    const from = parseSemver(ref.version)[0], to = parseSemver(target.definition.version)[0];
    if (to < from) throw new Error("migrate only moves forward");
    let params = { ...ref.params };
    for (let m = from; m < to; m++) {
      const fn = this.migrations.get(`${ref.component}@${m}->${m + 1}`);
      if (!fn) throw new Error(`no migration for ${ref.component} ${m}.x -> ${m + 1}.x`);
      params = fn(params);
    }
    const parsed = target.params.safeParse(params);
    if (!parsed.success) throw new Error(`migrated params invalid for ${ref.component}@${target.definition.version}`);
    return { component: ref.component, version: target.definition.version, params: parsed.data as Record<string, unknown> };
  }
}

export const registry = new ComponentRegistry(SEED_COMPONENTS);
registry.addMigration("cmp_number_line", 1, 2, (p) => {
  const { marks, ...rest } = p as { marks?: number[] };
  return { ...rest, points: (marks ?? []).map((value) => ({ value })) };
});

/** Contract: getComponent(id, version). */
export function getComponent(id: string, version: string): ComponentDefinition | null {
  return registry.get(id, version)?.definition ?? null;
}

/** Renders a pinned ref as SVG, showing steps up to `step` (all steps when undefined). */
export function renderComponentSvg(ref: ComponentRef, step?: number): string | null {
  const c = registry.get(ref.component, ref.version);
  if (!c) return null;
  const parts = c.render(ref.params);
  const visible = step === undefined ? undefined : new Set(c.definition.steps.slice(0, step + 1).flatMap((s) => s.reveal));
  return composeSvg(parts, c.definition.bbox, visible);
}

export function thumbnailSvg(id: string): string | null {
  const c = registry.latest(id);
  return c ? renderComponentSvg({ component: id, version: c.definition.version, params: {} }) : null;
}

// ---------- search ----------

export function tokens(s: string): string[] {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((t) => t && !SAY_STOP.has(t)).map((t) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t));
}

export interface SearchHit { definition: ComponentDefinition; score: number }

function scoreDef(q: string, qTok: string[], d: ComponentDefinition): number {
  if (!qTok.length) return 0;
  const lq = ` ${tokens(q).join(" ")} `;
  const tagTok = new Set(d.tags.flatMap(tokens));
  const textTok = new Set([...tokens(d.title), ...tokens(d.embedding_text)]);
  let hits = 0;
  for (const t of qTok) hits += tagTok.has(t) ? 1 : textTok.has(t) ? 0.6 : 0;
  // Whole multi-word tags in the query ("free body", "binary search") are strong evidence.
  const phrase = d.tags.filter((t) => t.includes(" ") && lq.includes(` ${tokens(t).join(" ")} `)).length;
  return Math.min(1, hits / qTok.length + 0.25 * phrase);
}

/** Contract: searchComponents(query, subject, grade, k=5). Latest version of each component, best first. */
export function searchComponents(query: string, subject?: Subject | null, grade?: number | null, k = 5): SearchHit[] {
  const qTok = tokens(query);
  return registry
    .latestAll()
    .map((c) => {
      let score = scoreDef(query, qTok, c.definition);
      if (subject && !c.definition.subject.includes(subject)) score *= 0.5;
      if (grade && !c.definition.grade.includes(grade)) score *= 0.85;
      return { definition: c.definition, score };
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || a.definition.id.localeCompare(b.definition.id))
    .slice(0, Math.max(0, k));
}

export function isLibraryMiss(hits: SearchHit[]): boolean {
  return !hits.length || hits[0].score < LIBRARY_MISS_THRESHOLD;
}
