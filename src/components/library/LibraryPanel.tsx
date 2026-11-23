"use client";
// Drag-drop library side panel (spec 4.6). Dropping creates the same `create` action the AI uses,
// through R's CanvasAdapter.createShape: one code path.
import { useMemo, useState, type DragEvent } from "react";
import type { ComponentRef, Subject } from "@contracts/types";
import { enG, fmt } from "@/i18n/en-g";
import { registry, searchComponents, thumbnailSvg } from "../../library/registry";
import { STICKERS, searchStickers } from "../../library/stickers";
import { libraryCreateAction, stickerRef } from "../../canvas/shapes/mapping";
import type { CanvasAdapterLike } from "../../canvas/adapterTypes";
import { newId } from "../../ai/log";

export const LIBRARY_MIME = "application/x-chalk-library";

export interface LibraryPanelProps {
  adapter: CanvasAdapterLike;
  subject?: Subject | null;
  /** Page point for "add at centre" (keyboard path). */
  centre: () => { x: number; y: number };
}

/** Call from the canvas container's onDrop. Returns true when it handled a library item. */
export function handleLibraryDrop(e: DragEvent, adapter: CanvasAdapterLike, screenToPage: (p: { x: number; y: number }) => { x: number; y: number }): boolean {
  const raw = e.dataTransfer.getData(LIBRARY_MIME);
  if (!raw) return false;
  let ref: ComponentRef;
  try { ref = JSON.parse(raw); } catch { return false; }
  if (!ref || typeof ref.component !== "string" || typeof ref.version !== "string") return false;
  e.preventDefault();
  adapter.createShape(libraryCreateAction({ component: ref.component, version: ref.version, params: ref.params ?? {} }, newId("shape")), { ghost: false, at: screenToPage({ x: e.clientX, y: e.clientY }) });
  return true;
}

export function LibraryPanel({ adapter, subject, centre }: LibraryPanelProps) {
  const [tab, setTab] = useState<"components" | "stickers">("components");
  const [q, setQ] = useState("");
  const components = useMemo(() => (q.trim() ? searchComponents(q, subject, null, 20).map((h) => h.definition) : registry.latestAll().map((c) => c.definition)), [q, subject]);
  const stickers = useMemo(() => (q.trim() ? searchStickers(q, subject, 20) : [...STICKERS]), [q, subject]);
  const items = tab === "components"
    ? components.map((d) => ({ key: d.id, name: d.title, ref: { component: d.id, version: d.version, params: {} } as ComponentRef, thumb: thumbnailSvg(d.id), img: null as string | null }))
    : stickers.map((s) => ({ key: s.id, name: s.label, ref: stickerRef(s.id), thumb: null, img: s.file }));
  const add = (ref: ComponentRef) => adapter.createShape(libraryCreateAction(ref, newId("shape")), { ghost: false, at: centre() });

  return (
    <aside aria-label={enG.library.title} className="flex h-full w-72 flex-col gap-2 border-l p-3" style={{ background: "var(--color-paper, #FCFBF7)", borderColor: "color-mix(in srgb, var(--color-muted, #6B6F7B) 30%, transparent)", color: "var(--color-ink, #1C1D22)" }}>
      <h2 className="font-[Space_Grotesk] text-base font-semibold">{enG.library.title}</h2>
      <div role="tablist" className="flex gap-1 text-sm">
        {(["components", "stickers"] as const).map((t) => (
          <button key={t} role="tab" type="button" aria-selected={tab === t} onClick={() => setTab(t)} className="flex-1 rounded-md px-2 py-1" style={tab === t ? { background: "var(--color-primary, #3B3FD8)", color: "#fff" } : undefined}>
            {t === "components" ? enG.library.tabComponents : enG.library.tabStickers}
          </button>
        ))}
      </div>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={enG.library.search} aria-label={enG.library.search} className="rounded-md border px-2 py-1 text-sm" style={{ borderColor: "var(--color-muted, #6B6F7B)", background: "transparent" }} />
      <p className="text-xs" style={{ color: "var(--color-muted, #6B6F7B)" }}>{enG.library.dragHint}</p>
      {items.length === 0 ? (
        <p role="status" className="py-6 text-center text-sm" style={{ color: "var(--color-muted, #6B6F7B)" }}>{enG.library.empty}</p>
      ) : (
        <ul className={tab === "components" ? "grid grid-cols-2 gap-2 overflow-y-auto" : "grid grid-cols-3 gap-2 overflow-y-auto"}>
          {items.map((it) => (
            <li key={it.key}>
              <button
                type="button"
                draggable
                onDragStart={(e) => { e.dataTransfer.setData(LIBRARY_MIME, JSON.stringify(it.ref)); e.dataTransfer.effectAllowed = "copy"; }}
                onClick={() => add(it.ref)}
                aria-label={fmt(enG.library.add, { name: it.name })}
                className="flex w-full flex-col items-center gap-1 rounded-lg border p-1 text-[11px] hover:shadow-sm focus-visible:outline-2"
                style={{ borderColor: "color-mix(in srgb, var(--color-muted, #6B6F7B) 35%, transparent)" }}
              >
                {it.img ? <img src={it.img} alt="" width={48} height={48} draggable={false} /> : <span aria-hidden className="block h-16 w-full [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: it.thumb ?? "" }} />}
                <span className="line-clamp-2 text-center">{it.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
