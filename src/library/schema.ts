// Component library schema (spec 4.6, A6). The zod params schema is the source of truth;
// the A6 JSON `params` schema is derived from it so the two can never drift.
import { z } from "zod";
import type { ComponentDefinition, ComponentStep, Subject } from "@contracts/types";
import type { Part } from "./svg";

export interface ComponentSpec<P extends z.ZodType = z.ZodType> {
  id: string;
  version: string;
  title: string;
  subject: Subject[];
  grade: number[];
  tags: string[];
  params: P;
  steps: ComponentStep[];
  bbox: { w: number; h: number };
  embedding_text: string;
  /** Pure renderer: params -> parts whose ids match the steps' `reveal` lists. */
  render: (params: z.infer<P>) => Part[];
}

export interface LibraryComponent {
  definition: ComponentDefinition; // A6 JSON, frozen
  params: z.ZodType;
  render: (params: unknown) => Part[];
}

export const SAY_STOP = new Set(["the", "a", "an", "of", "and", "or", "to", "is", "in", "on", "with", "for", "this", "that", "it", "we", "so", "let", "lets", "us", "now", "see", "here", "what", "how", "draw", "show"]);
export const sayTermIsMeaningful = (t: string) => t.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).some((w) => w && !SAY_STOP.has(w));

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function parseSemver(v: string): [number, number, number] {
  const m = SEMVER.exec(v);
  if (!m) throw new Error(`invalid semver: ${v}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareSemver(a: string, b: string): number {
  const x = parseSemver(a), y = parseSemver(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
};

/** Validates A6 shape at build time: semver, steps reveal real parts, stop-motion frame bounds. */
export function defineComponent<P extends z.ZodType>(spec: ComponentSpec<P>): LibraryComponent {
  parseSemver(spec.version);
  if (!/^cmp_[a-z0-9_]+$/.test(spec.id)) throw new Error(`invalid component id: ${spec.id}`);
  const defaults = spec.params.parse({});
  const partIds = new Set(spec.render(defaults).map((p) => p.id));
  for (const s of spec.steps) {
    for (const r of s.reveal) if (!partIds.has(r)) throw new Error(`${spec.id}: step ${s.id} reveals unknown part ${r}`);
    // A say-term made only of stop words would match any filler speech ("so now see this").
    for (const term of s.say) if (!sayTermIsMeaningful(term)) throw new Error(`${spec.id}: step ${s.id} say-term "${term}" has no content words`);
    if (s.frames !== undefined && (s.frames < 8 || s.frames > 24)) throw new Error(`${spec.id}: step ${s.id} frames must be 8..24`);
  }
  const name = spec.id.replace(/^cmp_/, "");
  const definition: ComponentDefinition = {
    id: spec.id,
    version: spec.version,
    title: spec.title,
    subject: spec.subject,
    grade: spec.grade,
    tags: spec.tags,
    params: z.toJSONSchema(spec.params, { io: "input" }) as Record<string, unknown>,
    renderer: "svg-steps",
    asset: `storage://components/${name}/${spec.version}/${name}.svg`,
    steps: spec.steps,
    bbox: spec.bbox,
    embedding_text: spec.embedding_text,
  };
  // Only the A6 JSON is frozen; zod schemas keep lazy internal caches and must stay mutable.
  return Object.freeze({
    definition: deepFreeze(definition),
    params: spec.params,
    render: (p: unknown) => spec.render(spec.params.parse(p ?? {})),
  });
}
