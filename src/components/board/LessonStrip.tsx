"use client";
// Top left of the board: the Chalkify mark, the lesson's name (from its first heading until the teacher renames it),
// which board this is with a menu to switch or add one, undo, and download. Replaces tldraw's menu panel; tldraw's
// menus are reused inside so they look and behave like the tool bar's.
import { ChevronDown, Download, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import {
  exportAs,
  TldrawUiDropdownMenuContent,
  TldrawUiDropdownMenuRoot,
  TldrawUiDropdownMenuTrigger,
  TldrawUiMenuCheckboxItem,
  TldrawUiMenuContextProvider,
  TldrawUiMenuGroup,
  TldrawUiMenuItem,
  useEditor,
  useValue,
  type TLPageId,
} from "tldraw";
import { boardTitle, isDefaultName, lessonTitle, renamed, TITLE_MAX } from "@/board/lesson";
import { BRAND } from "@/config/brand";
import { talkOf } from "@/playback/media";
import { Library } from "./Library";
import { en } from "@/i18n/en";

/** What the strip asks of the page: undo goes through the session, so it takes back the AI's last step like Z. */
export const BoardActions = createContext<{ undo(): void }>({ undo: () => undefined });
/** The talk's topic as setup named it (its roadmap's title, or the lesson's): the name of a board that has none yet. */
export const TalkTopic = createContext<string | null>(null);

const t = en.board.strip;
const iconBtn =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-full text-ink-2 motion-safe:transition-colors motion-safe:duration-150 hover:bg-surface-2 hover:text-ink motion-safe:active:scale-[.97] focus-visible:rounded-full [&_svg]:size-3.5";

export function LessonStrip() {
  const editor = useEditor();
  const actions = useContext(BoardActions);
  const topic = useContext(TalkTopic);
  const router = useRouter();
  const pages = useValue("pages", () => editor.getPages(), [editor]);
  const page = useValue("page", () => editor.getCurrentPage(), [editor]);
  // Every board's title, for the switcher; headings sit at the top level of their board.
  const titles = useValue("lesson titles", () => editor.getPages().map((p) => lessonTitle(p.name, editor.getSortedChildIdsForParent(p.id).flatMap((id) => editor.getShape(id) ?? []))), [editor]);
  const empty = useValue("empty board", () => editor.getCurrentPageShapeIds().size === 0, [editor]);
  const [draft, setDraft] = useState<string | null>(null);
  /** Escape closes the field, which blurs it: the blur must not save what was just cancelled. */
  const cancelled = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const index = pages.findIndex((p) => p.id === page.id);
  const title = boardTitle(titles[index] ?? null, topic);

  // tldraw takes Escape at the document and blurs the field (which would save). The window's capture phase runs
  // first, so the cancel is caught here while the field is open.
  useEffect(() => {
    if (draft === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.activeElement !== input.current) return;
      e.stopPropagation();
      cancelled.current = true;
      setDraft(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [draft]);

  const save = () => {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    if (draft === null) return;
    const next = renamed(draft, t.boardName(index + 1));
    if (next !== page.name && !(isDefaultName(next) && isDefaultName(page.name))) editor.renamePage(page.id, next);
    setDraft(null);
  };
  // tldraw's checkbox items keep their menu open (they are made for toggles), so picking a board closes it here;
  // left open, the next click on the switcher only closed it (seen live: it needed two clicks).
  const goTo = (id: TLPageId) => {
    editor.menus.clearOpenMenus();
    editor.setCurrentPage(id);
  };
  const newBoard = () => {
    const id = `page:${crypto.randomUUID()}` as TLPageId;
    editor.createPage({ id, name: t.boardName(pages.length + 1) });
    goTo(id);
  };
  const download = () => {
    const ids = [...editor.getCurrentPageShapeIds()];
    if (ids.length) void exportAs(editor, ids, { format: "png", name: title ?? BRAND.name });
  };

  return (
    <nav aria-label={t.label} data-testid="lesson-strip" className="pointer-events-auto m-2 flex h-9 max-w-[calc(100vw-16px)] items-center gap-0.5 rounded-full border border-border bg-surface/95 p-1 shadow-md backdrop-blur">
      <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-solid font-display text-[13px] font-semibold text-on-primary">
        {BRAND.name[0]}
      </span>
      <span className="sr-only">{BRAND.name}</span>

      {draft === null ? (
        <button
          type="button"
          onClick={() => {
            cancelled.current = false;
            setDraft(isDefaultName(page.name) ? (title ?? "") : page.name);
          }}
          aria-label={`${t.rename}: ${title ?? t.untitled}`}
          data-testid="lesson-title"
          className={"hidden h-7 min-w-0 max-w-[220px] truncate rounded-full px-2.5 text-left text-[13px] font-medium motion-safe:transition-colors motion-safe:duration-150 hover:bg-surface-2 focus-visible:rounded-full sm:block " + (title ? "text-ink" : "text-muted")}
        >
          {title ?? t.untitled}
        </button>
      ) : (
        <input
          ref={input}
          autoFocus
          value={draft}
          maxLength={TITLE_MAX}
          placeholder={t.untitled}
          aria-label={t.rename}
          data-testid="lesson-title-input"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            e.stopPropagation(); // typing a name must not trigger board shortcuts
            if (e.key === "Enter") save();
          }}
          onFocus={(e) => e.target.select()}
          className="h-7 w-[220px] min-w-0 rounded-full bg-surface-2 px-2.5 text-[13px] font-medium text-ink outline-none placeholder:text-muted focus-visible:rounded-full"
        />
      )}

      <TldrawUiDropdownMenuRoot id="lesson-boards">
        <TldrawUiDropdownMenuTrigger>
          <button type="button" aria-label={t.boards(index + 1, pages.length)} data-testid="board-switcher" className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-full pl-2 pr-1.5 text-xs tabular-nums text-muted motion-safe:transition-colors motion-safe:duration-150 hover:bg-surface-2 hover:text-ink focus-visible:rounded-full [&_svg]:size-3">
            {index + 1}/{pages.length}
            <ChevronDown aria-hidden />
          </button>
        </TldrawUiDropdownMenuTrigger>
        <TldrawUiDropdownMenuContent side="bottom" align="start" sideOffset={6}>
          <TldrawUiMenuContextProvider type="menu" sourceId="page-menu">
            <TldrawUiMenuGroup id="boards">
              {pages.map((p, i) => (
                <TldrawUiMenuCheckboxItem key={p.id} id={`board-${p.id}`} label={titles[i] ?? t.boardName(i + 1)} checked={p.id === page.id} onSelect={() => goTo(p.id)} />
              ))}
            </TldrawUiMenuGroup>
            <TldrawUiMenuGroup id="board-new">
              <TldrawUiMenuItem id="new-board" label={t.newBoard} onSelect={newBoard} />
            </TldrawUiMenuGroup>
            <TldrawUiMenuGroup id="board-playback">
              <TldrawUiMenuItem id="playback" label={t.playback} onSelect={() => router.push(`/playback?s=${encodeURIComponent(talkOf(window.location.search, window.sessionStorage))}`)} />
              <TldrawUiMenuItem id="account" label={t.account} onSelect={() => router.push("/account")} />
            </TldrawUiMenuGroup>
          </TldrawUiMenuContextProvider>
        </TldrawUiDropdownMenuContent>
      </TldrawUiDropdownMenuRoot>

      <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />

      <button type="button" onClick={actions.undo} aria-label={t.undo} title={t.undo} data-testid="strip-undo" className={iconBtn}>
        <Undo2 aria-hidden />
      </button>

      <span className="relative inline-flex"><Library buttonClass={iconBtn} /></span>

      <button type="button" onClick={download} disabled={empty} aria-label={t.download} title={t.download} data-testid="strip-download" className={iconBtn + " disabled:pointer-events-none disabled:opacity-40"}>
        <Download aria-hidden />
      </button>
    </nav>
  );
}

/**
 * The board is always a light whiteboard: the drawings' ink is made for light paper,
 * and tldraw's own shapes flip colour in dark mode. So tldraw stays light (an older saved "dark" choice is reset) and
 * Chalkify's own controls are pinned to light too, so the mic pill never turns dark over a light board.
 */
export function LightBoard() {
  const editor = useEditor();
  useEffect(() => {
    if (editor.user.getUserPreferences().colorScheme !== "light") editor.user.updateUserPreferences({ colorScheme: "light" });
    const root = document.documentElement;
    root.dataset.theme = "light";
    return () => void delete root.dataset.theme;
  }, [editor]);
  return null;
}
