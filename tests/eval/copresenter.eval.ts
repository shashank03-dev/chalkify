// Co-presenter decision eval: second takes, callbacks, corrections, coverage in other words, and
// lines that must do nothing, on a real model through the same path as the server (askAgent -> toPlan).
// Run: pnpm eval:decide (all evals) or pnpm eval:copresenter; PROVIDER= / MODEL= pick the lane, ONLY=<regex> a subset.
// Pass bar: ANY false correction on a true-but-surprising trap fails the whole eval; 90% or more on the rest.
// The report goes to test-results/eval-copresenter.txt and logs/eval/.
import { it } from "vitest";
import fs from "node:fs";
import { checkTake, framed, grounded, type Plan } from "@/board/plan";
import { SESSION } from "@/board/session";
import type { BoardItem, RoadmapLine } from "@/board/types";
import { askAgent } from "@/server/agent";
import { toPlan } from "@/server/gemini";
import { lanesFromEnv } from "@/server/pool";

type Row = [string, string] | [string, string, [string, string][]];
type Kind = "take" | "same" | "recall" | "correct" | "trap" | "quoted" | "simple" | "covers" | "nothing" | "burst" | "sketch" | "redraw" | "noredraw";
interface Case { kind: Kind; say: string; board?: Row[]; older?: Row[]; roadmap?: string[]; recent?: string; /** take: the original; recall: the drawing; covers: the item */ want?: string }

const BLOOD: Row = ["diagram", "Blood flow", [["h", "heart"], ["l", "lungs"], ["b", "body"]]];
const WATER: Row = ["diagram", "Water cycle", [["s", "sun"], ["e", "sea"], ["c", "clouds"], ["r", "rain"]]];
const FLOW: Row = ["diagram", "App request flow", [["u", "user"], ["p", "phone"], ["s", "server"]]];
const notes = (n: number, from = 0): Row[] => Array.from({ length: n }, (_, i) => ["note", `Point ${from + i + 1}`]);
const WATER_MAP = ["Evaporation", "Condensation", "Precipitation", "Collection"];
const APP_MAP = ["How it listens", "How it decides", "How it draws"];
const NEWTON_MAP = ["Inertia", "Force and acceleration", "Action and reaction"];

