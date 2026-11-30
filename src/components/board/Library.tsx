"use client";
// The board's library (opened from the lesson strip): drawings you saved from the board ("Yours", kept in your
// account, each with its earlier versions), and a starter set for what you use Chalkify for, each shown as the drawing
// itself. Drag one onto the board to place it where you drop it (Enter places it in the middle, for the keyboard). A
// placed starter's words are fixed on the board itself: double-click it (CanvasWords). With drawings selected, save them.
import { BookMarked, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createShapeId, useEditor, useValue, type TLContent, type TLShapePartial } from "tldraw";
import { LibraryApi, newComponentId, previewSrc, starterGroups, type Content, type Kind, type Mine, type Starter } from "@/account/library";
import { resolveComponent } from "@/board/catalog";
import { buildShape } from "@/board/tldrawPort";
import { renderDoodle } from "@/library/doodles";
import { registry } from "@/library/registry";
import type { Item } from "@/board/types";
import { useMe } from "@/components/account/Me";
import { en } from "@/i18n/en";
import { CanvasWords } from "./CanvasWords";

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

/** Drag payloads: a starter's key, or the id of one of yours. */
const DRAG_STARTER = "application/x-chalkify-starter", DRAG_MINE = "application/x-chalkify-mine";

/**
 * A starter as a still picture for its tile: the drawing itself, first boil frame, without part labels (they would be
 * too small to read at tile size). Our own renderers' output, never user content. Null: nothing to show.
 */
export function starterArt(s: Starter): string | null {
  try {
    if (s.kind === "doodle") {
      const d = renderDoodle(s.doodle, { seed: "tile", variant: 0, labels: false });
      return d ? `<svg viewBox="0 0 ${d.w} ${d.h}">${d.svg}</svg>` : null;
    }
    if (s.kind === "component") {
      const ref = resolveComponent(s.component, {}), c = ref && registry.get(ref.component, ref.version);
      if (!c || !ref) return null;
      const { w, h } = c.definition.bbox;
      return `<svg viewBox="0 0 ${w} ${h}">${c.render(ref.params).map((x) => x.svg).join("")}</svg>`;
    }
    const svg = buildShape(starterItem(s)!, "tile")?.props.svg;
    return typeof svg === "string" ? svg : null;
  } catch {
    return null;
  }
}

