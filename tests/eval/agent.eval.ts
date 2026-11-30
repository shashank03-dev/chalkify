// Tool-calling decision eval: a real model (any provider in .env.local; PROVIDER=gemini|anthropic|groq|openai|
// openrouter|ollama and MODEL=<id> pick one, default the lane the server tries first) with the board tools (tools.ts), labelled sentences (teaching, orders,
// shapes and composition, growing a diagram, motion, half sentences, no invention).
// Run: npm run eval:agent   (RUNS=2 to repeat, ONLY=<regex> for a subset; report in test-results/eval-agent.txt and kept
// in logs/eval/)
import { it } from "vitest";
import fs from "node:fs";
import type { Plan, PlanTarget, Step } from "@/board/plan";
import type { BoardItem, Item } from "@/board/types";
import { askAgent } from "@/server/agent";
import { toPlan } from "@/server/gemini";
import { SESSION } from "@/board/session";
import { PackStore } from "@/server/packs";
import { lanesFromEnv } from "@/server/pool";

type Row = [string, string] | [string, string, [string, string][]];
interface Case { say: string; board?: Row[]; want: string; recent?: string; earlier?: string; unfinished?: boolean; pack?: string; notes?: string; check?: (p: Plan) => string | null }

const TREE: Row = ["diagram", "Binary tree", [["root", "Root"], ["left", "Left child"], ["right", "Right child"]]];
const FMA: Row = ["formula", "F = ma", [["v1", "F: net force"], ["v2", "m: mass"]]];
const LESSON: Row[] = [["note", "Forces"], TREE, FMA];
const FLOW: Row[] = [["diagram", "App request flow", [["u", "user"], ["p", "phone"], ["s", "server"]]]];
/** Nodes a plan draws or adds, by id, with their label and icon. */
const newNodes = (p: Plan) => p.steps.flatMap((s) => (s.do === "draw" && s.item.kind === "diagram" ? s.item.nodes : s.do === "add_to" ? s.nodes : []));
/** A demo plan must use the pack's part ids, labels and pictures, and add only the parts named in FRESH. */
const parts = (want: Record<string, [string, string]>, extra = (_p: Plan) => null as string | null) => (p: Plan) => {
  const got = newNodes(p);
  for (const [id, [label, icon]] of Object.entries(want)) {
    const n = got.find((x) => x.id === id);
    if (!n) return `part ${id} not drawn (got ${got.map((x) => x.id).join(", ") || "none"})`;
    if (n.label !== label || n.icon !== icon) return `part ${id} drawn as ${n.label} [${n.icon}], want ${label} [${icon}]`;
  }
  const more = got.filter((x) => !(x.id in want));
  return more.length ? `drew parts nobody named: ${more.map((x) => x.id).join(", ")}` : extra(p);
};
/** Every picture a plan draws, by label: diagram nodes and added nodes (an icon picture is a one-node diagram) and doodles. */
const pictures = (p: Plan) => [
  ...newNodes(p).map((n) => ({ label: n.label, icon: n.icon })),
  ...p.steps.flatMap((s) => (s.do === "draw" && s.item.kind === "doodle" ? [{ label: s.item.title, icon: s.item.doodle as string | undefined }] : [])),
];
/**
 * Picture fit (2026-11-30, from real misses in logs/decide.jsonl): a label matching `who` must be drawn as one of
 * `ok` or with no picture, never as anything else; `need`: at least that many pictures overall (so a fix never
 * strips good icons).
 */
