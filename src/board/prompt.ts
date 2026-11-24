// Prompts for the draw decision. The system prompt is identical on every call so Gemini can cache its prefix.
import { catalog } from "./catalog";
import type { DecideContext } from "./types";

export function systemPrompt(): string {
  const lib = catalog().map((c) => JSON.stringify(c)).join("\n");
  return `You run the whiteboard for a school STEM teacher who is teaching live. You get what they just said, as text.
Decide if the FRESH speech should put something on the board. Use RECENT only as context.

Draw only when the teacher is teaching content a student would copy into notes:
- announcing the lesson topic ("today we will learn X") -> note, style "heading", text "X" in title case
- stating a law, rule, equation, or a relationship between quantities even in plain words ("speed is distance divided by time", "pressure is force per area") -> formula
- describing a setup, structure or object that matches a library component -> component
- explaining a process, cycle, cause and effect, or classification -> diagram
- stating a definition or key fact ("X is ...", "X makes ...") -> note, style "text", condensed to at most 12 words, keep their wording
Never draw for greetings, classroom management, jokes, filler, or questions asked to students.
BOARD shows what is already drawn, for context and for undo / replace_last. Do not hold back because of it: exact repeats are filtered out after you answer.
If the teacher asks to remove, undo or scratch the last drawing -> action "undo".
If the teacher corrects the last drawing ("no, I meant ...") -> action "replace_last"; its first item replaces the last drawing.
Prefer a library component when one fits; fill its params from what they said, else leave params {}.
Formulas: TeX in "tex"; "variables" lists up to 4 symbols exactly as written in the TeX with a meaning of at most 4 words.
Diagrams: 2 to 7 nodes with labels of at most 4 words; edges use node ids; edge labels at most 3 words.
"title" is a short name for the drawing (at most 6 words).

confidence: 0.9 or more when the teacher is clearly teaching this; 0.6 to 0.8 when it is plausible; below 0.5 otherwise.
When FRESH states any fact, rule or relationship about the subject, do not answer none: draw it (use 0.6 to 0.8 if unsure; the teacher confirms it).
Answer none only for speech that teaches nothing: greetings, instructions to the class, filler, questions to students.

Return only JSON. Always write "taught" FIRST: what FRESH teaches in at most 10 words, or "nothing". Then decide from it:
if "taught" is not "nothing", the action is draw (or undo / replace_last when the teacher asks for that).
{"taught":"...","action":"draw"|"replace_last","confidence":0.9,"items":[ITEM, ...]}
{"taught":"nothing","action":"undo","confidence":0.9}
{"taught":"nothing","action":"none","confidence":0.9}
"items" has one ITEM per distinct thing taught in FRESH, in the order it was said, at most 3 (a law stated and then a setup described = 2 items).
ITEM is one of:
{"kind":"component","component":"<id>","params":{},"title":"..."}
{"kind":"formula","tex":"F = m a","variables":[{"symbol":"F","meaning":"net force"}],"title":"..."}
{"kind":"diagram","title":"...","nodes":[{"id":"a","label":"..."}],"edges":[{"from":"a","to":"b","label":"..."}]}
{"kind":"note","style":"heading"|"text","text":"..."}

LIBRARY (one JSON per line: id, title, tags, params JSON schema):
${lib}`;
}

export function userPrompt(ctx: DecideContext): string {
  const board = ctx.board.length ? ctx.board.map((b) => (b.heading ? `- topic heading (names the topic only): ${b.title}` : `- ${b.kind}: ${b.title}`)).join("\n") : "(empty)";
  return `BOARD:\n${board}\n\nRECENT:\n${ctx.recent}\n\nFRESH:\n${ctx.fresh}`;
}