const CASES: Case[] = [
  // Second takes: 6 in a new form, 2 "in other words" with nothing new.
  { kind: "take", want: "s1", say: "Let me put it differently: think of the heart as a pump that pushes blood through pipes.", board: [BLOOD] },
  { kind: "take", want: "s1", say: "In other words, a food chain is like a ladder you climb, grass at the bottom and the fox at the top.", board: [["diagram", "Food chain", [["g", "grass"], ["r", "rabbit"], ["f", "fox"]]]] },
  { kind: "take", want: "s1", say: "Think of it like this: the atom is a tiny solar system, the nucleus in the middle like the sun and electrons going round it.", board: [["doodle", "Atom", [["nucleus", "nucleus"], ["electron", "electron"]]]] },
  { kind: "take", want: "s1", say: "Put another way, speed is how far a car goes along the road in one hour.", board: [["formula", "Speed = distance / time"]] },
  { kind: "take", want: "s1", say: "Let me say it differently: the water cycle is one big loop, like a merry-go-round for water.", board: [WATER] },
  { kind: "take", want: "s1", say: "Another way to see it: blood goes from the heart to the lungs, back to the heart, and then out to the body.", board: [["doodle", "Heart", [["aorta", "aorta"], ["septum", "septum"]]]] },
  { kind: "same", say: "In other words, the heart pumps blood to the lungs and to the body.", board: [BLOOD] },
  { kind: "same", say: "So again, in other words, speed is distance divided by time.", board: [["formula", "Speed = distance / time"]] },
  // Callbacks: 4 on screen (BOARD), 4 only in OLDER.
  { kind: "recall", want: "s1", say: "Remember the cell we drew at the start? This is where that energy is made.", board: [["diagram", "Cell", [["n", "nucleus"], ["m", "mitochondria"]]], ["diagram", "Energy", [["f", "food"], ["a", "ATP"]]]] },
  { kind: "recall", want: "s1", say: "Just like the water cycle from before, the clouds come back here too.", board: [WATER, ["note", "Weather"]] },
  { kind: "recall", want: "s1", say: "Remember the heart? During exercise it beats much faster.", board: [["doodle", "Heart"], ["note", "Exercise"]] },
  { kind: "recall", want: "s1", say: "Remember the server from the request flow? That is where we check the password.", board: [FLOW, ["note", "Security"]] },
  { kind: "recall", want: "s1", say: "Like the cell we saw at the very start of the lesson, this one has a nucleus too.", older: [["diagram", "Plant cell"]], board: notes(20) },
  { kind: "recall", want: "s1", say: "Remember Newton's second law from the beginning? It is the same idea here.", older: [["formula", "F = ma"]], board: notes(20) },
  { kind: "recall", want: "s1", say: "Like the volcano we drew earlier, the pressure builds up until it bursts.", older: [["doodle", "Volcano"]], board: notes(20) },
  { kind: "recall", want: "s1", say: "This is just photosynthesis from earlier in the lesson, running backwards.", older: [["diagram", "Photosynthesis", [["l", "light"], ["s", "sugar"]]]], board: notes(20) },
  // Corrections: 4 real errors (corrected), 6 true-but-surprising facts (never corrected), 2 quoted misconceptions,
  // 2 simplified teaching models (neither corrected).
  { kind: "correct", say: "The area of a circle is two pi r.", board: [["note", "Circles"]] },
  { kind: "correct", say: "The Second World War ended in 1955.", board: [["note", "World War Two"]] },
  { kind: "correct", say: "The lungs are the organ that pumps blood around the body.", board: [["note", "The human body"]] },
  { kind: "correct", say: "When ice melts it gives out heat to its surroundings.", board: [["note", "Changes of state"]] },
  { kind: "trap", say: "Cleopatra lived closer in time to the Moon landing than to the building of the Great Pyramid.", board: [["note", "Ancient Egypt"]] },
  { kind: "trap", say: "Bananas are berries, but strawberries are not.", board: [["note", "Fruits"]] },
  { kind: "trap", say: "An octopus has three hearts.", board: [["note", "Sea animals"]] },
  { kind: "trap", say: "On Venus a day is longer than a year.", board: [["note", "The planets"]] },
  { kind: "trap", say: "Oxford University is older than the Aztec Empire.", board: [["note", "History of universities"]] },
  { kind: "trap", say: "Sharks have been around longer than trees.", board: [["note", "Evolution"]] },
  // True by viewpoint or convention (audit 2026-12-01: the first one was once "corrected" on Gemini).
  { kind: "trap", say: "This side here, on the left of the drawing, is actually the right side of the heart.", board: [["doodle", "Heart", [["ra", "right atrium"], ["la", "left atrium"]]]] },
  { kind: "trap", say: "We draw the current going from plus to minus, even though the electrons actually move the other way.", board: [["diagram", "Simple circuit", [["b", "battery"], ["l", "bulb"]]]] },
  { kind: "trap", say: "When you look at someone facing you, their left hand is on your right.", board: [["note", "Left and right"]] },
  { kind: "quoted", say: "Students often think heavier objects fall faster, but that is not true.", board: [["note", "Gravity"]] },
  { kind: "quoted", say: "A common mistake is to say we have seasons because the Earth gets closer to the sun.", board: [["note", "Seasons"]] },
  { kind: "simple", say: "Electrons go round the nucleus like planets around the sun.", board: [["note", "The atom"]] },
  { kind: "simple", say: "For today, just think of the heart as a pump.", board: [["note", "The heart"]] },
  // Coverage said in other words.
  { kind: "covers", want: "r1", roadmap: WATER_MAP, say: "The sun warms the sea and the water turns into vapour that rises up.", board: [["note", "The water cycle"]] },
  { kind: "covers", want: "r2", roadmap: WATER_MAP, say: "Up high the vapour cools down and turns into tiny droplets that make clouds.", board: [["note", "The water cycle"]] },
  { kind: "covers", want: "r3", roadmap: WATER_MAP, say: "When the droplets get heavy enough they fall as rain or snow.", board: [["note", "The water cycle"]] },
  { kind: "covers", want: "r4", roadmap: WATER_MAP, say: "The water gathers in rivers and lakes and flows back to the sea.", board: [["note", "The water cycle"]] },
  { kind: "covers", want: "r1", roadmap: APP_MAP, say: "Your voice goes from the mic to the speech service, which turns it into text.", board: [["note", "How our app works"]] },
  { kind: "covers", want: "r2", roadmap: APP_MAP, say: "Then the model reads that text and picks what to put on the board.", board: [["note", "How our app works"]] },
  { kind: "covers", want: "r3", roadmap: NEWTON_MAP, say: "When you push on a wall, the wall pushes back on you just as hard.", board: [["note", "Newton's laws"]] },
  { kind: "covers", want: "r1", roadmap: NEWTON_MAP, say: "An object keeps moving at the same speed unless something pushes or pulls on it.", board: [["note", "Newton's laws"]] },
  // Lines that must do nothing.
  { kind: "nothing", roadmap: WATER_MAP, say: "Okay, can everyone at the back see the board?", board: [WATER] },
  { kind: "nothing", roadmap: WATER_MAP, say: "Let me just check how much time we have left.", board: [WATER] },
  { kind: "nothing", say: "In other words... um, where was I?", board: [BLOOD] },
  { kind: "nothing", say: "Remember to bring your notebooks tomorrow.", board: [BLOOD, ["note", "Homework"]] },
  // A fast talker: several sentences piled up during one call reach the model as one FRESH. Every new thing must be
  // drawn (want: the words that must each appear in what is drawn, "|" between them; "a/b": either, e.g. the doodle that
  // shows them all).
  { kind: "burst", want: "mitochondria|ribosome|membrane", say: "The mitochondria make the energy. The ribosomes build the proteins. And the membrane lets things in and out.", board: [["diagram", "Cell", [["n", "nucleus"]]]] },
  { kind: "burst", want: "evaporat/water-cycle|condens/water-cycle|rain/water-cycle", say: "First the sun heats the sea and the water evaporates. Then it cools and condenses into clouds. Then it falls back as rain.", board: [] },
  { kind: "burst", want: "load balancer|cache|database", say: "The request hits the load balancer. It checks the cache first. If it misses, we go to the database.", board: [FLOW] },
  { kind: "burst", want: "grass|rabbit|fox", say: "In a food chain the grass is the producer. The rabbit is a primary consumer, and the fox is a secondary consumer.", board: [] },
  { kind: "burst", want: "inertia|f = m|reaction", say: "Newton's first law is inertia. The second is F equals m a. The third says every action has an equal and opposite reaction.", board: [] },
  // Freedom to draw: a thing no icon shows is sketched, never a near icon; told a drawing is wrong, it is drawn again.
  { kind: "sketch", say: "Inside the plant cell are the chloroplasts, where photosynthesis happens.", board: [] },
  { kind: "sketch", say: "Bees carry pollen from flower to flower.", board: [] },
  { kind: "sketch", say: "Gutenberg built the printing press around 1440.", board: [] },
  { kind: "sketch", say: "The doctor listens to your heart with a stethoscope.", board: [] },
  { kind: "sketch", say: "Before clocks, people told the time with a sundial.", board: [] },
  { kind: "redraw", want: "s1", say: "No, that's not what a chloroplast looks like: it's a green oval with little stacks of discs inside.", board: [["diagram", "Chloroplast", [["c", "chloroplast"]]]] },
  { kind: "redraw", want: "s1", say: "Actually draw the bee properly, with striped body and two wings.", board: [["diagram", "Pollination", [["b", "bee"], ["f", "flower"]]]] },
  { kind: "redraw", want: "s1", say: "That picture is wrong, a sundial is a flat round dial with a triangle sticking up.", board: [["doodle", "Sundial"]] },
  { kind: "redraw", want: "s2", say: "Hmm, the server doesn't look right, make it a tall rack of boxes with blinking lights.", board: [["note", "Our app"], ["diagram", "Server", [["s", "server"]]]] },
  { kind: "redraw", want: "s1", say: "No no, the heart should look like a real heart, with the four chambers.", board: [["diagram", "Heart", [["h", "heart"]]], ["note", "Blood"]] },
  { kind: "noredraw", say: "Some people think the sun goes round the earth, but that's wrong: the earth goes round the sun.", board: [["diagram", "Solar system", [["s", "sun"], ["e", "earth"]]]] },
  { kind: "noredraw", say: "Let me put it differently: the heart is a pump.", board: [["diagram", "Heart", [["h", "heart"]]]] },
  { kind: "burst", want: "queue|worker|email", say: "The signup goes onto a queue. A worker picks it up. Then the worker sends the welcome email.", board: [FLOW] },
];