const fits = (who: RegExp, ok: string[], need = 0) => (p: Plan) => {
  const all = pictures(p), bad = all.filter((x) => who.test(x.label) && x.icon && !ok.includes(x.icon));
  if (bad.length) return `wrong picture: ${bad.map((x) => `${x.label} [${x.icon}]`).join(", ")}`;
  const with_ = all.filter((x) => x.icon).length;
  return with_ < need ? `only ${with_} pictures, want ${need}+` : null;
};
const LISTEN: Row[] = [["diagram", "How Chalkify listens", [["presenter", "Presenter"], ["browser", "Browser"]]]];
const SYSTEM: Row[] = [["diagram", "How Chalkify works", [["presenter", "Presenter"], ["browser", "Browser"], ["deepgram", "Deepgram"], ["server", "App server"], ["gemini", "Gemini"], ["board", "Board"]]]];
/** Notes as research returned them for "The water cycle" (logs/research-probe.txt, 2026-11-26). */
const WATER_NOTES = "The water cycle: Sun [sun], Ocean [sea], Water Vapor [cloud], Clouds [cloud], Precipitation [rain], Rivers and Lakes\nlinks: Sun -> Ocean (heats); Ocean -> Water Vapor (evaporates into); Water Vapor -> Clouds (forms); Clouds -> Precipitation (produces); Precipitation -> Rivers and Lakes (collects in); Rivers and Lakes -> Ocean (flows into)\nusual order: Sun, Ocean, Water Vapor, Clouds, Precipitation, Rivers and Lakes";
/** Only the things FRESH names: nothing from the notes that was not said yet. */
const onlySaid = (unsaid: RegExp) => (p: Plan) => {
  const extra = newNodes(p).filter((n) => unsaid.test(n.label));
  return extra.length ? `drew from the notes before it was said: ${extra.map((n) => n.label).join(", ")}` : null;
};
const COMPOSED: Row[] = [["shape", "circle"], ["shape", "square inside circle"]];
const noLabel = (p: Plan) => (p.steps.some((s) => s.do === "draw" && s.item.kind === "shape" && s.item.label) ? "shape got a label nobody said" : null);

