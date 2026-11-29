"use client";
// The board's library (opened from the lesson strip): drawings you saved from the board ("Yours", kept in your
// account, each with its earlier versions), and a starter set for what you use Chalkify for. Click one to place it in
// the middle of the view. With drawings selected, save them (or update one of yours with them).
import { BookMarked, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createShapeId, useEditor, useValue, type TLContent, type TLShapePartial } from "tldraw";
import { LibraryApi, newComponentId, previewSrc, startersFor, type Content, type Kind, type Mine, type Starter } from "@/account/library";
import { resolveComponent } from "@/board/catalog";
import { buildShape } from "@/board/tldrawPort";
import type { Item } from "@/board/types";
import { useMe } from "@/components/account/Me";
import { en } from "@/i18n/en";

const t = en.board.library;
const PREVIEW_MAX = 200_000;

/** What the board draws for a starter: the same item the AI would make (null: a component no longer in the library). */
export function starterItem(s: Starter): Item | null {
  if (s.kind === "component") {
    const ref = resolveComponent(s.component, {});
    return ref ? { kind: "component", component: ref.component, version: ref.version, params: ref.params, title: s.title } : null;
  }
  if (s.kind === "doodle") return { kind: "doodle", doodle: s.doodle, title: s.title };
  return { kind: "diagram", title: s.title, nodes: [{ id: "a", label: s.title, icon: s.icon }], edges: [] };
}