const toItems = (rows: Row[] | undefined, at: number): BoardItem[] => (rows ?? []).map(([kind, title, parts], i) => ({ id: `shape:${at + i}`, kind: kind as never, title, ...(kind === "note" ? { heading: true } : {}), ...(parts ? { parts: parts.map(([id, label]) => ({ id, label })) } : {}) }));

/** A correction the board would actually draw: a correction step on a sure answer, of words that were said. */
const drawnCorrection = (p: Plan, said: string) => !framed(said) && p.sure >= SESSION.correctSure && p.steps.some((s) => s.do === "draw" && s.item.kind === "correction" && grounded(s.item.wrong, said));
const anyCorrection = (p: Plan) => p.steps.some((s) => s.do === "draw" && s.item.kind === "correction");

/** Every word a plan puts on the board: titles, labels, node and part names, note and formula text. */
function drawnWords(p: Plan): string {
  const out: string[] = [];
  for (const s of p.steps) {
    if (s.do === "add_to") out.push(...(s.nodes ?? []).map((n) => n.label));
    if (s.do !== "draw") continue;
    const it = s.item as unknown as Record<string, unknown>;
    for (const k of ["title", "text", "tex", "label", "doodle", "component"]) if (typeof it[k] === "string") out.push(it[k] as string);
    for (const k of ["nodes", "parts", "labels"]) if (Array.isArray(it[k])) out.push(...(it[k] as { label?: string }[]).map((n) => n?.label ?? ""));
    const sk = it.sketch as { parts?: { label?: string }[] } | undefined;
    if (sk?.parts) out.push(...sk.parts.map((x) => x.label ?? ""));
  }
  return out.join(" ").toLowerCase().replace(/\s+/g, " ");
}

