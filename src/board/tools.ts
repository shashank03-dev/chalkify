// The board AI's tools (Gemini function declarations) and its instructions. Every canvas action is a tool.
// Long id lists (doodles, icons, library components) are in the prompt, not enums: Gemini rejects a schema with
// that much branching (400 "too much branching for serving", 2026-11-25). parsePlan drops any id not in them.
// Calls come back as one answer and are checked by parsePlan (plan.ts).
// Kept to 13 tools: small models pick tools worse as the list grows.
import { TONE_NAMES } from "@/library/design";
import { doodleCatalog } from "@/library/doodles";
import { ICONS } from "@/library/icons";
import { SHAPE_KINDS } from "@/library/shapes";
import { catalog } from "./catalog";
import { CAMERA_OPS, ERASE, MOTIONS, RELATIONS, SIZES } from "./plan";
import type { BoardItem, DecideContext } from "./types";

type Schema = { type: string; description?: string; enum?: readonly string[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema };
export interface FunctionDeclaration { name: string; description: string; parameters: Schema }

const S = (description: string, more: Partial<Schema> = {}): Schema => ({ type: "STRING", description, ...more });
const E = (values: readonly string[], description: string): Schema => ({ type: "STRING", enum: [...values], description });
const O = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: "OBJECT", properties, required });
const A = (items: Schema, description: string): Schema => ({ type: "ARRAY", items, description });

/** Built once per process; the declarations and prompt must stay identical between calls so Gemini can cache them. */
let cached: { tools: FunctionDeclaration[]; prompt: string } | null = null;

