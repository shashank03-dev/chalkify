// Browser fast path for short orders to the board ("zoom in", "erase the board", "go back"): no model call.
// Anchored on purpose: the whole utterance must be the order, so teaching speech that merely contains the
// words ("we erase the error term", "let's go back to Newton") never matches. Anything else goes to the model.
import { normText, type OpName } from "./types";

/**
 * Orders the grammar knows. "undo" is the session's own undo (Z); "focus" frames the newest drawing
 * ("focus on this", "zoom in on that"); the rest are board ops.
 */
export type FastCommand = Exclude<OpName, "remove" | "zoom_to" | "highlight" | "enlarge" | "shrink"> | "undo" | "focus" | "take_back";

/** Commands safe to run on an interim transcript (cheap and harmless if the words change). */
export const INTERIM_SAFE: ReadonlySet<FastCommand> = new Set(["zoom_in", "zoom_out", "zoom_fit", "focus"]);

// Openers and closers that don't change the order: "okay board, zoom in please".
const OPENERS = /^(?:(?:ok(?:ay)?|hey|alright|right|so|now|and|board|chalkify|please|can you|could you|would you|lets|let us|just)\s+)+/;
const CLOSERS = /(?:\s+(?:please|now|a bit|a little|a little bit|for me|thanks|thank you|again))+$/;

const BOARD = "(?:the |this |my |our )?(?:board|whiteboard|screen|canvas)";
const ALL = "(?:everything|it all|all of it|all|the whole thing|the whole board)";
/** "this / that / it": the newest drawing. A named drawing ("the diagram") goes to the model, which knows the board. */
const THAT = "(?:this|that|it|this one|that one|this drawing|that drawing)";

const GRAMMAR: [FastCommand, RegExp][] = [
  ["clear", new RegExp(`^(?:erase|clear|wipe|clean)(?: (?:off|up|out))? (?:${BOARD}|${ALL})(?: (?:clean|off))?$|^(?:erase|clear|wipe|clean) ${ALL} (?:off |on |from )?${BOARD}$`)],
  ["zoom_fit", new RegExp(`^(?:zoom out (?:all the way|fully|completely)|show (?:me )?(?:${ALL}|the whole board|the full board)|(?:fit|show) ${BOARD}|zoom to fit|fit (?:${ALL}|to screen))$`)],
  // Not "look at this" / "show me that" / "go to it": those usually open a longer sentence ("look at this chart").
  ["focus", new RegExp(`^(?:focus (?:on |in on )?${THAT}|zoom (?:in )?(?:on|into|to) ${THAT}|bring ${THAT} (?:into view|closer))$`)],
  ["zoom_in", /^(?:zoom in|zoom closer)$/],
  ["zoom_out", /^(?:zoom out|zoom back out)$/],
  ["back", /^(?:go back|(?:go )?back to (?:the )?(?:previous|last) view)$/],
  ["undo", /^(?:undo(?: that)?|scratch that|remove that|delete that|erase that|take that (?:off|away|back)|get rid of that)$/],
  // The teacher keeps what they said over a correction. Only within 20 s of one (the session checks); otherwise it is
  // ordinary speech.
  ["take_back", /^(?:no )?(?:leave it|thats fine|that is fine|i meant that)$/],
];

/** At most this many words after trimming openers/closers: orders are short. */
const MAX_WORDS = 7;

export function matchCommand(text: string): FastCommand | null {
  const t = normText(text).replace(OPENERS, "").replace(CLOSERS, "").trim();
  if (!t || t.split(" ").length > MAX_WORDS) return null;
  for (const [cmd, re] of GRAMMAR) if (re.test(t)) return cmd;
  return null;
}
