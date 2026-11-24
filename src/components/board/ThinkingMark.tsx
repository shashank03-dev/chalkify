"use client";
// A small pen scribble where the next drawing will start, shown while the model decides. Instant feedback at the
// end of a sentence, before the answer arrives. Local only, never on the board; stepped like the rest (stop motion).
import { useEditor, useValue } from "tldraw";

export function ThinkingMark({ at }: { at: { x: number; y: number } | null }) {
  const editor = useEditor();
  useValue("camera", () => editor.getCamera(), [editor]); // follow pan and zoom
  if (!at) return null;
  const p = editor.pageToViewport(at);
  return (
    <div aria-hidden data-testid="thinking-mark" className="pointer-events-none absolute z-[300] text-accent" style={{ left: p.x, top: p.y }}>
      <svg width="56" height="28" viewBox="0 0 56 28" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path className="chalk-think" pathLength={1} d="M4 18 C 9 6, 14 26, 19 14 S 29 6, 33 16 S 43 24, 48 10" />
      </svg>
      <style>{".chalk-think{stroke-dasharray:1;animation:chalk-think 1.2s steps(6) infinite}@keyframes chalk-think{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}@media (prefers-reduced-motion: reduce){.chalk-think{animation:none;stroke-dashoffset:0}}"}</style>
    </div>
  );
}
