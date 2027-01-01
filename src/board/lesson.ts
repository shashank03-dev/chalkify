// The lesson strip's name for a board: the name the teacher gave it, else the first heading drawn on it (the topic
// they announced), else nothing (the strip shows "Untitled talk").

/** A board name nobody chose: tldraw's "Page 1" or the strip's "Board 2". */
const DEFAULT_NAME = /^(page|board) \d+$/i;
export const TITLE_MAX = 60;

export const isDefaultName = (name: string) => !name.trim() || DEFAULT_NAME.test(name.trim());

/** Shape metadata the title reads (see tldrawPort.ts: headings carry meta.heading, meta.title and meta.appear_at). */
export interface TitleShape { meta: { heading?: unknown; title?: unknown; appear_at?: unknown } }

export function lessonTitle(pageName: string, shapes: TitleShape[]): string | null {
  if (!isDefaultName(pageName)) return pageName.trim();
  const first = shapes
    .filter((s) => s.meta.heading && typeof s.meta.title === "string" && s.meta.title.trim())
    .sort((a, b) => Number(a.meta.appear_at ?? 0) - Number(b.meta.appear_at ?? 0))[0];
  return first ? String(first.meta.title).trim() : null;
}

/** The name the strip shows: the board's own (lessonTitle), else the talk's topic from setup, else none ("Untitled talk"). */
export function boardTitle(own: string | null, topic: string | null | undefined): string | null {
  return own ?? (topic?.trim().slice(0, TITLE_MAX) || null);
}

/** What a rename saves: the trimmed text, or the board's default name (so the heading names it again) when empty. */
export const renamed = (text: string, fallback: string) => text.trim().slice(0, TITLE_MAX) || fallback;
