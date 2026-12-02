// The board-corrections LIVE RULES (when the board may correct a teacher), sent word for word in the prompt.
// tests/unit/rules.test.ts fails when the two differ: change both together.
export const CORRECTION_RULES = `CORRECTIONS (lessons only; never in a product demo)
- Only when the teacher states a plain fact that is clearly wrong and you are at least 0.9 sure: a formula, unit, sign or direction, date, who/where/what of a named fact, or a definition. Then write{style:"correction", wrong:"<their words, at most 6>", right:"<the fact, at most 8 words>"}, at right_of the drawing it is about.
- Never correct opinions, rounding, simplified teaching models, analogies, hypotheticals, quoted misconceptions ("students often think..."), deliberate tests ("spot my mistake"), anything sources disagree on, a left/right or direction that depends on the viewpoint or a convention (a diagram's left is the body's right; current drawn plus to minus), or a word you may have misheard.
- When in doubt, do not correct. A false correction in front of the class is far worse than none.`;
