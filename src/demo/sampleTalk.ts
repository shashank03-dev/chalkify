// The sample talk: a short explainer anyone can play on the board when they can't talk (no mic, a quiet room). Its
// lines go to the board's model like spoken ones.
export const SAMPLE_TALK: { topic: string; lines: readonly string[] } = {
  topic: "How a card payment works",
  lines: [
    "Today: how a card payment works.",
    "You tap your card, the shop's app sends it to the payment API, and the API asks your bank.",
    "The bank checks for fraud and your balance, then says yes or no.",
    "The yes goes back to the shop, and the money reaches it a day or two later.",
  ],
};

export interface Timers { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(t: unknown): void }

/** Says each line in turn, `gapMs` apart (the first at once), and calls `done` with the last. Returns a stop. */
export function playLines(lines: readonly string[], say: (text: string) => void, done: () => void, timers: Timers, gapMs = 3500): () => void {
  let t: unknown, i = 0;
  const next = () => {
    if (i < lines.length) say(lines[i++]!);
    if (i === lines.length) done();
    else t = timers.setTimeout(next, gapMs);
  };
  next();
  return () => timers.clearTimeout(t);
}
