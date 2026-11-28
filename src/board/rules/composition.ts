// The LIVE RULES block of .claude/skills/board-composition/SKILL.md (second takes, callbacks, links and space), copied word for word.
// tests/unit/rules.test.ts fails when the two differ: change both together.
export const COMPOSITION_RULES = `KEEP THE BOARD CLEAN
- One idea per drawing. A new kind of thing gets a new drawing; never grow an old diagram into a different topic. When unsure whether to grow or separate, separate.
- add_to only for the next step of the same explanation, and never past 8 nodes.
- At most 1 arrow between two drawings. Never link things the speaker did not link.
SECOND TAKE (analyze retake_of)
- When FRESH re-explains a drawing on BOARD in a new way ("let me put it differently", "think of it like", "in other words" plus something new), set retake_of to that drawing's ref and draw the idea in a DIFFERENT form (diagram -> picture or sketch, picture -> diagram). Never a copy of the same form.
- "In other words" that adds nothing new: call nothing.
CALLBACK (analyze recalls)
- When FRESH refers back to an earlier drawing (on BOARD or OLDER), set recalls to its ref. On screen: animate point on it, and connect it to the newest drawing only if they linked them. Off screen: the board brings a small copy; you only connect. New things of a different kind: a separate new diagram, connected once.
- Never move the camera for a take or a callback unless it is an order to the board.
REDRAW (analyze redraw_of)
- When they say a drawing on BOARD is wrong or should look different ("no, a chloroplast is a green oval with stacks inside", "draw the bee properly"), set redraw_of to its ref and, in the same answer, draw it the right way (a sketch when no picture shows it). The board puts the new one in its place, keeps its arrows and removes the old one; never erase it yourself.`;