/** Anything drawn (a picture-fit case checks the pictures, not the shape of the answer). */
const DREW = "(?!nothing$).+";
const CASES: Case[] = [
  // Picture fit, said the way people talk. People are people (never the thing they work on); no near icon.
  { board: [["note", "Hiring plan next quarter"]], say: "So, um, for next quarter we need, like, two backend engineers, one designer and, uh, a support lead.", want: DREW, check: fits(/engineer|designer|lead|developer|dev\\b/i, ["person", "people"]) },
  { say: "And then the design team, you know, they hand the mockups over to the frontend devs.", board: [["note", "How we ship"]], want: DREW, check: fits(/team|devs?\\b|developer|designer/i, ["person", "people"]) },
  { say: "Inside the leaf there's the chloroplast, and the chloroplast, yeah, it's where the sugar gets made.", board: [["note", "Photosynthesis"]], want: DREW, check: fits(/chloroplast/i, ["plant-cell", "leaf"]) },
  { say: "Jobs go into a queue and, um, the workers just pick them up one by one.", want: DREW, check: fits(/queue/i, ["queue"]) },
  // Controls: good pictures must stay.
  { say: "In 1757 Robert Clive and the East India Company fought Siraj-ud-Daulah, the Nawab of Bengal.", board: [["note", "Battle of Plassey"]], want: DREW, check: fits(/^$/, [], 2) },
  { say: "The browser sends the request to the server, and the server reads the database.", want: DREW, check: fits(/^$/, [], 3) },

  // Teaching
  { say: "Good morning everyone, please settle down.", want: "nothing" },
  // A topic announced: the heading and one picture of its core (a formula for a law); never more than that.
  { say: "Today we will learn Newton's second law.", want: "heading(\\+(formula|picture|diagram|component|doodle)(@below)?)?" },
  { say: "Today we will talk about the French Revolution.", want: "heading(\\+(picture|doodle|component|diagram)(@below)?)?" },
  // The same, said the way people really talk: fillers, a false start. Its parts must wait until they are taught.
  { say: "Um, okay so, uh, today we're gonna, like, look at how photosynthesis works, yeah?", want: "heading(\\+(picture|doodle|component|diagram)(@below)?)?", check: onlySaid(/water|sun|carbon|oxygen|glucose|sugar|chlorophyll|light/i) },
  { say: "Let's learn about the water cycle today.", want: "heading\\+(doodle|picture|component)(@below)?" },
  { say: "The net force on an object equals its mass times its acceleration, F equals m a.", board: [["note", "Newton's Second Law"]], want: "formula(@below)?" },
  { say: "Now picture a block resting on an inclined plane at thirty degrees, with gravity pulling it down.", board: [["note", "Newton's Second Law"]], want: "component(@below)?" },
  { say: "Okay, does anyone have a question?", board: [["note", "Newton's Second Law"]], want: "nothing" },
  { say: "Speed is distance divided by time.", want: "formula" },
  { say: "A binary tree has a root, and every node has at most two children.", want: "component|picture|diagram" },
  { say: "A plant cell has a cell wall, a membrane, a nucleus and chloroplasts.", want: "doodle|component" },
  { say: "The heart has four chambers: two atria and two ventricles.", want: "doodle" },
  { say: "The sun heats the sea, the water rises and forms clouds, and then it falls back down as rain.", want: "doodle|picture|component" },
  { say: "Alright, open your notebooks to page forty.", want: "nothing" },
  { say: "So, um, yeah, okay.", want: "nothing" },
  { say: "By the way, did any of you watch the cricket match last night?", board: LESSON, want: "nothing" },
  // Orders
  { say: "Okay class, let me clean the whole board off before we move on to waves.", board: LESSON, want: "erase:all" },
  { say: "Can you point out the root node in the tree diagram?", board: LESSON, want: "animate:point:s2\\.root" },
  { say: "Zoom in on the formula please.", board: LESSON, want: "camera:zoom_to:s3(\\.v\\d)?" },
  { say: "Remove the tree diagram from the board.", board: LESSON, want: "erase:it:s2" },
  { say: "Make the tree a bit bigger so the back row can see it.", board: LESSON, want: "change:bigger:s2" },
  { say: "Scratch that, remove the last drawing.", board: [["formula", "Speed"]], want: "erase:last" },
  { say: "Now we erase the error term from both sides of the equation.", board: LESSON, want: "nothing|formula|note" },
  // Who it is said to (added 2026-11-27)
  { say: "Chalkify, zoom in on the formula.", board: LESSON, want: "camera:zoom_to:s3(\\.v\\d)?" },
  { say: "Zoom in on a cell and you will see the nucleus right in the middle.", board: LESSON, want: "nothing|doodle|picture|diagram|component|sketch" },
  { say: "Priya, can you read the first line out loud for everyone?", board: LESSON, want: "nothing" },
  { say: "Good question Arjun, the root is simply the topmost node of the tree.", board: LESSON, want: "nothing|animate:point:s2\\.root|change:label:s2\\.root" },
  { say: "Can everyone at the back see the board clearly?", board: LESSON, want: "nothing" },
  // Its own drawings (added 2026-11-27): no doodle, library drawing or icon shows these
  { say: "A hot-air balloon has a huge envelope, a burner, and a basket hanging underneath.", want: "sketch|heading\\+sketch(@below)?" },
  { say: "The acoustic guitar has a hollow body, a long neck and six strings.", want: "sketch|heading\\+sketch(@below)?" },
  { say: "Focus on the tree diagram.", board: LESSON, want: "camera:zoom_to:s2(\\.\\w+)?" },
  // Shapes and one picture, not two
  { say: "Draw a circle.", want: "shape", check: noLabel },
  { say: "Draw a square inside a circle.", want: "shape\\+shape@inside", check: noLabel },
  { say: "Now put a star inside it.", board: [["shape", "circle"]], want: "shape@inside|change:move", check: noLabel },
  { say: "Draw a triangle with the word roof under it.", want: "shape", check: (p) => (p.steps.some((s) => s.do === "draw" && s.item.kind === "shape" && /roof/i.test(s.item.label ?? "")) ? null : "label roof missing") },
  { say: "Draw a book.", want: "picture|doodle" },
  { say: "Make the circle red.", board: [["shape", "circle"]], want: "change:color:s1" },
  { say: "Draw another circle.", board: [["shape", "circle"]], want: "shape(@(right_of|left_of|above|below))?", check: noLabel },
  // Product demo: no invention, build up one flow
  { say: "Today I want to show you how our app works.", want: "heading" },
  { say: "The user opens the app on their phone and the phone sends the request to our server.", want: "picture|diagram" },
  { say: "And then the server checks the user in the database.", board: FLOW, want: "add_to:s1" },
  // EARLIER gives the whole story: "it" is the water from before RECENT.
  { say: "And then it falls back down as rain.", earlier: "Today we learn the water cycle. The sun heats the sea and the water evaporates and rises into the clouds.", board: [["diagram", "Water cycle", [["s", "sun"], ["e", "evaporation"], ["c", "clouds"]]]], want: "add_to:s1(\\+animate:\\w+:s1)?" },
  { say: "And the server sends the answer back to the phone.", board: FLOW, want: "add_to:s1(\\+animate:flow:s1)?|animate:flow:s1|connect" },
  { say: "and then the server", board: FLOW, unfinished: true, want: "nothing" },
  { say: "So the request travels from the phone to the server and back again.", board: FLOW, want: "animate:flow:s1" },
  // Motion and connections
  { say: "And the earth keeps spinning on its axis, once every day.", board: [["doodle", "Earth"]], want: "animate:spin:s1" },
  { say: "Draw an arrow from the sun to the flower.", board: [["doodle", "Sun"], ["doodle", "Flower"]], want: "connect" },
  { say: "Put that on the board.", recent: "Ohm's law says voltage equals current times resistance. Put that on the board.", want: "formula" },
  // Topic notes from research: names and pictures help; nothing is drawn before it is said
  { notes: WATER_NOTES, say: "The sun heats the sea and the water rises into the clouds.", board: [["note", "The water cycle"]], want: "(picture|diagram|doodle|component)(@below)?|add_to:s\\d", check: onlySaid(/precip|rain|river|lake/i) },
  { notes: WATER_NOTES, say: "First, the sun heats the sea.", board: [["note", "The water cycle"]], want: "(picture|diagram)(@below)?", check: onlySaid(/cloud|vapou?r|precip|rain|river|lake/i) },
  // Product demo with a Demo Pack (demo-packs/chalkify.json): prepared parts, drawn only when named
  { pack: "chalkify", say: "Everything starts with me, the speaker, talking to the browser.", want: "picture", check: parts({ presenter: ["Presenter", "person"], browser: ["Browser", "browser"] }) },
  { pack: "chalkify", say: "Then the browser streams your audio to Deepgram.", board: LISTEN, want: "add_to:s1", check: parts({ deepgram: ["Deepgram", "mic"] }, (p) => (p.steps.some((s) => s.do === "add_to" && s.edges.some((e) => e.from === "browser" && e.to === "deepgram")) ? null : "no arrow browser -> deepgram")) },
  { pack: "chalkify", say: "The browser is where everything happens for you.", board: LISTEN, want: "nothing|animate:\\w+:s1(\\.browser)?|camera:zoom_to:s1(\\.browser)?", check: parts({}) },
  { pack: "chalkify", say: "So what happens when I speak, from my voice to a drawing?", board: SYSTEM, want: "animate:flow:s1" },
  { pack: "chalkify", say: "Then the app server asks jiminy what to draw.", board: [["diagram", "How Chalkify works", [["presenter", "Presenter"], ["browser", "Browser"], ["server", "App server"]]]], want: "add_to:s1", check: parts({ gemini: ["Gemini", "chip"] }) },
  // A drawing inside another is its own line; a part is never widened to the whole drawing
  { say: "Make the square red.", board: COMPOSED, want: "change:color:s2" },
  { say: "Erase the square.", board: COMPOSED, want: "erase:it:s2" },
  { say: "Make the circle bigger.", board: COMPOSED, want: "change:bigger:s1" },
  // "it" is the newest line: the square, which is what was just drawn
  { say: "Make it bigger.", board: COMPOSED, want: "change:bigger:s2" },
  { say: "Make the server blue.", board: FLOW, want: "change:color:s1\\.s" },
  { say: "Remove the server from the diagram.", board: FLOW, want: "erase:it:s1\\.s" },
  // Asked by name (added 2026-11-30): a direct request to the board is answered from knowledge, as pictures
  { say: "Can you please list the ingredients we need for lemon rice?", board: [["note", "How to make lemon rice"]], want: "(picture|sketch|doodle)(@\\w+)?(\\+(picture|sketch|doodle)(@\\w+)?)*" },
  { say: "Who here knows the ingredients for lemon rice?", board: [["note", "How to make lemon rice"]], want: "nothing" },
  // Misheard words (added 2026-11-30): the fix is learned, the board's own label is changed
  { say: "No, that's not polyogre, it's puliyogare, the tamarind rice from temples. Fix the word.", board: [["note", "How to make polyogre"]], want: "nothing|change:label:s1", check: (p) => (p.fixes?.some((f) => /polyogre/i.test(f.wrong) && /puliyogare/i.test(f.right)) ? null : `no fix learned (got ${JSON.stringify(p.fixes ?? [])})`) },
  // Real things as pictures, not boxes with words
  { say: "On your desk you need a pencil, a ruler, an eraser and a compass.", want: "(picture|sketch|doodle)(@\\w+)?(\\+(picture|sketch|doodle)(@\\w+)?)*" },
];

