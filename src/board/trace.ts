// Code on the board, and how it runs. A code drawing keeps the program exactly as written (lines, indentation), and
// can be run: a trace says, step by step, which line runs, what it does in plain words, and what the program's data
// (variables, an array, a stack, a queue, a linked list, a map, a tree, a graph, its output) holds after it.
// The trace comes from a model (src/server/trace.ts), so nothing in it is trusted: cleanTrace keeps it only when every
// step checks out against the code and the limits here. Running is a pure function of time (runAt), so the live
// board, Playback and the MP4 export show the same step at the same moment.
import { z } from "zod";

/** Limits of a code drawing: lines, characters per line, notes beside lines and their length. */
export const CODE = { maxLines: 30, maxCols: 100, notes: 5, noteChars: 48, title: 60, language: 20 } as const;

/** Limits of a trace. `value`: characters of one shown value; `say`/`result`: the caption. */
export const TRACE = { steps: 24, minSteps: 2, views: 3, items: 12, treeSlots: 15, pairs: 8, edges: 12, marks: 4, value: 14, key: 20, mark: 6, label: 24, say: 120, input: 80, result: 120, output: 6, said: 1500 } as const;

/**
 * How long each step shows: a base, plus time to read its caption, capped. "Done" (the result) stays up after the
 * last step. Paused runs hold their step.
 */
export const RUN = { baseMs: 2200, perCharMs: 35, maxMs: 6500 } as const;

export const VIEW_KINDS = ["vars", "array", "stack", "queue", "list", "map", "tree", "graph", "output"] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];
/** Views shown as key = value rows; the rest are a row (or column, or tree, or graph) of items. */
export const PAIRED: ReadonlySet<ViewKind> = new Set(["vars", "map"]);
/** Views whose items can carry named pointers (i, j, top, curr). */
export const MARKED: ReadonlySet<ViewKind> = new Set(["array", "stack", "queue", "list", "tree", "graph"]);

export interface View { id: string; kind: ViewKind; label: string }
export interface Mark { name: string; at: number }
export interface ViewValue { items: string[]; pairs: { key: string; value: string }[]; edges: { from: string; to: string }[]; marks: Mark[] }
/** One step: the line that runs (1-based), what it does, and the full new value of each view it changed. */
export interface TraceStep { line: number; say: string; set: Record<string, ViewValue> }
export interface Trace { input: string; result: string; views: View[]; steps: TraceStep[] }

/** A code drawing: the program, its language, and short notes beside key lines; `trace` once it has been run. */
export interface CodeData { title: string; language: string; lines: string[]; notes: { line: number; text: string }[]; trace?: Trace }

/** Where a run is: started (or moved) at `at` (epoch ms) from step `from`; `paused` holds that step. */
export interface RunState { at: number; from: number; paused?: boolean }

// ---------- the code itself ----------

/**
 * The code as the model wrote it, made into clean lines: ``` fences dropped, a one-line answer with escaped "\n"
 * opened up, tabs as 4 spaces, trailing spaces and blank lines at both ends dropped, runs of blank lines made one, and
 * the indent every line shares taken off (the rest of the indentation kept exactly). Null when nothing is left or
 * it is too long to draw (a cut program would be wrong code).
 */
export function cleanCode(raw: string): string[] | null {
  let s = raw.replace(/\r\n?/g, "\n");
  if (!s.includes("\n") && /\\n/.test(s)) s = s.replace(/\\n/g, "\n").replace(/\\t/g, "\t");
  s = s.replace(/^\s*```[^\n]*\n/, "").replace(/\n\s*```\s*$/, "");
  // Control characters would draw as "?"; a tab is indentation.
  const lines = s.split("\n").map((l) => l.replace(/\t/g, "    ").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+$/, ""));
  while (lines.length && !lines[0]!.trim()) lines.shift();
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  const out = lines.filter((l, i) => l || lines[i - 1]);
  if (!out.length || out.length > CODE.maxLines || out.some((l) => l.length > CODE.maxCols)) return null;
  const indent = Math.min(...out.filter(Boolean).map((l) => l.length - l.trimStart().length));
  return out.map((l) => l.slice(indent));
}

