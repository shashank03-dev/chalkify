"use client";
// What a share link shows (/s/<token>): the talk's board, read-only, fitted to the frame (one tab per board when the
// talk has several), then the talk itself played back (voice and board) when it was recorded. A quiet line under it
// says what made it, with one way in. Nothing here can change anything; nothing is kept in the viewer's browser.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { loadSnapshot, Tldraw, type Editor, type TLEditorSnapshot, type TLPageId } from "tldraw";
import "tldraw/tldraw.css";
import { gunzip } from "@/account/boardSync";
import { LightBoard } from "@/components/board/LessonStrip";
import { PlaybackPage } from "@/components/playback/PlaybackPage";
import { Logo } from "@/components/site/Logo";
import { siteFonts } from "@/components/site/fonts";
import { CHALK_SHAPE_UTILS } from "@/canvas/shapes/ChalkShapes";
import { SharedChunks } from "@/playback/shared";
import { en } from "@/i18n/en";

const t = en.share;
const licenseKey = process.env.NEXT_PUBLIC_TLDRAW_LICENSE_KEY;

type Board = { document: unknown } | "none" | "failed" | null;

export function ShareView({ token, title, talk }: { token: string; title: string; talk: string }) {
  const [board, setBoard] = useState<Board>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [pages, setPages] = useState<{ id: TLPageId; n: number }[]>([]);
  const [page, setPage] = useState<TLPageId | null>(null);
  const store = useMemo(() => new SharedChunks(token), [token]);
  const [hasRec, setHasRec] = useState(false);

  useEffect(() => {
    let live = true;
    void fetch(`/api/s/${encodeURIComponent(token)}/board`)
      .then(async (r) => (r.status === 204 ? "none" : r.ok ? { document: JSON.parse(await gunzip(new Uint8Array(await r.arrayBuffer()))) as unknown } : "failed"))
      .catch(() => "failed" as const)
      .then((b) => { if (live) setBoard(b); });
    void store.header().then((h) => { if (live) setHasRec(!!h); });
    return () => { live = false; };
  }, [token, store]);

  // The board in, read-only; the busiest board first; fitted to the frame.
  useEffect(() => {
    if (!editor || !board || typeof board !== "object") return;
    try {
      loadSnapshot(editor.store, { document: board.document } as Partial<TLEditorSnapshot>);
    } catch {
      queueMicrotask(() => setBoard("failed"));
      return;
    }
    editor.updateInstanceState({ isReadonly: true });
    const all = editor.getPages().map((p) => ({ id: p.id, n: editor.getPageShapeIds(p.id).size }));
    const used = all.filter((p) => p.n > 0);
    const first = (used.length ? used : all).reduce((a, b) => (b.n > a.n ? b : a));
    queueMicrotask(() => { setPages(used); setPage(first.id); });
  }, [editor, board]);

  useEffect(() => {
    if (!editor || !page) return;
    editor.setCurrentPage(page);
    editor.zoomToFit({ animation: { duration: 0 } });
  }, [editor, page]);

  const empty = board === "none" || (pages.length === 0 && page !== null);
  return (
    <div data-site className={`${siteFonts} min-h-dvh`}>
      <header className="mx-auto flex max-w-[1100px] items-center justify-between gap-4 px-5 py-5">
        <Link href="/" aria-label={en.site.home} className="rounded-lg"><Logo /></Link>
        <Link href="/" className="s-key">{t.try}</Link>
      </header>
      <main id="main" className="mx-auto flex max-w-[1100px] flex-col gap-6 px-5 pb-16">
        <div>
          <p className="text-[13px] font-medium text-s-muted">{t.eyebrow}</p>
          <h1 className="mt-1 text-[28px] font-medium tracking-[-0.02em] text-s-ink sm:text-[34px]">{title}</h1>
        </div>

        <section aria-label={t.board} className="flex flex-col gap-3">
          {pages.length > 1 && (
            <div role="tablist" aria-label={t.pages} className="flex flex-wrap gap-2">
              {pages.map((p, i) => (
                <button key={p.id} type="button" role="tab" aria-selected={p.id === page} onClick={() => setPage(p.id)} className="h-9 rounded-full border border-s-line px-4 text-[14px] text-s-ink-2 aria-selected:border-s-indigo aria-selected:bg-s-indigo-soft aria-selected:text-s-indigo">{t.page(i + 1, pages.length)}</button>
              ))}
            </div>
          )}
          <div data-testid="shared-board" className="relative aspect-[16/10] w-full overflow-hidden rounded-[24px] border border-s-line bg-[rgb(249,250,251)]">
            {board && typeof board === "object" && (
              <Tldraw licenseKey={licenseKey} hideUi shapeUtils={CHALK_SHAPE_UTILS} onMount={setEditor} key={talk}>
                <LightBoard />
              </Tldraw>
            )}
            {(board === null || board === "failed" || empty) && (
              <p role={board === "failed" ? "alert" : "status"} className="absolute inset-0 grid place-items-center px-6 text-center text-[15px] text-s-muted">
                {board === null ? t.boardLoading : board === "failed" ? t.boardFailed : t.boardEmpty}
              </p>
            )}
          </div>
        </section>

        {hasRec && (
          <section aria-label={t.talk} className="flex flex-col gap-3">
            <h2 className="text-[17px] font-medium text-s-ink">{t.talk}</h2>
            <PlaybackPage shared={{ store, talk }} />
          </section>
        )}

        <footer className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-s-line pt-5 text-[14px] text-s-muted">
          <span>{t.made}</span>
          <Link href="/" className="font-medium text-s-indigo underline-offset-4 hover:underline">{t.try}</Link>
        </footer>
      </main>
    </div>
  );
}