export function Library({ buttonClass }: { buttonClass: string }) {
  const editor = useEditor();
  const me = useMe();
  const api = useMemo(() => (me ? new LibraryApi(me.id) : null), [me]);
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [kinds, setKinds] = useState<Kind[]>([]);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const selected = useValue("selected", () => editor.getSelectedShapeIds(), [editor]);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  const load = useCallback(async () => {
    if (!api) return;
    const [list, who] = await Promise.all([api.list().catch(() => [] as Mine[]), fetch("/api/me").then((r) => r.json(), () => null) as Promise<{ user?: { kinds?: Kind[] } } | null>]);
    setMine(list);
    setKinds(who?.user?.kinds ?? []);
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

  /** Places a starter with its middle at `at` (page coordinates), selected, ready for its words to be fixed. */
  const placeStarter = (s: Starter, at = centre()) => {
    const item = starterItem(s);
    const sid = createShapeId();
    const b = item && buildShape(item, sid);
    if (!b) return setNote(t.errors.failed);
    const meta = { origin: "teacher", starter: s.key, title: s.title, seed: sid, base_w: b.w, base_h: b.h, ...(s.kind === "doodle" ? { doodle: s.doodle } : {}), ...(b.source ? { source: b.source } : {}) };
    editor.run(() => {
      editor.createShape({ id: sid, type: b.type, x: at.x - b.w / 2, y: at.y - b.h / 2, props: b.props, meta } as unknown as TLShapePartial);
      editor.select(sid);
    });
    setNote(t.placed(s.title));
  };

  const placeMine = async (m: Mine, at = centre()) => {
    if (!api) return;
    try {
      const got = await api.get(m.id);
      editor.putContentOntoCurrentPage(got.content as unknown as TLContent, { point: at, select: true });
      setNote(t.placed(m.name));
    } catch {
      setNote(t.errors.failed);
    }
  };

  // Dropped on the board: placed where it was let go. Caught before tldraw, which would read the drop as pasted text.
  const placeRef = useRef({ placeStarter, placeMine, starters: [] as Starter[], mine: [] as Mine[] });
  useEffect(() => {
    const box = editor.getContainer();
    const ours = (e: DragEvent) => !!e.dataTransfer && [DRAG_STARTER, DRAG_MINE].some((x) => e.dataTransfer!.types.includes(x));
    const over = (e: DragEvent) => { if (!ours(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer!.dropEffect = "copy"; };
    const drop = (e: DragEvent) => {
      if (!ours(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const at = editor.screenToPage({ x: e.clientX, y: e.clientY }), r = placeRef.current;
      const key = e.dataTransfer!.getData(DRAG_STARTER), id = e.dataTransfer!.getData(DRAG_MINE);
      const s = key && r.starters.find((x) => x.key === key), m = id && r.mine.find((x) => x.id === id);
      if (s) r.placeStarter(s, at);
      else if (m) void r.placeMine(m, at);
    };
    box.addEventListener("dragover", over, true);
    box.addEventListener("drop", drop, true);
    return () => { box.removeEventListener("dragover", over, true); box.removeEventListener("drop", drop, true); };
  }, [editor]);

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

  const groups = useMemo(() => starterGroups(kinds), [kinds]);
  const starters = useMemo(() => groups.flatMap((g) => g.starters), [groups]);
  // eslint-disable-next-line react-hooks/refs -- the drop listener reads the latest list and actions when it fires, not during render
  placeRef.current = { placeStarter, placeMine, starters, mine: mine ?? [] };
  const drag = (e: React.DragEvent<HTMLElement>, type: string, value: string) => {
    e.dataTransfer.setData(type, value);
    e.dataTransfer.effectAllowed = "copy";
    const art = e.currentTarget.querySelector<HTMLElement>("[data-art]");
    if (art) e.dataTransfer.setDragImage(art, art.offsetWidth / 2, art.offsetHeight / 2);
  };
  const arts = useMemo(() => new Map(starters.map((s) => [s.key, starterArt(s)])), [starters]);
  const tile = "lib-tile";

  return (
    <>
      <CanvasWords onNote={setNote} />
      <button ref={button} type="button" onClick={() => { if (!open) void load(); setOpen(!open); }} aria-label={t.open} title={t.open} aria-expanded={open} aria-controls={id} data-testid="library-open" className={buttonClass}>
        <BookMarked aria-hidden />
      </button>
      {open && (
        <div ref={panel} id={id} role="dialog" aria-label={t.title} data-testid="library" className="pointer-events-auto absolute left-0 top-11 z-[500] flex max-h-[calc(100vh-120px)] w-[372px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-2xl border border-border bg-surface/95 text-ink shadow-md backdrop-blur">
          <div className="flex items-center justify-between px-4 pb-1 pt-3">
            <h2 className="text-[13px] font-medium">{t.title}</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label={t.close} className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-ink [&_svg]:size-3.5"><X aria-hidden /></button>
          </div>
          <div className="overflow-y-auto px-4 pb-4">
            {selected.length > 0 && (
              <form className="mb-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
                <label className="sr-only" htmlFor={`${id}-name`}>{t.saveAs}</label>
                <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder={t.saveAs} maxLength={60} className="h-8 min-w-0 flex-1 rounded-full border border-border bg-surface px-3 text-[13px] outline-none focus-visible:border-primary" />
                <button type="submit" disabled={busy} aria-busy={busy} className="h-8 shrink-0 rounded-full bg-ink px-3 text-[13px] font-medium text-paper disabled:opacity-60">{t.save}</button>
              </form>
            )}
            <p role="status" className="min-h-[1.25em] pb-2 text-[12px] text-muted">{note || t.drag}</p>

            <h3 className="pb-2 text-[12px] font-medium text-muted">{t.yours}</h3>
            {mine !== null && mine.length === 0 && <p className="pb-3 text-[13px] text-ink-2">{t.none}</p>}
            <ul className="grid grid-cols-3 gap-2 pb-4">
              {(mine ?? []).map((m) => (
                <li key={m.id} className="group relative">
                  <button type="button" draggable onDragStart={(e) => drag(e, DRAG_MINE, m.id)} onClick={() => void placeMine(m)} className={tile}>
                    {m.preview
                      // eslint-disable-next-line @next/next/no-img-element -- an SVG preview as data: (never as markup); next/image adds nothing here
                      ? <img data-art src={previewSrc(m.preview)} alt="" draggable={false} className="lib-art object-contain" />
                      : <span data-art aria-hidden className="lib-art" />}
                    <span className="lib-name">{m.name}</span>
                  </button>
                  <div className="absolute right-1 top-1 flex gap-0.5 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
                    {selected.length > 0 && <button type="button" onClick={() => void save(m)} aria-label={t.update(m.name)} title={t.update(m.name)} className="grid size-6 place-items-center rounded-full bg-surface text-[11px] text-muted shadow-sm hover:text-ink">↑</button>}
                    {m.version > 1 && <button type="button" onClick={() => void back(m)} aria-label={t.back(m.name)} title={t.back(m.name)} className="grid size-6 place-items-center rounded-full bg-surface text-muted shadow-sm hover:text-ink [&_svg]:size-3"><Undo2 aria-hidden /></button>}
                    <button type="button" onClick={() => void remove(m)} aria-label={t.remove(m.name)} title={t.remove(m.name)} className="grid size-6 place-items-center rounded-full bg-surface text-muted shadow-sm hover:text-ink [&_svg]:size-3"><X aria-hidden /></button>
                  </div>
                </li>
              ))}
            </ul>

            <div data-testid="library-starters" className="flex flex-col gap-4">
              {groups.map((g) => (
                <section key={g.kind} aria-labelledby={`${id}-${g.kind}`}>
                  <h3 id={`${id}-${g.kind}`} className="pb-2 text-[12px] font-medium text-muted">{t.starter[g.kind]}</h3>
                  <ul className="grid grid-cols-3 gap-2">
                    {g.starters.map((s) => (
                      <li key={s.key}>
                        <button type="button" draggable onDragStart={(e) => drag(e, DRAG_STARTER, s.key)} onClick={() => placeStarter(s)} title={s.title} className={tile}>
                          {/* Our own renderer's drawing (never user content), shown as the thing itself. */}
                          <span data-art aria-hidden className="lib-art" dangerouslySetInnerHTML={{ __html: arts.get(s.key) ?? "" }} />
                          <span className="lib-name">{s.title}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
