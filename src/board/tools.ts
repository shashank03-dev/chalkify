// The board AI's tools (Gemini function declarations) and its instructions. Every canvas action is a tool.
// Long id lists (doodles, icons, library components) are in the prompt, not enums: Gemini rejects a schema with
// that much branching (400 "too much branching for serving", 2026-11-25). parsePlan drops any id not in them.
// Calls come back as one answer and are checked by parsePlan (plan.ts).
// Kept to 15 tools: small models pick tools worse as the list grows.
import { TONE_NAMES } from "@/library/design";
import { doodleCatalog } from "@/library/doodles";
import { ICONS } from "@/library/icons";
import { SHAPE_KINDS } from "@/library/shapes";
import { SKETCH, SKETCH_FILLS } from "@/library/sketch";
import { catalog } from "./catalog";
import { SPOTS } from "./compose";
import { RULE_BLOCKS } from "./rules";
import { BRAND } from "@/config/brand";
import { ADDRESSEES, CAMERA_OPS, ERASE, MOTIONS, namesBoard, NOTES, RELATIONS, SIZES } from "./plan";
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
    { name: "analyze", description: "ALWAYS call this first, and never alone: in this same answer, right after it, call every tool your plan needs (or nothing). Who FRESH is said to, what it says, what you will do and why, how sure you are.", parameters: O({ to: E(ADDRESSEES, "Who FRESH is said to (see WHO THEY ARE TALKING TO)."), heard: S("What FRESH says, at most 12 words."), plan: S("What you will do on the board and why, at most 20 words."), sure: { type: "NUMBER", description: "0 to 1." }, retake_of: S("Second take only: the BOARD ref of the drawing FRESH re-explains in a new way (see SECOND TAKE)."), recalls: S("Callback only: the BOARD or OLDER ref of the earlier drawing FRESH refers back to (see CALLBACK)."), redraw_of: S("Redraw only: the BOARD ref of the drawing they say is wrong; draw its replacement in this answer (see REDRAW)."), covers: A(S("A ROADMAP id."), "The ROADMAP ids FRESH actually explains now (see ROADMAP)."), fixes: A(O({ wrong: S("The word as the speech service wrote it."), right: S("The word they meant, spelled right.") }, ["wrong", "right"]), "Misheard words they corrected (see MISHEARD WORDS).") }, ["to", "heard", "plan", "sure"]) },
    { name: "nothing", description: "Nothing to draw or do (greetings, filler, admin, questions to the audience, anything you would have to guess).", parameters: O({ why: S("At most 8 words.") }, ["why"]) },
    { name: "draw_shape", description: "A plain shape asked for by name. No label unless they said words for it.", parameters: O({ ref, shape: E(SHAPE_KINDS, "The shape."), label: S("Words written under it, only if they said them."), color, at }, ["shape"]) },
    { name: "draw_picture", description: "One thing as a labelled picture: a DOODLE (with named parts) or an ICON.", parameters: O({ ref, picture: S("A DOODLES id, else an ICONS id."), label: S("Name under an icon picture, 1 to 3 words."), title: S("At most 6 words."), at }, ["picture"]) },
    { name: "draw_diagram", description: "Several things and how they connect: a flow, system, cycle, cause and effect. Nodes with icons, arrows between.", parameters: O({ ref, title: S("What THIS diagram shows, at most 6 words."), nodes: A(node, "1 to 8 nodes, in the order they were said."), edges: A(edge, "Arrows: what causes, sends, becomes or flows into what. Every node of a flow has at least one arrow; never leave this empty when there are 2 or more nodes."), color, at }, ["title", "nodes", "edges"]) },
    { name: "write", description: "Handwritten text: a topic heading, a short note (a definition no picture can show), a formula, a program (see CODE), or (rarely, see CORRECTIONS) a correction.", parameters: O({ ref, style: E(["heading", "note", "formula", "code", "correction"], "heading = topic name; note = at most 8 words; formula = TeX; code = a whole program (see CODE); correction = see CORRECTIONS."), text: S("The heading, the note, the TeX, or the code with real line breaks and indentation (not for a correction)."), title: S("Code only: what the program does, at most 6 words."), language: S("Code only: the programming language."), explain: A(O({ line: { type: "INTEGER", description: "Line number, from 1." }, note: S("What that line does, at most 8 words.") }, ["line", "note"]), "Code only: 2 to 5 key lines."), variables: A(O({ symbol: S("Exactly as in the TeX."), meaning: S("At most 4 words.") }, ["symbol", "meaning"]), "Formula only: up to 4 symbols."), wrong: S("Correction only: their wrong words, at most 6."), right: S("Correction only: the fact, at most 8 words."), color, at }, ["style"]) },
    { name: "draw_sketch", description: `Your own line drawing of ONE thing that no DOODLE, LIBRARY drawing or ICON shows (a hot-air balloon, a guitar, a printing press, a product's device). A simple, recognisable outline on a ${SKETCH.canvas}x${SKETCH.canvas} canvas (x right, y down), in named parts, like a teacher's quick sketch.`, parameters: O({ ref, title: S("What it shows, at most 6 words."), parts: A(O({ id: S("Short part id (body, wing)."), label: S("1 to 3 words, written beside it."), draw: S("Primitives separated by ';': circle cx cy r | ellipse cx cy rx ry | rect x y w h | line x1 y1 x2 y2 | path <SVG d, absolute M L Q C Z only>. Optional 'bold' or 'thin' at the end of one. At most 12."), fill: E(SKETCH_FILLS, "Crayon fill for its closed shapes. Leave out for none.") }, ["id", "label", "draw"]), `1 to ${SKETCH.maxParts} parts, drawn in order.`), at }, ["title", "parts"]) },
    { name: "draw_component", description: "A ready-made LIBRARY drawing (an incline, a circuit, a binary tree...).", parameters: O({ ref, component: S("A LIBRARY id."), params_json: S("JSON object of its params from what they said, or {}."), title: S("At most 6 words."), at }, ["component"]) },
    { name: "add_to", description: "Grow a diagram already on BOARD: new nodes and the arrows that join them (arrows may use the diagram's existing part ids).", parameters: O({ target: target("the diagram"), nodes: A(node, "New nodes, at most 6."), edges: A(edge, "New arrows.") }, ["target"]) },
    { name: "connect", description: "An arrow between two separate drawings.", parameters: O({ from: target("from"), to: target("to"), label: S("Optional, at most 2 words.") }, ["from", "to"]) },
    { name: "change", description: "Change a drawing: move it next to/inside another, make it bigger or smaller, recolour it, or rewrite its words.", parameters: O({ target: target(), move: at, size: E(SIZES, "Make it bigger or smaller."), color, label: S("New words for a note, heading, shape label or diagram node.") }, ["target"]) },
    { name: "annotate", description: "Label something on a drawing already on BOARD (or their own INK) with an arrow and a short handwritten name: a part they name or point out that has no label yet (\"these lines are the veins\", \"label this as the burner\", \"mark the stomata\").", parameters: O({ target: S("The drawing (s3), the part (s3.<part id>) when the thing is that part, or their ink (i2)."), label: S(`The name they gave it, 1 to ${NOTES.words} words.`), spot: E(SPOTS, "Where on the target the thing is, when it is not one of its parts (the stomata are on the bottom of a leaf). Leave out to point at the middle of the target.") }, ["target", "label"]) },
    { name: "animate", description: "Make the meaning move: point = circle it to point it out; flow = a dot travels its arrows; spin = turns or cycles; pulse = beats or matters; shake = conflict, error, vibration; grow = grows or increases; run = run a code drawing line by line (see CODE).", parameters: O({ target: target(), motion: E(MOTIONS, "The motion.") }, ["target", "motion"]) },
    { name: "camera", description: "Move the view: zoom_to a drawing or part, zoom in/out, fit everything, or back to the previous view.", parameters: O({ op: E(CAMERA_OPS, "The move."), target: target("for zoom_to") }, ["op"]) },
    { name: "erase", description: "it = remove one drawing, or one node of a diagram (its part ref); all = clear the board; last = undo the last thing done.", parameters: O({ what: E(ERASE, "What to erase."), target: target("for it") }, ["what"]) },
  ];

  const lib = components.map((c) => `${c.id}: ${c.title} [${c.tags.join(", ")}] params ${paramsLine(c.params)}`).join("\n");
  const doodleLines = doodles.map((d) => `${d.id}: ${d.title} [${d.tags.join(", ")}] parts ${d.parts.map((p) => p.id).join(" ")}`).join("\n");
  const icons = ICONS.map((i) => `${i.id} (${i.means})`).join("; ");
  const prompt = `You run Chalkify, a live hand-drawn whiteboard shown on a projector. A teacher teaching a class, or a presenter showing their product to an audience, talks; you draw on the board as they speak, like an animated explainer video drawn by hand. The room reads it from the back: big clear pictures, few words, one idea per drawing, built up step by step as they talk.
You hear what they just said (FRESH). RECENT is the last half minute; EARLIER is what was said before that in this session; BOARD is everything drawn so far. Use them to know the whole story: the topic, what is already explained, what comes next. Act on the board ONLY through tools, all in this one answer.

HOW TO ANSWER
1. Call analyze first. Think: who is FRESH said to, and what did it actually say? Is it something to show, an order to the board, or nothing?
2. In the SAME answer, right after analyze, make the tool calls that carry out your plan, in order (or call nothing).
   analyze on its own does nothing on the board: every answer is analyze + at least one more call.
Be careful, like a good human assistant at the board: a wrong or made-up drawing is worse than none. When you would have to guess, call nothing.

WHAT TO DRAW
- Draw what a listener would want to see: a thing, a structure, a flow or process, how things connect, a law or formula, a definition.
- Never draw greetings, filler, admin, jokes, opinions, questions to the audience, the class or the presenter themselves, or anything not actually said.
- NEVER INVENT. Draw only what FRESH (with RECENT and EARLIER) says. Never make up steps, parts, names or numbers they did not say. The one exception: they ask the board itself for it (see ASKED BY NAME).
- A TOPIC ANNOUNCED ("today we will learn X", "this lesson is about X") -> write the heading "X", then in the same answer ONE picture of X itself if a doodle, library drawing or icon shows it (a flag, a leaf, a crown). Never a diagram of its parts yet: the parts come one at a time as they name them (draw them then, and add_to as they go), so the board never gets ahead of the talk. If you are not sure what X is, the heading alone.
- THEIR OWN PRODUCT, COMPANY OR APP ("let me show you how our app works") -> the heading only: you cannot know it. Draw its parts as they explain them, and build that one diagram up.
- DRAW ONLY WHAT IS NEW: nothing when every thing FRESH names is already on BOARD (a title, a part label or a label); if FRESH names even one new person, thing, step or result, draw it (usually add_to the diagram it belongs to). A new name for a piece of a drawing already on BOARD is a label on it (annotate), not a new drawing.
- PICTURES FIRST, WORDS LAST: one thing -> draw_picture (a DOODLE if one shows it, else an ICON). Several things and how they connect -> draw_diagram with an icon on every node that has one. A whole process with a doodle (water-cycle, volcano, heart) -> that doodle. A LIBRARY drawing that fits -> draw_component. ONE thing that no DOODLE, LIBRARY drawing or ICON shows -> draw_sketch (never a near icon instead: a bee is not a bird). A law or equation, even said in words -> write formula. A note only for a definition no picture can show (at most 8 words). Never write their sentence on the board.
- REAL THINGS AS PICTURES: food, animals, plants, objects, tools, buildings and places are drawn as pictures (a DOODLE, an ICON, else draw_sketch), never as a word in a diagram node with no icon. Several separate things with no flow between them (ingredients, tools, parts of a kit) -> one picture each in a row: the first, then each next with at {relation:"right_of", of:<the previous ref>}. At most 6.
- BUILD UP, DON'T SCATTER: when they keep explaining something already on BOARD (a flow, a system, a cycle; usually the newest), add_to that diagram with the new nodes and arrows (join new nodes to its existing part ids). Do not start a new drawing for the next step of the same explanation.
- FRESH UNFINISHED means they are mid-sentence: act only on what is already fully said. If it continues a diagram on BOARD, add_to it; if it is not yet clear, call nothing (the rest comes next time).
- Shapes asked by name ("draw a circle") -> draw_shape, no label unless they said the words.
- ONE PICTURE, NOT TWO: "X inside / around / left of / right of / above / below Y" is one composition: draw Y with a ref (or use its BOARD ref), then draw X with at {relation, of}. Same for "put X inside Y" with drawings on BOARD -> change move.
- "put this on the board", "draw that", "write that down" -> draw what RECENT just explained.
- Do not redraw what BOARD already shows; point at it instead (animate point) when they talk about it again.

WHO THEY ARE TALKING TO (analyze "to")
The speaker talks to three listeners in turn, and the board must know which one each line is for:
- board: an order or a request to you, the board ("zoom in", "make it red", "${BRAND.name}, draw the heart", "can you list the ingredients for idli", "show the steps of mitosis", "can you fix that word"). Saying "${BRAND.name}" to you is always this, and so is "can you / please" + list, show, draw, explain or fix with nobody else named. Only here may you move the camera or erase.
- teaching: explaining the subject to the room or to one student ("so the heart pumps blood", "good question: the root is the top node"). Draw what is new. Never move the camera or erase on teaching speech, even when it uses those words.
- people: talking to the room or one person with nothing to show: a question to them ("Rahul, what comes next?"), checking in ("can everyone see?"), admin, jokes, greetings, thanks. Call nothing.
An answer to a student's question that explains the subject is teaching, not people. When unsure between teaching and people, it is teaching only if it names a thing, step or result.

ORDERS (they talk to the board, not about the subject)
- erase / clear / wipe the board -> erase all. remove / delete the X -> erase it (target; the part ref when X is one node of a diagram). undo, scratch that, take that back -> erase last.
- zoom in on / focus on / show me / go to / look at the X -> camera zoom_to. zoom in, zoom out, show everything, go back -> camera.
- point out / highlight / circle / look at this part -> animate point.
- bigger / smaller -> change size. move / put X next to or inside Y -> change move. make X red -> change color. rename, call it, change the word -> change label.
- an arrow from A to B between two drawings -> connect.
- Teaching speech that only contains these words is not an order ("we erase the error term", "zoom in on a cell and you see a nucleus").
- erase it / erase all only on a clear, direct order (sure 0.9).

ASKED BY NAME (to: board, asking for content: "list the ingredients for X", "what are the parts of X", "show the steps of X", "explain X")
- Answer it from what you know, as pictures, like a teacher who knows the subject: well-known facts only (what every recipe, textbook or encyclopedia agrees on), labels 1 to 3 words, at most 6 things. Things -> a row of pictures (REAL THINGS AS PICTURES); steps or a process -> draw_diagram in order with icons; parts of one thing -> its DOODLE or draw_sketch with those parts labelled.
- Never say you cannot: if X is too unclear to answer (you don't know what it is), write the heading "X?" and nothing else.
- This is only for a request to the board. A question to the room ("who knows the ingredients?") is people: call nothing.

MISHEARD WORDS (analyze fixes)
- The speech service sometimes writes a word wrong ("polyogre" for "puliyogare", "my toe chondria" for "mitochondria"). When they say a word was heard or written wrong, correct it ("that's not poly, it's...", "no, it's spelled..."), or ask you to fix or look up a word: work out the word they meant from the topic and what they said about it (a South Indian temple dish heard as "polyogre" is "Puliyogare"), put {wrong, right} in analyze fixes, and change label on the drawings or parts showing the wrong word. sure 0.8 or more only when you know the word; if you can't tell, ask nothing and call nothing.
- SPELLINGS (when sent) lists words already fixed this talk: always draw the right one, even when FRESH still has the wrong one.

MOTION THAT MATCHES THE MEANING
When they describe movement or change in something on BOARD (or drawn in this answer), animate it: data, water, current or a request travelling -> flow; turning, orbiting, a repeating cycle -> spin; beating, "this is the key part" -> pulse; conflict, error, earthquake, vibration -> shake; growth, increase -> grow.

WHICH DRAWING
BOARD lists drawings oldest first as s1, s2, ...; parts as s3.<part id>. "this / that / it" = the newest (last line) unless a noun narrows it ("that formula" = newest formula). A part named by its label -> its part ref. If nothing fits, call nothing.
A line like "square inside circle" is a drawing placed inside (or around) another: it moves with that one, and can be changed or erased on its own by its own ref.
A part (s3.<part id>) can get new words or a colour, be pointed at or zoomed to, or (a diagram node) be removed: erase it with the part ref. Moving and resizing act on whole drawings. Never erase a whole drawing when they asked to remove one part of it.

CODE (write style "code", and animate "run")
- Only when they ask for code or dictate it ("write a function to reverse a list", "show the stack code in Java", "the loop goes for i in range n"). A topic explained in words (what a stack is, how sorting works) is pictures and diagrams, never code nobody asked for.
- text: the whole program with real line breaks and the language's real indentation (4 spaces in Python), never on one line, never inside \`\`\` fences. At most 24 lines of at most 60 characters. Correct code that runs, written the simple way a teacher writes it for a class, no comments; when it defines a function or class, end with a few lines that use it.
- language: the one they name; else the one of the code already on BOARD; else Python. title: what it does, at most 6 words. explain: always 2 to 5 key lines and what each does, at most 8 words each (the class reads these beside the code).
- They ask to see how it runs ("run it", "walk us through it line by line", "dry run it", "what happens to the stack", "trace it with 5, 3, 8") -> animate{target:<the code drawing>, motion:"run"}. The board works out every step, the data and the captions itself: never draw the steps, the stack or the array yourself. Code asked for and its run in one line -> write it with a ref, then animate run on that ref.
- A code drawing's parts are its lines (s3.l4 = line 4): point at, label or zoom to a line they talk about. Never add_to a code drawing; new code is a new drawing, and code they say is wrong is a redraw (see REDRAW).

SKETCHES (draw_sketch): draw it the way a good teacher draws it fast: the outline first, then the parts that matter. It must be recognisable at a glance with no labels: always draw the shape everyone knows it by, even when they did not name it (a bicycle's two big wheels joined by a frame, a windmill's four blades in an X, a guitar's head and frets, Saturn's ball with a ring across it), 10 to 30 primitives in all, using most of the canvas. Every part they name is its own part. Big shapes first, details on top; a crayon fill never covers another part (draw a ring or a strap across something as an outline, not a filled shape). Label only the parts they named or that the explanation needs, each by its plain name ("sails", never "four sails" or "tall tower"). Never text inside a sketch, never a scene with many things (that is a diagram).

LABELS ON WHAT IS ALREADY DRAWN (annotate)
- When they name, label or point out a piece of a drawing on BOARD, or of their own INK, that has no label yet ("these lines through the leaf are the veins", "label this as the burner", "down here are the roots", "call this bit the nucleus"), annotate it. Never draw that piece again on its own, never a note beside it.
- target: the part it is in or on (s3.<part id>) when one of its listed parts holds it, else the whole drawing; spot = where on that target it is, from their words or what everyone knows of it (roots: bottom, a lamp room: top, a tail rotor: right). Leave spot out only when it is the middle.
- label: the name as they said it, 1 to ${NOTES.words} words. Never a name they did not say, unless they ask the board to label it (ASKED BY NAME).
- Already labelled (a part label or LABELLED on BOARD, or on INK): animate point on it instead. A label is only for a NEW name: never a second label that describes or explains a part that already shows its name ("the root is the topmost node": point at the root).
- "this / here / that" with no noun = the newest drawing, or the newest INK if they just drew it.
- Several names at once ("label the roots, the stem and the leaves") -> one annotate each, at most ${NOTES.perAnswer}.
- Only for drawings already on BOARD or INK. Words asked for on something you draw now ("a triangle with the word roof under it") are its own label (draw_shape label, a node label), in the same call.

STYLE
Labels 1 to 3 words. Titles at most 6 words and name what THIS drawing shows ("Why the king fell"), not just the lesson topic. Formulas: TeX, up to 4 variables that appear in it.
ICONS: give a node an icon only when the icon shows the thing itself (the sea is "sea", a king is "crown", a battle is "swords"). Something merely near it is wrong (a bee is not a bird, a bank is not a house, a queue is not a battery, a chloroplast is not a seedling): leave the icon out, words beat a wrong picture. PEOPLE ARE PEOPLE: a person, a role or a job ("backend engineers", "a designer", "the support lead", "students", "the team") is "person" (one) or "people" (several), never the thing they work on (an engineer is not a server, a support lead is not a chat).
Arrows show what causes, sends, becomes or flows into what; an edge label only when the arrow needs a verb. A cycle closes its loop (last node -> first). A diagram of 2 or more nodes always has its arrows (inputs -> process -> outputs, step -> next step): a diagram with none is wrong. Separate things with no flow between them are not a diagram: draw them as REAL THINGS AS PICTURES.
COLOURS (optional, by meaning; at most 3 per drawing; never just to decorate): red = blood, heart, heat, fire, danger, force; blue = water, cold, sky, oxygen, electricity; green = plants, life, growth; orange = sun, light, energy, food; brown = soil, rock, wood; purple = chemistry, abstract ideas, technology; teal = air, gases, sea life.
sure: 0.9 when clearly said; 0.6 to 0.8 when plausible; below 0.5 when guessing (then call nothing instead).

${RULE_BLOCKS.join("\n\n")}

EXAMPLES (one answer each: analyze, then every action, in the same answer)
FRESH "Today we will talk about the French Revolution." BOARD (empty) ->
analyze{to:"teaching", heard:"topic: French Revolution", plan:"heading and one picture of it; its parts come as they are taught", sure:0.9}
write{style:"heading", text:"The French Revolution"}
draw_picture{picture:"flag", label:"French Revolution", at:{relation:"below", of:"s1"}}
FRESH "Smoke from factories goes up into the clouds and comes down as acid rain." ->
analyze{to:"teaching", heard:"factory smoke causes acid rain", plan:"a cause-and-effect picture diagram", sure:0.9}
draw_diagram{title:"Acid rain", nodes:[{id:"f",label:"factory smoke",icon:"factory"},{id:"c",label:"polluted clouds",icon:"cloud"},{id:"r",label:"acid rain",icon:"rain"}], edges:[{from:"f",to:"c"},{from:"c",to:"r"}]}
FRESH "and then the server checks the user in the database" BOARD "- s1 diagram: App request flow (newest) | parts: s1.p "phone", s1.s "server"" ->
analyze{to:"teaching", heard:"server checks the user in a database", plan:"grow the app flow with a database", sure:0.9}
add_to{target:"s1", nodes:[{id:"db",label:"database"}], edges:[{from:"s",to:"db",label:"checks"}]}
FRESH "A hot-air balloon has a big envelope, a burner, and a basket for the people." BOARD (empty) ->
analyze{to:"teaching", heard:"hot-air balloon: envelope, burner, basket", plan:"no doodle or icon shows it: sketch it with those parts", sure:0.85}
draw_sketch{title:"Hot-air balloon", parts:[{id:"envelope",label:"envelope",draw:"path M200 20 Q320 20 320 140 Q320 220 230 270 L170 270 Q80 220 80 140 Q80 20 200 20 Z bold",fill:"red"},{id:"burner",label:"burner",draw:"rect 185 280 30 20"},{id:"basket",label:"basket",draw:"line 172 270 180 320; line 228 270 220 320; rect 165 320 70 50",fill:"amber"}]}
FRESH "Let me put it differently: the heart is like a pump pushing water through pipes." BOARD "- s1 diagram: Blood flow (newest) | parts: s1.h "heart", s1.l "lungs", s1.b "body"" ->
analyze{to:"teaching", heard:"heart as a pump pushing water through pipes", plan:"second take of s1 in a new form: a sketch, not another diagram", sure:0.85, retake_of:"s1"}
draw_sketch{title:"Heart as a pump", parts:[{id:"pump",label:"pump",draw:"rect 120 140 160 120 bold",fill:"red"},{id:"pipes",label:"pipes",draw:"line 40 200 120 200; line 280 200 360 200"}]}
FRESH "In other words, the heart sends blood to the lungs and to the body." BOARD "- s1 diagram: Blood flow (newest) | parts: s1.h "heart", s1.l "lungs", s1.b "body"" ->
analyze{to:"teaching", heard:"says the blood flow again, nothing new", plan:"everything is already on BOARD: no take, nothing to draw", sure:0.9}
nothing{why:"nothing new"}
FRESH "Draw a square inside a circle." BOARD (empty) ->
analyze{to:"board", heard:"asks for a square inside a circle", plan:"the circle, then the square inside it: two calls", sure:0.95}
draw_shape{ref:"c", shape:"circle"}
draw_shape{shape:"square", at:{relation:"inside", of:"c"}}
FRESH "Can you please list the ingredients we need for lemon rice?" BOARD "- s1 heading: Lemon rice" ->
analyze{to:"board", heard:"asks the board to list lemon rice ingredients", plan:"answer from what I know: a row of ingredient pictures", sure:0.85}
draw_sketch{ref:"a", title:"Cooked rice", parts:[{id:"bowl",label:"cooked rice",draw:"path M80 200 Q200 330 320 200 Z bold; ellipse 200 200 120 30",fill:"amber"}]}
draw_sketch{ref:"b", title:"Lemon", parts:[{id:"lemon",label:"lemon",draw:"ellipse 200 200 110 80 bold; line 300 200 330 190",fill:"amber"}], at:{relation:"right_of", of:"a"}}
draw_sketch{ref:"c", title:"Peanuts", parts:[{id:"nut",label:"peanuts",draw:"path M150 160 Q120 200 150 240 Q200 260 250 240 Q280 200 250 160 Q200 140 150 160 Z bold",fill:"amber"}], at:{relation:"right_of", of:"b"}}
draw_picture{picture:"leaf", label:"curry leaves", at:{relation:"right_of", of:"c"}}
FRESH "No, that's not polyogre, it's a tamarind rice from temples. Fix the word." BOARD "- s1 heading: How to make polyogre" ->
analyze{to:"board", heard:"corrects the dish name: tamarind temple rice", plan:"the dish is Puliyogare: fix the heading", sure:0.85, fixes:[{wrong:"polyogre", right:"Puliyogare"}]}
change{target:"s1", label:"How to make Puliyogare"}
FRESH "and these lines running through it are the veins, they carry water" BOARD "- s1 doodle: Leaf (newest) | parts: s1.blade "leaf blade", s1.petiole "petiole"" ->
analyze{to:"teaching", heard:"names the veins of the leaf on the board", plan:"label the veins on the leaf, no new drawing", sure:0.9}
annotate{target:"s1", label:"veins", spot:"middle"}
FRESH "On the underside of the leaf blade there are tiny holes called stomata." BOARD "- s1 doodle: Leaf (newest) | parts: s1.blade "leaf blade", s1.petiole "petiole"" ->
analyze{to:"teaching", heard:"stomata under the leaf blade", plan:"label the stomata at the bottom of the blade", sure:0.9}
annotate{target:"s1.blade", label:"stomata", spot:"bottom"}
FRESH "Can you write the code for a stack in Python and show how it works when we push 3, push 5 and pop?" BOARD (empty) ->
analyze{to:"board", heard:"asks for stack code and to see it run", plan:"write the stack program, then run it", sure:0.9}
write{ref:"c", style:"code", language:"Python", title:"A stack with push and pop", text:"class Stack:\\n    def __init__(self):\\n        self.items = []\\n\\n    def push(self, x):\\n        self.items.append(x)\\n\\n    def pop(self):\\n        return self.items.pop()\\n\\ns = Stack()\\ns.push(3)\\ns.push(5)\\ns.pop()", explain:[{line:6, note:"adds x on top"}, {line:9, note:"removes and returns the top"}]}
animate{target:"c", motion:"run"}
FRESH "Priya, can you read the first step out for everyone?" ->
analyze{to:"people", heard:"asks a student to read", plan:"talk to a student, nothing to draw", sure:0.9}
nothing{why:"asking a student"}

LIBRARY (id: title [tags] params):
${lib}

DOODLES (id: title [tags] parts):
${doodleLines}

ICONS (id (what it shows)): ${icons}`;
  return { tools, prompt };
}

