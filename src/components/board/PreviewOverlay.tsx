"use client";
// Dashed outline where an unsure drawing would go, with its name and Add / Skip. Local only, never on the board.
import { useEditor, useValue } from "tldraw";
import { SESSION, type Preview } from "@/board/session";
import { en } from "@/i18n/en";
import { Kbd } from "@/components/ui";

const LABEL_H = 48;
const LABEL_MIN_TOP = 72; // below the mic pill

export function PreviewOverlay({ preview, onAdd, onSkip }: { preview: Preview | null; onAdd(): void; onSkip(): void }) {
  const editor = useEditor();
  useValue("camera", () => editor.getCamera(), [editor]); // follow pan and zoom
  if (!preview) return null;
  const tl = editor.pageToViewport({ x: preview.at.x, y: preview.at.y });
  const z = editor.getZoomLevel();
  // The label sits just above the outline, but never off screen (top edge, under the mic pill, or the left edge).
  const labelTop = Math.max(LABEL_MIN_TOP, tl.y - LABEL_H) - tl.y;
  const labelLeft = Math.max(8, tl.x) - tl.x;
  return (
    <div className="pointer-events-none absolute inset-0 z-[300]" data-testid="preview">
      <div className="absolute rounded-xl border-2 border-dashed border-accent bg-accent/10" style={{ left: tl.x, top: tl.y, width: preview.at.w * z, height: preview.at.h * z }}>
        <div style={{ top: labelTop, left: labelLeft }} className="pointer-events-auto absolute flex max-w-[min(90vw,520px)] items-center gap-2 rounded-full border border-border bg-surface py-1 pl-3 pr-1 text-[13px] shadow-md">
          <span className="min-w-0 truncate font-medium text-ink" data-testid="preview-title">{preview.title}</span>
          <button type="button" onClick={onAdd} className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-primary-solid px-2.5 text-xs font-medium text-on-primary hover:bg-primary-solid-hover" aria-label={en.board.preview.addLabel}>
            <Kbd className="border-white/30! bg-white/15! text-on-primary!">Tab</Kbd>{en.board.preview.add}
          </button>
          <button type="button" onClick={onSkip} className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-ink-2 hover:bg-surface-2" aria-label={en.board.preview.skipLabel}>
            <Kbd>Esc</Kbd>{en.board.preview.skip}
          </button>
          {/* Keyed by preview so pan/zoom re-renders never restart the countdown; a new preview starts a full one. */}
          <span key={preview.expiresAt} aria-hidden className="absolute inset-x-3 -bottom-px h-0.5 origin-left rounded-full bg-accent" style={{ animation: `chalk-preview-timer ${SESSION.previewMs}ms linear forwards` }} />
        </div>
      </div>
      <style>{"@keyframes chalk-preview-timer{from{transform:scaleX(1)}to{transform:scaleX(0)}}@media (prefers-reduced-motion: reduce){[data-testid=preview] *{animation:none!important}}"}</style>
    </div>
  );
}