export function Library({ buttonClass }: { buttonClass: string }) {
  const editor = useEditor();
  const me = useMe();
  const api = useMemo(() => (me ? new LibraryApi(me.id) : null), [me]);
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const selected = useValue("selected", () => editor.getSelectedShapeIds(), [editor]);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  const load = useCallback(async () => {
    if (!api) return;
    const [list, who] = await Promise.all([api.list().catch(() => [] as Mine[]), fetch("/api/me").then((r) => r.json(), () => null) as Promise<{ user?: { kind?: Kind | null } } | null>]);
    setMine(list);
    setKind(who?.user?.kind ?? null);
  }, [api]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); button.current?.focus(); } };
    const onDown = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("pointerdown", onDown, true); };
  }, [open]);

  const centre = () => editor.getViewportPageBounds().center;

  const placeStarter = (s: Starter) => {
    const item = starterItem(s);
    const sid = createShapeId();
    const b = item && buildShape(item, sid);
    if (!b) return setNote(t.errors.failed);
    const c = centre();
    editor.run(() => {
      editor.createShape({ id: sid, type: b.type, x: c.x - b.w / 2, y: c.y - b.h / 2, props: b.props, meta: { origin: "teacher", starter: s.key } } as unknown as TLShapePartial);
      editor.select(sid);
    });
    setNote(t.placed(s.title));
  };

  const placeMine = async (m: Mine) => {
    if (!api) return;
    try {
      const got = await api.get(m.id);
      editor.putContentOntoCurrentPage(got.content as unknown as TLContent, { point: centre(), select: true });
      setNote(t.placed(m.name));
    } catch {
      setNote(t.errors.failed);
    }
  };

  /** Saves the selection: as a new component, or as the next version of `into`. */
  const save = async (into?: Mine) => {
    if (!api) return;
    if (!selected.length) return setNote(t.errors.empty);
    const content = editor.getContentFromCurrentPage(selected);
    if (!content) return setNote(t.errors.empty);
    setBusy(true);
    try {
      const svg = (await editor.getSvgString(selected, { background: false, padding: 8 }).catch(() => null))?.svg;
      const label = into?.name ?? (name.trim() || t.saveAs);
      await api.save(into?.id ?? newComponentId(), { name: label.slice(0, 60), ...(into ? { aliases: into.aliases } : {}), content: content as unknown as Content, ...(svg && svg.length <= PREVIEW_MAX ? { preview: svg } : {}) });
      setName("");
      setNote(t.saved(label));
      await load();
    } catch (e) {
      const code = (e as { code?: string }).code as keyof typeof t.errors;
      setNote(t.errors[code] ?? t.errors.failed);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (m: Mine) => {
    if (!api) return;
    await api.remove(m.id).then(() => setMine((l) => l?.filter((x) => x.id !== m.id) ?? null), () => setNote(t.errors.failed));
  };

  const back = async (m: Mine) => {
    if (!api) return;
    try {
      const v = (await api.versions(m.id))[0];
      if (!v) return;
      await api.restore(m.id, v.version);
      await load();
    } catch {
      setNote(t.errors.failed);
    }
  };

  const starters = startersFor(kind);
  const tile = "rounded-xl border border-border bg-surface text-left motion-safe:transition-colors motion-safe:duration-150 hover:border-ink-3 hover:bg-surface-2";

  return (
    <>
      <button ref={button} type="button" onClick={() => { if (!open) void load(); setOpen(!open); }} aria-label={t.open} title={t.open} aria-expanded={open} aria-controls={id} data-testid="library-open" className={buttonClass}>
        <BookMarked aria-hidden />
      </button>
      {open && (
        <div ref={panel} id={id} role="dialog" aria-label={t.title} data-testid="library" className="pointer-events-auto absolute left-0 top-11 z-[500] flex max-h-[calc(100vh-120px)] w-[320px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-2xl border border-border bg-surface/95 text-ink shadow-md backdrop-blur">
          <div className="flex items-center justify-between px-4 pb-2 pt-3">
            <h2 className="text-[13px] font-medium">{t.title}</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label={t.close} className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-ink [&_svg]:size-3.5"><X aria-hidden /></button>
          </div>
          <div className="overflow-y-auto px-4 pb-4">
            {selected.length > 0 && (
              <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
                <label className="sr-only" htmlFor={`${id}-name`}>{t.saveAs}</label>
                <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder={t.saveAs} maxLength={60} className="h-8 min-w-0 flex-1 rounded-full border border-border bg-surface px-3 text-[13px] outline-none focus-visible:border-accent" />
                <button type="submit" disabled={busy} aria-busy={busy} className="h-8 shrink-0 rounded-full bg-accent px-3 text-[13px] font-medium text-white disabled:opacity-60">{t.save}</button>
              </form>
            )}
            <p role="status" className="min-h-[1.25em] pb-2 text-[12px] text-muted">{note}</p>

            <h3 className="pb-2 text-[12px] font-medium text-muted">{t.yours}</h3>
            {mine !== null && mine.length === 0 && <p className="pb-3 text-[13px] text-ink-2">{t.none}</p>}
            <ul className="grid grid-cols-2 gap-2 pb-4">
              {(mine ?? []).map((m) => (
                <li key={m.id} className="group relative">
                  <button type="button" onClick={() => void placeMine(m)} className={`${tile} flex w-full flex-col items-center gap-1 p-2`}>
                    {m.preview
                      // eslint-disable-next-line @next/next/no-img-element -- an SVG preview as data: (never as markup); next/image adds nothing here
                      ? <img src={previewSrc(m.preview)} alt="" className="h-16 w-full object-contain" />
                      : <span aria-hidden className="h-16" />}
                    <span className="w-full truncate text-center text-[12px]">{m.name}</span>
                  </button>
                  <div className="absolute right-1 top-1 flex gap-0.5 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
                    {selected.length > 0 && <button type="button" onClick={() => void save(m)} aria-label={t.update(m.name)} title={t.update(m.name)} className="grid size-6 place-items-center rounded-full bg-surface text-[11px] text-muted shadow-sm hover:text-ink">↑</button>}
                    {m.version > 1 && <button type="button" onClick={() => void back(m)} aria-label={t.back(m.name)} title={t.back(m.name)} className="grid size-6 place-items-center rounded-full bg-surface text-muted shadow-sm hover:text-ink [&_svg]:size-3"><Undo2 aria-hidden /></button>}
                    <button type="button" onClick={() => void remove(m)} aria-label={t.remove(m.name)} title={t.remove(m.name)} className="grid size-6 place-items-center rounded-full bg-surface text-muted shadow-sm hover:text-ink [&_svg]:size-3"><X aria-hidden /></button>
                  </div>
                </li>
              ))}
            </ul>

            <h3 className="pb-2 text-[12px] font-medium text-muted">{t.starter[kind ?? "teacher"]}</h3>
            <ul className="flex flex-wrap gap-1.5">
              {starters.map((s) => (
                <li key={s.key}><button type="button" onClick={() => placeStarter(s)} className={`${tile} h-8 px-3 text-[12.5px]`}>{s.title}</button></li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