/** One line of text, at most `max` characters (cut on a word with "…" when longer). */
export function clip(s: string, max: number): string {
  const t = s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1), sp = cut.lastIndexOf(" ");
  return `${(sp > max / 2 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

const Note = z.object({ line: z.number().int(), text: z.string() });
/** Notes beside lines: each on a real, non-blank line of the code, one per line, short. */
export function cleanNotes(raw: unknown, lines: readonly string[]): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  for (const x of Array.isArray(raw) ? raw : []) {
    const p = Note.safeParse(x);
    if (!p.success || out.length >= CODE.notes) continue;
    const t = clip(p.data.text, CODE.noteChars);
    if (!t || !lines[p.data.line - 1]?.trim() || out.some((n) => n.line === p.data.line)) continue;
    out.push({ line: p.data.line, text: t });
  }
  return out.sort((a, b) => a.line - b.line);
}

/** Language names as a class reads them ("cpp" is C++), by the lowercase name a model or a speaker uses. */
const LANGUAGES: Record<string, string> = {
  python: "Python", py: "Python", python3: "Python", java: "Java", javascript: "JavaScript", js: "JavaScript", typescript: "TypeScript", ts: "TypeScript",
  "c++": "C++", cpp: "C++", c: "C", "c#": "C#", csharp: "C#", "c sharp": "C#", go: "Go", golang: "Go", rust: "Rust", kotlin: "Kotlin", swift: "Swift",
  ruby: "Ruby", php: "PHP", sql: "SQL", bash: "Bash", shell: "Shell", haskell: "Haskell", scala: "Scala", dart: "Dart", lua: "Lua", perl: "Perl", matlab: "MATLAB", r: "R", pseudocode: "Pseudocode",
};
/** A language's usual name; one not on the list stays as written. */
export const languageName = (s: string) => LANGUAGES[s.trim().toLowerCase()] ?? s.trim();

// ---------- traces ----------

const NULLISH = /^(?:null|none|nil|undefined|-|_|∅)$/i;
const RawValue = z.object({
  view: z.string(),
  items: z.array(z.unknown()).optional().catch(undefined),
  pairs: z.array(z.unknown()).optional().catch(undefined),
  edges: z.array(z.unknown()).optional().catch(undefined),
  marks: z.array(z.unknown()).optional().catch(undefined),
});
/**
 * A step's changes: the model writes a list of {view, ...value}; a trace already checked keeps them by view id. Both
 * read the same, so checking a checked trace again (the browser, a saved board) gives it back unchanged.
 */
const SetList = z.unknown().optional().transform((s): unknown[] => (Array.isArray(s) ? s : s && typeof s === "object" ? Object.entries(s).map(([view, v]) => ({ ...(v && typeof v === "object" ? v : {}), view })) : []));
const RawStep = z.object({ line: z.number(), say: z.string(), set: SetList });
const RawView = z.object({ id: z.string(), kind: z.string(), label: z.string().optional().catch(undefined) });
const RawTrace = z.object({ input: z.string().catch(""), result: z.string().catch(""), views: z.array(z.unknown()), steps: z.array(z.unknown()) });
const Pair = z.object({ key: z.union([z.string(), z.number(), z.boolean()]), value: z.union([z.string(), z.number(), z.boolean(), z.null()]) });
const Edge = z.object({ from: z.union([z.string(), z.number()]), to: z.union([z.string(), z.number()]) });
const RawMark = z.object({ name: z.string(), at: z.number().int() });

/** A value as shown: strings, numbers and booleans in words (a JSON null as "null"), cut to `max`; null when it is none of those. */
const shown = (v: unknown, max: number = TRACE.value): string | null => (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? clip(String(v), max) : v === null ? "null" : null);

const DEFAULT_LABEL: Record<ViewKind, string> = { vars: "variables", array: "array", stack: "stack", queue: "queue", list: "linked list", map: "map", tree: "tree", graph: "graph", output: "output" };

/** One view's new value, checked for its kind; null when it is not a value of that kind. */
function cleanValue(kind: ViewKind, raw: z.infer<typeof RawValue>): ViewValue | null {
  const v: ViewValue = { items: [], pairs: [], edges: [], marks: [] };
  if (PAIRED.has(kind)) {
    for (const x of raw.pairs ?? []) {
      const p = Pair.safeParse(x);
      if (!p.success) return null;
      const key = clip(String(p.data.key), TRACE.key);
      if (!key || v.pairs.some((q) => q.key === key)) return null;
      v.pairs.push({ key, value: shown(p.data.value)! });
    }
    return v.pairs.length <= TRACE.pairs ? v : null;
  }
  const max = kind === "tree" ? TRACE.treeSlots : kind === "output" ? TRACE.output : TRACE.items;
  for (const x of raw.items ?? []) {
    const s = shown(x, kind === "output" ? TRACE.say : TRACE.value);
    if (s === null) return null;
    // An empty slot of a tree (level order) is "".
    v.items.push(kind === "tree" && NULLISH.test(s) ? "" : s);
  }
  if (v.items.length > max) return null;
  if (kind === "tree") {
    while (v.items.length && !v.items.at(-1)) v.items.pop();
    // Every node has its parent: a child under an empty slot is not a tree.
    if (v.items.some((s, i) => s && i > 0 && !v.items[(i - 1) >> 1])) return null;
  }
  if (kind === "graph") {
    if (new Set(v.items).size !== v.items.length || v.items.some((s) => !s)) return null;
    for (const x of raw.edges ?? []) {
      const p = Edge.safeParse(x);
      const from = p.success ? String(p.data.from) : "", to = p.success ? String(p.data.to) : "";
      if (!v.items.includes(from) || !v.items.includes(to) || from === to) return null;
      if (!v.edges.some((e) => (e.from === from && e.to === to) || (e.from === to && e.to === from))) v.edges.push({ from, to });
    }
    if (v.edges.length > TRACE.edges) return null;
  }
  if (MARKED.has(kind)) {
    for (const x of raw.marks ?? []) {
      const p = RawMark.safeParse(x);
      const name = p.success ? clip(p.data.name, TRACE.mark) : "";
      // A pointer past the end ("i = len") is not drawn; a pointer to nothing is not a pointer.
      if (!p.success || !name || p.data.at < 0 || p.data.at >= v.items.length || (kind === "tree" && !v.items[p.data.at])) continue;
      if (v.marks.length < TRACE.marks && !v.marks.some((m) => m.name === name)) v.marks.push({ name, at: p.data.at });
    }
  }
  return v;
}

/** A view id as the model wrote it, made safe to use as a part id. */
const viewId = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 16);

/**
 * The model's trace, kept only where it checks out against `lines` (the code it runs): known views (at most
 * TRACE.views, ids made unique), and steps on real lines of the code with a caption, each setting only known views to
 * values of their kind. A step that fails is dropped; a trace with fewer than TRACE.minSteps good steps, or that
 * dropped more than a quarter of them (it does not follow the code), is null.
 */
export function cleanTrace(raw: unknown, lines: readonly string[]): Trace | null {
  const t = RawTrace.safeParse(raw);
  if (!t.success) return null;
  const views: View[] = [];
  for (const x of t.data.views) {
    const p = RawView.safeParse(x);
    const kind = p.success ? (VIEW_KINDS as readonly string[]).find((k) => k === p.data.kind.trim().toLowerCase()) as ViewKind | undefined : undefined;
    const id = p.success ? viewId(p.data.id) : "";
    if (!kind || !id || views.some((v) => v.id === id) || views.length >= TRACE.views) continue;
    views.push({ id, kind, label: clip(p.data!.label ?? "", TRACE.label) || DEFAULT_LABEL[kind] });
  }
  if (!views.length) return null;
  const steps: TraceStep[] = [];
  const raws = t.data.steps.slice(0, TRACE.steps);
  for (const x of raws) {
    const p = RawStep.safeParse(x);
    if (!p.success || !Number.isInteger(p.data.line) || !lines[p.data.line - 1]?.trim()) continue;
    const say = clip(p.data.say, TRACE.say);
    if (!say) continue;
    const set: Record<string, ViewValue> = {};
    let ok = true;
    for (const y of p.data.set) {
      const r = RawValue.safeParse(y);
      const view = r.success ? views.find((v) => v.id === viewId(r.data.view)) : undefined;
      const value = view ? cleanValue(view.kind, r.data!) : null;
      if (!view || !value) { ok = false; break; }
      set[view.id] = value;
    }
    if (ok) steps.push({ line: p.data.line, say, set });
  }
  if (steps.length < TRACE.minSteps || steps.length < raws.length * 0.75) return null;
  return { input: clip(t.data.input, TRACE.input), result: clip(t.data.result, TRACE.result), views, steps };
}

const EMPTY: ViewValue = { items: [], pairs: [], edges: [], marks: [] };

/** What every view holds after each step (a view not set yet is empty). */
export function statesOf(trace: Trace): Record<string, ViewValue>[] {
  let now: Record<string, ViewValue> = Object.fromEntries(trace.views.map((v) => [v.id, EMPTY]));
  return trace.steps.map((s) => (now = { ...now, ...s.set }));
}

/** Part ids of a view's pieces: an item, a key's row, a pointer, an edge (drawn by src/library/code.ts). */
export const partOf = {
  item: (view: string, i: number) => `${view}.i${i}`,
  pair: (view: string, key: string) => `${view}.k.${key}`,
  mark: (view: string, name: string) => `${view}.m.${name}`,
  edge: (view: string, from: string, to: string) => `${view}.e.${from}.${to}`,
};

/** The pieces of a view, by part id, with what each shows (so two states can be compared). */
function piecesOf(id: string, v: ViewValue): Map<string, string> {
  const out = new Map<string, string>();
  v.items.forEach((s, i) => s && out.set(partOf.item(id, i), s));
  for (const p of v.pairs) out.set(partOf.pair(id, p.key), p.value);
  for (const m of v.marks) out.set(partOf.mark(id, m.name), String(m.at));
  for (const e of v.edges) out.set(partOf.edge(id, e.from, e.to), "");
  return out;
}

/** The parts that are new or show something new at step `k` (they draw in), compared with the step before. */
export function changedAt(trace: Trace, states: Record<string, ViewValue>[], k: number): string[] {
  const out: string[] = [];
  for (const v of trace.views) {
    const before = k > 0 ? piecesOf(v.id, states[k - 1]![v.id]!) : new Map<string, string>();
    for (const [part, s] of piecesOf(v.id, states[k]![v.id]!)) if (before.get(part) !== s) out.push(part);
  }
  return out;
}

/** How long step `k` shows. */
export const stepMs = (s: TraceStep) => Math.min(RUN.maxMs, RUN.baseMs + s.say.length * RUN.perCharMs);

/** Where a run is at `now` (epoch ms): the step showing, whether it has finished, and since when that has shown. */
export interface RunAt { step: number; done: boolean; since: number; paused: boolean; next: number | null }

/**
 * The step a run shows at `now`, from its state alone: the same answer on the live board, in Playback and in the
 * export. `since`: epoch ms when this step (or "done") began showing; `next`: when it changes (null: it won't).
 */
export function runAt(trace: Trace, run: RunState, now: number): RunAt {
  const n = trace.steps.length;
  let k = Math.max(0, Math.min(n - 1, Math.floor(run.from) || 0));
  if (run.paused) return { step: k, done: false, since: run.at, paused: true, next: null };
  let t = run.at;
  while (k < n && now >= t + stepMs(trace.steps[k]!)) t += stepMs(trace.steps[k++]!);
  if (k >= n) return { step: n - 1, done: true, since: t, paused: false, next: null };
  return { step: k, done: false, since: t, paused: false, next: t + stepMs(trace.steps[k]!) };
}

/** Voice controls of a run (commands.ts): step on or back, pause, play on (or from the start once done), start again. */
export type RunControl = "next" | "back" | "pause" | "play" | "again";

/** The run after a control at `now`; null when it changes nothing (already paused, no step before the first...). */
export function controlRun(trace: Trace, run: RunState | undefined, c: RunControl, now: number): RunState | null {
  if (c === "again" || !run) return c === "again" || c === "play" ? { at: now, from: 0 } : null;
  const at = runAt(trace, run, now), last = trace.steps.length - 1;
  switch (c) {
    case "pause": return at.paused || at.done ? null : { at: now, from: at.step, paused: true };
    case "play": return at.done ? { at: now, from: 0 } : at.paused ? { at: now, from: at.step } : null;
    case "next": return at.done || at.step >= last ? null : { at: now, from: at.step + 1, ...(at.paused ? { paused: true } : {}) };
    case "back": return at.done ? { at: now, from: last, paused: true } : at.step > 0 ? { at: now, from: at.step - 1, ...(at.paused ? { paused: true } : {}) } : null;
  }
}

// ---------- the stored drawing ----------

const Lines = z.array(z.string().max(CODE.maxCols)).min(1).max(CODE.maxLines);
const Payload = z.object({ title: z.string().max(200), language: z.string().max(40), lines: Lines, notes: z.array(z.unknown()).catch([]), trace: z.unknown().optional() });
const Run = z.object({ at: z.number().finite(), from: z.number().int().min(0), paused: z.boolean().optional() });

/**
 * A code drawing's payload as stored on the board (or in a shared board someone else saved): checked like a model's
 * answer, since a saved file can say anything. Null when it is not one.
 */
export function readCode(payload: string): CodeData | null {
  let json: unknown;
  try { json = JSON.parse(payload); } catch { return null; }
  const p = Payload.safeParse(json);
  if (!p.success) return null;
  const lines = p.data.lines.map((l) => l.replace(/[\u0000-\u001f\u007f]/g, ""));
  const trace = p.data.trace === undefined ? null : cleanTrace(p.data.trace, lines);
  return { title: clip(p.data.title, CODE.title), language: clip(p.data.language, CODE.language), lines, notes: cleanNotes(p.data.notes, lines), ...(trace ? { trace } : {}) };
}

/** A run state from shape meta (anything), or null. */
export const readRun = (v: unknown): RunState | null => {
  const p = Run.safeParse(v);
  return p.success ? { at: p.data.at, from: p.data.from, ...(p.data.paused ? { paused: true } : {}) } : null;
};

// ---------- what was said ----------

/** Speech about code: only then may the board write code (it never invents a program for a topic told in words). */
const CODE_SAID = /\b(?:code|coding|coded|program(?:s|me)?|function|method|class|algorithm|implement\w*|pseudo ?code|snippet|script|syntax|loop|recursion|recursive|python|java|javascript|typescript|c\+\+|c#|c sharp|golang|go lang|rust|kotlin|swift|ruby|php|sql|bash|haskell|scala|dart|lua|perl|matlab)(?=\W|$)/i;
export const codeSaid = (said: string) => CODE_SAID.test(said);

/** Speech asking to see code run: only then does a run start (it costs a model call). */
const RUN_SAID = /\b(?:run|runs|running|trace|tracing|walk(?:s|ing)? (?:\w+ )?through|step(?:s|ping)? through|dry ?run|execut\w*|simulat\w*|animat\w*|visuali[sz]\w*|what happens|how (?:it|this|that|the code|the program|the function) (?:works|runs|executes)|show (?:me |us |them )?how|line by line|step by step)\b/i;
export const runSaid = (said: string) => RUN_SAID.test(said);

/** "Run it again", "replay": the same run from the start, no new trace. */
const AGAIN_SAID = /\b(?:again|replay|once more|one more time|from the (?:start|beginning|top))\b/i;
export const againSaid = (said: string) => AGAIN_SAID.test(said);
