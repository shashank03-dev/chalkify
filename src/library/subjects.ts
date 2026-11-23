// Scope (spec 4.13): STEM only at launch. Other subjects sit behind a feature flag.
import type { Subject } from "@contracts/types";

export const LAUNCH_SUBJECTS: { id: Subject; group: "maths" | "chemistry" | "science" | "computer_science" }[] = [
  { id: "maths", group: "maths" },
  { id: "chemistry", group: "chemistry" },
  { id: "physics", group: "science" },
  { id: "biology", group: "science" },
  { id: "computer_science", group: "computer_science" },
];

/** Hidden until the flag is on. Not in the Subject contract type yet: see report. */
export const FLAGGED_SUBJECTS = ["history", "geography", "economics", "languages"] as const;

export interface FeatureFlags { nonStemSubjects: boolean }
export const DEFAULT_FLAGS: FeatureFlags = { nonStemSubjects: false };

export function visibleSubjects(flags: FeatureFlags = DEFAULT_FLAGS): string[] {
  return [...LAUNCH_SUBJECTS.map((s) => s.id), ...(flags.nonStemSubjects ? FLAGGED_SUBJECTS : [])];
}

export function isLaunchSubject(s: string): s is Subject {
  return LAUNCH_SUBJECTS.some((x) => x.id === s);
}