const kindOf = (i: Item) => (i.kind === "diagram" && i.nodes.filter((n) => n.icon).length * 2 >= i.nodes.length ? "picture" : i.kind === "note" && i.style === "heading" ? "heading" : i.kind);
const refOf = (t: PlanTarget | undefined, board: BoardItem[]) => (!t ? "" : "ref" in t ? t.ref : `s${board.findIndex((b) => b.id === t.id) + 1}${t.part ? "." + t.part : ""}`);

/** An add_to arrow the board would drop: one end is neither a node of that diagram nor a node the step adds. */
function badEdge(p: Plan, board: BoardItem[]): string | null {
  for (const s of p.steps) {
    if (s.do !== "add_to" || !("id" in s.target)) continue;
    const id = s.target.id;
    const ids = new Set([...(board.find((b) => b.id === id)?.parts ?? []), ...s.nodes].map((n) => n.id));
    const e = s.edges.find((x) => !ids.has(x.from) || !ids.has(x.to));
    if (e) return `arrow to an unknown node: ${e.from} -> ${e.to}`;
  }
  return null;
}

/** An erase the session would skip: not sure enough to run (SESSION.commitAt), so a real order would do nothing. */
const unsureErase = (p: Plan) => (p.steps.some((s) => s.do === "erase" && s.what !== "last") && p.sure < SESSION.commitAt ? `erase not sure enough to run (sure ${p.sure})` : null);