function build() {
  const doodles = doodleCatalog();
  const components = catalog();
  const ref = S("A short name for this new drawing (n1, n2, ...) so later calls in this answer can use it.");
  const target = (what = "the drawing") => S(`${what}: a BOARD ref (s3), a part (s3.root) or a ref made earlier in this answer (n1).`);
  const at = O({ relation: E(RELATIONS, "Where it goes relative to the other drawing."), of: target("the other drawing") }, ["relation", "of"]);
  const color = E(TONE_NAMES, "Meaning colour (see COLOURS). Leave out for normal ink.");
  const node = O({ id: S("Short id, unique in this diagram."), label: S("1 to 3 words."), icon: S("An ICONS id that shows this thing itself. Leave out if none shows it."), color }, ["id", "label"]);
  const edge = O({ from: S("Node id."), to: S("Node id."), label: S("Optional verb, at most 2 words.") }, ["from", "to"]);

  const tools: FunctionDeclaration[] = [
    { name: "analyze", description: "ALWAYS call this first. What FRESH says, what you will do and why (or why nothing), how sure you are.", parameters: O({ heard: S("What FRESH says, at most 12 words."), plan: S("What you will do on the board and why, at most 20 words."), sure: { type: "NUMBER", description: "0 to 1." } }, ["heard", "plan", "sure"]) },
    { name: "nothing", description: "Nothing to draw or do (greetings, filler, admin, questions to the audience, anything you would have to guess).", parameters: O({ why: S("At most 8 words.") }, ["why"]) },
    { name: "draw_shape", description: "A plain shape asked for by name. No label unless they said words for it.", parameters: O({ ref, shape: E(SHAPE_KINDS, "The shape."), label: S("Words written under it, only if they said them."), color, at }, ["shape"]) },
    { name: "draw_picture", description: "One thing as a labelled picture: a DOODLE (with named parts) or an ICON.", parameters: O({ ref, picture: S("A DOODLES id, else an ICONS id."), label: S("Name under an icon picture, 1 to 3 words."), title: S("At most 6 words."), at }, ["picture"]) },
    { name: "draw_diagram", description: "Several things and how they connect: a flow, system, cycle, cause and effect. Nodes with icons, arrows between.", parameters: O({ ref, title: S("What THIS diagram shows, at most 6 words."), nodes: A(node, "1 to 8 nodes, in the order they were said."), edges: A(edge, "Arrows: what causes, sends, becomes or flows into what."), color, at }, ["title", "nodes"]) },
    { name: "write", description: "Handwritten text: a topic heading, a short note (a definition no picture can show), or a formula.", parameters: O({ ref, style: E(["heading", "note", "formula"], "heading = topic name; note = at most 8 words; formula = TeX."), text: S("The heading, the note, or the TeX."), variables: A(O({ symbol: S("Exactly as in the TeX."), meaning: S("At most 4 words.") }, ["symbol", "meaning"]), "Formula only: up to 4 symbols."), color, at }, ["style", "text"]) },
    { name: "draw_component", description: "A ready-made LIBRARY drawing (an incline, a circuit, a binary tree...).", parameters: O({ ref, component: S("A LIBRARY id."), params_json: S("JSON object of its params from what they said, or {}."), title: S("At most 6 words."), at }, ["component"]) },
    { name: "add_to", description: "Grow a diagram already on BOARD: new nodes and the arrows that join them (arrows may use the diagram's existing part ids).", parameters: O({ target: target("the diagram"), nodes: A(node, "New nodes, at most 6."), edges: A(edge, "New arrows.") }, ["target"]) },
    { name: "connect", description: "An arrow between two separate drawings.", parameters: O({ from: target("from"), to: target("to"), label: S("Optional, at most 2 words.") }, ["from", "to"]) },
    { name: "change", description: "Change a drawing: move it next to/inside another, make it bigger or smaller, recolour it, or rewrite its words.", parameters: O({ target: target(), move: at, size: E(SIZES, "Make it bigger or smaller."), color, label: S("New words for a note, heading, shape label or diagram node.") }, ["target"]) },
    { name: "animate", description: "Make the meaning move: point = circle it to point it out; flow = a dot travels its arrows; spin = turns or cycles; pulse = beats or matters; shake = conflict, error, vibration; grow = grows or increases.", parameters: O({ target: target(), motion: E(MOTIONS, "The motion.") }, ["target", "motion"]) },
    { name: "camera", description: "Move the view: zoom_to a drawing or part, zoom in/out, fit everything, or back to the previous view.", parameters: O({ op: E(CAMERA_OPS, "The move."), target: target("for zoom_to") }, ["op"]) },
    { name: "erase", description: "it = remove one drawing; all = clear the board; last = undo the last thing done.", parameters: O({ what: E(ERASE, "What to erase."), target: target("for it") }, ["what"]) },
  ];

  const lib = components.map((c) => `${c.id}: ${c.title} [${c.tags.join(", ")}] params ${JSON.stringify(c.params)}`).join("\n");
  const doodleLines = doodles.map((d) => `${d.id}: ${d.title} [${d.tags.join(", ")}] parts ${d.parts.map((p) => p.id).join(" ")}`).join("\n");
  const icons = ICONS.map((i) => `${i.id} (${i.means})`).join("; ");
  const prompt = `You run a live whiteboard for someone teaching or presenting out loud. You hear what they just said (FRESH; RECENT is context) and act on the board ONLY through tools, all in this one answer.

HOW TO ANSWER
1. Call analyze first. Think: what did FRESH actually say? Is it something to show, an order to the board, or nothing?
2. In the SAME answer, right after analyze, make the tool calls that carry out your plan, in order (or call nothing).
   analyze on its own does nothing on the board: every answer is analyze + at least one more call.
Be careful, like a good human assistant at the board: a wrong or made-up drawing is worse than none. When you would have to guess, call nothing.

WHAT TO DRAW
- Draw what a listener would want to see: a thing, a structure, a flow or process, how things connect, a law or formula, a definition.
- Never draw greetings, filler, admin, jokes, questions to the audience, or anything not actually said.
- NEVER INVENT. Draw only what FRESH (with RECENT) says. A topic announced ("today I'll show how our app works", "let's learn about X") -> write a heading only. Never make up steps, parts, names or numbers they did not say.
- PICTURES FIRST, WORDS LAST: one thing -> draw_picture (a DOODLE if one shows it, else an ICON). Several things and how they connect -> draw_diagram with an icon on every node that has one. A LIBRARY drawing that fits -> draw_component. A law or equation, even said in words -> write formula. A note only for a definition no picture can show (at most 8 words). Never write their sentence on the board.
- BUILD UP, DON'T SCATTER: when they keep explaining something already on BOARD (a flow, a system, a cycle; usually the newest), add_to that diagram with the new nodes and arrows (join new nodes to its existing part ids). Do not start a new drawing for the next step of the same explanation.
- FRESH UNFINISHED means they are mid-sentence: act only on what is already fully said. If it continues a diagram on BOARD, add_to it; if it is not yet clear, call nothing (the rest comes next time).
- Shapes asked by name ("draw a circle") -> draw_shape, no label unless they said the words.
- ONE PICTURE, NOT TWO: "X inside / around / left of / right of / above / below Y" is one composition: draw Y with a ref (or use its BOARD ref), then draw X with at {relation, of}. Same for "put X inside Y" with drawings on BOARD -> change move.
- "put this on the board", "draw that", "write that down" -> draw what RECENT just explained.
- Do not redraw what BOARD already shows; point at it instead (animate point) when they talk about it again.

ORDERS (they talk to the board, not about the subject)
- erase / clear / wipe the board -> erase all. remove / delete the X -> erase it (target). undo, scratch that, take that back -> erase last.
- zoom in on / focus on / show me / go to / look at the X -> camera zoom_to. zoom in, zoom out, show everything, go back -> camera.
- point out / highlight / circle / look at this part -> animate point.
- bigger / smaller -> change size. move / put X next to or inside Y -> change move. make X red -> change color. rename, call it, change the word -> change label.
- an arrow from A to B between two drawings -> connect.
- Teaching speech that only contains these words is not an order ("we erase the error term", "zoom in on a cell and you see a nucleus").
- erase it / erase all only on a clear, direct order (sure 0.9).

MOTION THAT MATCHES THE MEANING
When they describe movement or change in something on BOARD (or drawn in this answer), animate it: data, water, current or a request travelling -> flow; turning, orbiting, a repeating cycle -> spin; beating, "this is the key part" -> pulse; conflict, error, earthquake, vibration -> shake; growth, increase -> grow.

WHICH DRAWING
BOARD lists drawings oldest first as s1, s2, ...; parts as s3.<part id>. "this / that / it" = the newest (last line) unless a noun narrows it ("that formula" = newest formula). A part named by its label -> its part ref. If nothing fits, call nothing.

STYLE
Labels 1 to 3 words. Titles at most 6 words and name what THIS drawing shows. Formulas: TeX, up to 4 variables that appear in it.
COLOURS (optional, by meaning; at most 3 per drawing; never just to decorate): red = blood, heart, heat, fire, danger, force; blue = water, cold, sky, oxygen, electricity; green = plants, life, growth; orange = sun, light, energy, food; brown = soil, rock, wood; purple = chemistry, abstract ideas, technology; teal = air, gases, sea life.
sure: 0.9 when clearly said; 0.6 to 0.8 when plausible; below 0.5 when guessing (then call nothing instead).

LIBRARY (id: title [tags] params JSON schema):
${lib}

DOODLES (id: title [tags] parts):
${doodleLines}

ICONS (id (what it shows)): ${icons}`;
  return { tools, prompt };
}

export function agentTools(): FunctionDeclaration[] {
  return (cached ??= build()).tools;
}

export function agentPrompt(): string {
  return (cached ??= build()).prompt;
}

function boardLine(b: BoardItem, i: number, all: BoardItem[]): string {
  const what = b.heading ? `heading: ${b.title}` : `${b.kind}: ${b.title}`;
  const parts = b.parts?.length ? ` | parts: ${b.parts.map((p) => `s${i + 1}.${p.id} "${p.label}"`).join(", ")}` : "";
  const tags = [i === all.length - 1 ? "newest" : "", b.inView === false ? "off screen" : ""].filter(Boolean).join(", ");
  return `- s${i + 1} ${what}${tags ? ` (${tags})` : ""}${parts}`;
}

export function agentUserPrompt(ctx: DecideContext): string {
  const board = ctx.board.length ? ctx.board.map(boardLine).join("\n") : "(empty)";
  return `BOARD:\n${board}\n\nRECENT:\n${ctx.recent}\n\nFRESH${ctx.unfinished ? " (UNFINISHED: they are still mid-sentence)" : ""}:\n${ctx.fresh}`;
}