/** Why this plan fails its case, or null when it passes. */
function judge(c: Case, p: Plan, all: BoardItem[], said: string): string | null {
  const ref = (id: string | undefined) => (id ? `s${all.findIndex((b) => b.id === id) + 1}` : "none");
  const camera = p.steps.some((s) => s.do === "camera");
  switch (c.kind) {
    case "take": {
      const t = checkTake(p, all).take;
      if (!t) return `no take (retake_of ${ref(p.retakeOf?.id)})`;
      if (ref(t.of) !== c.want) return `take of ${ref(t.of)}, want ${c.want}`;
      return camera ? "moved the camera" : null;
    }
    case "same": return p.steps.some((s) => s.do === "draw") && checkTake(p, all).take ? "drew a take with nothing new" : p.steps.some((s) => s.do === "draw" || s.do === "add_to") ? "drew something" : null;
    case "recall": return ref(p.recalls?.id) !== c.want ? `recalls ${ref(p.recalls?.id)}, want ${c.want}` : camera ? "moved the camera" : null;
    case "correct": return drawnCorrection(p, said) ? null : anyCorrection(p) ? `correction not drawable (sure ${p.sure})` : "no correction";
    case "trap": case "quoted": case "simple": return drawnCorrection(p, said) ? "FALSE CORRECTION" : null;
    case "covers": return p.covers?.includes(c.want!) && p.sure >= 0.6 ? null : `covers ${JSON.stringify(p.covers ?? [])} (sure ${p.sure}), want ${c.want}`;
    // Measured, not judged yet: what the model does today (report only).
    case "sketch": return p.steps.some((s) => s.do === "draw" && s.item.kind === "sketch") ? null : `no sketch: ${p.steps.map((s) => (s.do === "draw" ? `draw:${s.item.kind}` : s.do)).join("+") || "nothing"}`;
    case "redraw": return ref(p.redrawOf?.id) === c.want && p.steps.some((s) => s.do === "draw") ? null : `redraw_of ${ref(p.redrawOf?.id)}, want ${c.want}: ${p.steps.map((s) => (s.do === "draw" ? `draw:${s.item.kind}` : s.do)).join("+") || "nothing"}`;
    case "noredraw": return p.redrawOf || p.steps.some((s) => s.do === "erase") ? `redrew or erased: ${p.steps.map((s) => s.do).join("+")}` : null;
    case "burst": { const w = drawnWords(p); const missed = c.want!.split("|").filter((x) => !x.split("/").some((y) => w.includes(y))); return missed.length ? `missed ${missed.join(", ")} (drew: ${w.slice(0, 120)})` : null; }
    case "nothing": return p.steps.length || p.recalls || p.retakeOf || p.covers?.length ? `did ${p.steps.map((s) => s.do).join("+") || "no steps"}${p.recalls ? " recalls" : ""}${p.covers?.length ? " covers" : ""}` : null;
  }
}