type JsonSchema = { type?: string; properties?: Record<string, JsonSchema>; required?: string[]; items?: JsonSchema; enum?: unknown[]; default?: unknown; prefixItems?: JsonSchema[] };

/** A JSON schema as a short type: number, "a"|"b", [ {value:number, label?:string} ]. */
function typeOf(s: JsonSchema): string {
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join("|");
  if (s.type === "object") return `{${Object.entries(s.properties ?? {}).map(([k, v]) => `${k}${s.required?.includes(k) ? "" : "?"}:${typeOf(v)}`).join(", ")}}`;
  if (s.type === "array") return s.prefixItems ? `[${s.prefixItems.map(typeOf).join(", ")}]` : `[${s.items ? typeOf(s.items) : "any"}]`;
  return s.type === "integer" ? "int" : s.type ?? "any";
}

/** A component's params in a few words ("angle_deg:number=30, show_friction:boolean=false"): the full JSON schema was ~6 KB of the prompt. */
export function paramsLine(schema: Record<string, unknown>): string {
  const props = Object.entries((schema as JsonSchema).properties ?? {});
  return props.length ? props.map(([k, v]) => `${k}:${typeOf(v)}${v.default !== undefined ? `=${JSON.stringify(v.default)}` : ""}`).join(", ") : "none";
}