function summary(p: Plan, board: BoardItem[]): string {
  if (!p.steps.length) return "nothing";
  return p.steps.map((s: Step) => {
    switch (s.do) {
      case "draw": return `${kindOf(s.item)}${s.at ? `@${s.at.relation}` : ""}`;
      case "add_to": return `add_to:${refOf(s.target, board)}`;
      case "connect": return "connect";
      case "change": return `change:${s.at ? "move" : s.size ?? (s.color ? "color" : "label")}:${refOf(s.target, board)}`;
      case "animate": return `animate:${s.motion}:${refOf(s.target, board)}`;
      case "camera": return `camera:${s.op}${s.target ? `:${refOf(s.target, board)}` : ""}`;
      case "erase": return `erase:${s.what}${s.target ? `:${refOf(s.target, board)}` : ""}`;
    }
  }).join("+");
}

it("agent decision quality", async () => {
  const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  // The lanes the server would build; PROVIDER and MODEL narrow them (the eval spreads calls over the keys left).
  // Default: the first lane's model (the one the server tries first).
  const all = lanesFromEnv(env).filter((l) => !process.env.PROVIDER || l.id.startsWith(process.env.PROVIDER));
  const lanes = all.filter((l) => l.model === (process.env.MODEL ?? all[0]?.model));
  if (!lanes.length) throw new Error("no lane for PROVIDER/MODEL: set that provider's key (and models) in .env.local");
  const model = `${lanes[0]!.id.split("/")[0]!.replace(/^k\d+$/, "gemini").replace(/\d+$/, "")} ${lanes[0]!.model}`;
  const runs = Number(process.env.RUNS ?? 1);
  const only = process.env.ONLY ? new RegExp(process.env.ONLY, "i") : null;
  const out: string[] = [];
  const packs = new PackStore();
  let call = 0;
  for (let run = 1; run <= runs; run++) {
    let pass = 0, n = 0, ms = 0;
    for (const c of CASES.filter((x) => !only || only.test(x.say))) {
      const board: BoardItem[] = (c.board ?? []).map(([kind, title, parts], i) => ({ id: `shape:${i}`, kind: kind as never, title, ...(kind === "note" ? { heading: true } : {}), ...(parts ? { parts: parts.map(([id, label]) => ({ id, label })) } : {}) }));
      const t = Date.now();
      let calls: { name: string; args: unknown }[] | null = null, turns = 0;
      const why: string[] = []; // failed attempts, in the pool's terms
      for (let attempt = 0; attempt < 3 && !calls; attempt++) {
        const lane = lanes[call++ % lanes.length]!; // spread over the keys (separate projects), like the pool
        const loaded = c.pack ? await packs.load(c.pack) : null;
        if (loaded && !loaded.ok) throw new Error(`pack ${c.pack}: ${loaded.problems.join("; ")}`);
        const notes = process.env.NO_NOTES ? undefined : c.notes;
        const a = await askAgent({ recent: c.recent ?? c.say, fresh: c.say, board, ...(c.earlier ? { earlier: c.earlier } : {}), ...(notes ? { notes } : {}), ...(c.unfinished ? { unfinished: true } : {}) }, lane, fetch, AbortSignal.timeout(20000), undefined, loaded?.ok ? loaded.brief : undefined);
        if (a.ok) ({ calls, turns } = a);
        else { why.push(a.kind); await new Promise((res) => setTimeout(res, 1500)); }
      }
      const took = Date.now() - t;
      ms += took; n++;
      const loadedPack = c.pack ? await packs.load(c.pack) : null;
      // The same path as the server: in a demo, aliases count as names and parts become the prepared ones.
      const plan = toPlan(calls ?? [], { recent: c.recent ?? c.say, fresh: c.say, board, ...(c.unfinished ? { unfinished: true } : {}) }, loadedPack?.ok ? loadedPack.pack : undefined);
      const got = calls ? summary(plan, board) : `(no answer: ${why.join(", ")})`;
      const extra = calls ? (c.check?.(plan) ?? badEdge(plan, board) ?? unsureErase(plan)) : null;
      const ok = !!calls && new RegExp(`^(${c.want})$`).test(got) && !extra;
      if (ok) pass++;
      out.push(`${ok ? "PASS" : "FAIL"} ${String(took).padStart(5)}ms ${turns}turn want=${c.want.padEnd(12)} got=${got}${extra ? ` (${extra})` : ""} | ${c.say.slice(0, 60)} | plan="${plan.plan.slice(0, 120)}" sure=${plan.sure} calls=${JSON.stringify(calls).slice(0, 500)}`);
    }
    out.push(`run ${run} ${model} tools: ${pass}/${n}, avg ${Math.round(ms / n)} ms`);
  }
  fs.mkdirSync("test-results", { recursive: true });
  fs.writeFileSync("test-results/eval-agent.txt", out.join("\n") + "\n");
  // Kept: Playwright clears test-results/ on every run. logs/ is gitignored.
  fs.mkdirSync("logs/eval", { recursive: true });
  fs.writeFileSync(`logs/eval/agent-${new Date().toISOString().replace(/[:.]/g, "-")}${only ? "-subset" : ""}.txt`, out.join("\n") + "\n");
  process.stdout.write(out.filter((l) => !l.startsWith("PASS")).join("\n") + "\n");
}, 1_800_000);