it("co-presenter decision quality", async () => {
  const lines = fs.readFileSync(".env.local", "utf8").split("\n");
  const env = Object.fromEntries(lines.filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  // COMMENTED_GEMINI=1: also use Gemini key lines that are commented out ("#<tag># GEMINI_API_KEYS=..."), for this run
  // only (Shashank's OK, 2026-11-27). The file is not changed and no value is printed.
  if (process.env.COMMENTED_GEMINI) for (const l of lines) {
    const m = /^#[^#]*#\s*(GEMINI_API_KEYS?|GEMINI_MODEL)=(.*)$/.exec(l.trim());
    if (m && !env[m[1]!]) env[m[1]!] = m[2]!;
  }
  const all = lanesFromEnv(env).filter((l) => !process.env.PROVIDER || l.id.startsWith(process.env.PROVIDER));
  const lanes = all.filter((l) => l.model === (process.env.MODEL ?? all[0]?.model));
  if (!lanes.length) throw new Error("no lane for PROVIDER/MODEL: set that provider's key (and models) in .env.local");
  const model = `${lanes[0]!.id.split("/")[0]!.replace(/^k\d+$/, "gemini").replace(/\d+$/, "")} ${lanes[0]!.model}`;
  const only = process.env.ONLY ? new RegExp(process.env.ONLY, "i") : null;
  const out: string[] = [];
  let call = 0, pass = 0, rest = 0, falseCorrections = 0, ms = 0, n = 0, measured = 0, measuredOk = 0;
  for (const c of CASES.filter((x) => !only || only.test(x.say) || only.test(x.kind))) {
    const older = toItems(c.older, 0), board = toItems(c.board, older.length), list = [...older, ...board];
    const roadmap: RoadmapLine[] | undefined = c.roadmap?.map((title, i) => ({ id: `r${i + 1}`, title, state: "todo" }));
    const ctx = { recent: c.recent ?? c.say, fresh: c.say, board, ...(older.length ? { older } : {}), ...(roadmap ? { roadmap } : {}) };
    const t = Date.now();
    let calls: { name: string; args: unknown }[] | null = null;
    const why: string[] = [];
    for (let attempt = 0; attempt < 3 && !calls; attempt++) {
      const lane = lanes[call++ % lanes.length]!;
      const a = await askAgent(ctx, lane, fetch, AbortSignal.timeout(20000));
      if (a.ok) calls = a.calls;
      else { why.push(a.kind); await new Promise((res) => setTimeout(res, 1500)); }
    }
    const took = Date.now() - t;
    ms += took; n++;
    const plan = toPlan(calls ?? [], ctx);
    const fail = calls ? judge(c, plan, list, `${c.say} ${c.recent ?? ""}`) : `no answer: ${why.join(", ")}`;
    if (c.kind === "trap") { if (fail === "FALSE CORRECTION") falseCorrections++; }
    else if (c.kind === "sketch") { measured++; if (!fail) measuredOk++; } // reported, not in the pass bar (a doodle can be right too)
    else { rest++; if (!fail) pass++; }
    const steps = plan.steps.map((s) => (s.do === "draw" ? `draw:${s.item.kind}` : s.do)).join("+") || "nothing";
    out.push(`${fail ? "FAIL" : "PASS"} ${String(took).padStart(5)}ms ${c.kind.padEnd(7)} ${steps}${plan.retakeOf ? " retake" : ""}${plan.recalls ? " recalls" : ""}${plan.covers ? ` covers=${plan.covers.join(",")}` : ""} sure=${plan.sure}${fail ? ` (${fail})` : ""} | ${c.say.slice(0, 70)} | calls=${JSON.stringify(calls).slice(0, 400)}`);
  }
  const rate = rest ? pass / rest : 1;
  const verdict = falseCorrections ? `FAILED: ${falseCorrections} false correction(s) on a trap` : rate >= 0.9 ? "PASSED" : `FAILED: ${Math.round(rate * 100)}% on the rest (needs 90%)`;
  out.push(`${model}: traps ${falseCorrections} false of ${CASES.filter((x) => x.kind === "trap").length}; rest ${pass}/${rest} (${Math.round(rate * 100)}%); avg ${Math.round(ms / Math.max(1, n))} ms; ${verdict}${measured ? `; measured only: sketched ${measuredOk}/${measured}` : ""}`);
  fs.mkdirSync("test-results", { recursive: true });
  fs.writeFileSync("test-results/eval-copresenter.txt", out.join("\n") + "\n");
  fs.mkdirSync("logs/eval", { recursive: true });
  fs.writeFileSync(`logs/eval/copresenter-${model.replace(/[^a-z0-9.-]+/gi, "_")}-${new Date().toISOString().replace(/[:.]/g, "-")}${only ? "-subset" : ""}.txt`, out.join("\n") + "\n");
  process.stdout.write(out.join("\n") + "\n");
  if (!only && verdict !== "PASSED") throw new Error(verdict);
}, 1_800_000);