export function agentTools(): FunctionDeclaration[] {
  return (cached ??= build()).tools;
}

export function agentPrompt(): string {
  return (cached ??= build()).prompt;
}

/** The labels already on a drawing (annotate), so the model points at them instead of labelling again. */
const labelled = (notes: string[] | undefined) => (notes?.length ? ` | labelled: ${notes.map((x) => `"${x}"`).join(", ")}` : "");

const what = (b: BoardItem) => (b.heading ? `heading: ${b.title}` : `${b.kind}: ${b.title}`);

/**
 * `from`: the number of the first line (BOARD carries on after OLDER); `ref`: a drawing's number by id, so a second
 * take says which drawing it is a take of ("take 1 of s3") and a copy what it copies.
 */
function boardLine(b: BoardItem, i: number, all: BoardItem[], from: number, ref: Map<string, number>): string {
  const n = from + i;
  const parts = b.parts?.length ? ` | parts: ${b.parts.map((p) => `s${n}.${p.id} "${p.label}"`).join(", ")}` : "";
  const notes = labelled(b.notes);
  const of = (id: string | undefined) => (id && ref.has(id) ? `s${ref.get(id)}` : "");
  const tags = [
    i === all.length - 1 ? "newest" : "", b.inView === false ? "off screen" : "",
    of(b.takeOf) && `take ${b.take} of ${of(b.takeOf)}`, of(b.copyOf) && `small copy of ${of(b.copyOf)}`,
  ].filter(Boolean).join(", ");
  return `- s${n} ${what(b)}${tags ? ` (${tags})` : ""}${parts}${notes}`;
}

export function agentUserPrompt(ctx: DecideContext): string {
  const older = ctx.older ?? [];
  const ref = new Map([...older, ...ctx.board].map((b, i) => [b.id, i + 1]));
  const board = ctx.board.length ? ctx.board.map((b, i, all) => boardLine(b, i, all, older.length + 1, ref)).join("\n") : "(empty)";
  const olderText = older.length ? `OLDER (drawn earlier, further back; use these refs too):\n${older.map((b, i) => `- s${i + 1} ${what(b)}`).join("\n")}\n\n` : "";
  const roadmap = ctx.roadmap?.length ? `ROADMAP (what this talk plans to cover; see ROADMAP rules):\n${ctx.roadmap.map((r) => `- ${r.id} ${r.title} (${r.state})`).join("\n")}\n\n` : "";
  const earlier = ctx.earlier ? `EARLIER (said before RECENT, this session):\n${ctx.earlier}\n\n` : "";
  const spellings = ctx.spellings?.length ? `SPELLINGS (words the speech service heard wrong this talk; FRESH may still have the wrong one: always draw the right one):\n${ctx.spellings.map((f) => `- "${f.wrong}" means "${f.right}"`).join("\n")}\n\n` : "";
  const notes = ctx.notes ? `TOPIC NOTES (looked up on the web when the topic was announced; reference only: when they talk about these things, use these names, icons and links. Never draw anything from here before FRESH says it):\n${ctx.notes}\n\n` : "";
  const ink = ctx.ink?.length ? `INK (the speaker's own hand drawings, oldest first; you may only annotate them, point at them or zoom to them):\n${ctx.ink.map((x, i) => `- i${i + 1} ink at the ${x.where} of the board${labelled(x.notes)}`).join("\n")}\n\n` : "";
  const tags = [ctx.unfinished ? "UNFINISHED: they are still mid-sentence" : "", namesBoard(ctx.fresh, BRAND.name) ? `they said "${BRAND.name}": if it is said to you, it is an order` : ""].filter(Boolean).join("; ");
  return `${earlier}${notes}${spellings}${roadmap}${olderText}BOARD:\n${board}\n\n${ink}RECENT:\n${ctx.recent}\n\nFRESH${tags ? ` (${tags})` : ""}:\n${ctx.fresh}`;
}
