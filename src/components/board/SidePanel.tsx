"use client";
// The right-hand panel of a lesson board (spec section 5): a container for sections, so the component library and
// more can join it later; this build ships one, the roadmap. Collapses to a thin tab on the right edge, remembered
// per browser. The page leaves it out in demos and in ?clean.
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { en } from "@/i18n/en";

const t = en.board.panel;
export const PANEL_KEY = "chalkify:panel";
export const PANEL_W = 264;

/** Open unless the teacher closed it; on a phone-width screen it starts closed until they open it. */
function initialOpen(): boolean {
  try {
    const saved = localStorage.getItem(PANEL_KEY);
    if (saved) return saved === "open";
  } catch {
    // no storage: the default
  }
  return window.matchMedia?.("(min-width: 640px)").matches ?? true;
}

export interface Section { id: string; title: string; body: ReactNode }

export function SidePanel({ sections }: { sections: Section[] }) {
  const [open, setOpen] = useState(initialOpen);
  useEffect(() => {
    try {
      localStorage.setItem(PANEL_KEY, open ? "open" : "closed");
    } catch {
      // storage blocked: it just isn't remembered
    }
  }, [open]);

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t.show}
        aria-expanded={false}
        aria-controls="side-panel"
        data-testid="panel-tab"
        className="pointer-events-auto absolute right-0 top-14 z-[400] grid h-16 w-6 place-items-center rounded-l-lg border border-r-0 border-border bg-surface/95 text-muted shadow-sm backdrop-blur motion-safe:transition-colors motion-safe:duration-150 hover:text-ink [&_svg]:size-3.5"
      >
        <ChevronLeft aria-hidden />
      </button>
    );

  return (
    <aside
      id="side-panel"
      aria-label={t.label}
      data-testid="side-panel"
      style={{ width: PANEL_W }}
      className="pointer-events-auto absolute right-2 top-2 z-[400] flex max-h-[calc(100vh-16px)] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-2xl border border-border bg-surface/95 shadow-md backdrop-blur"
    >
      {sections.map((s, i) => (
        <section key={s.id} aria-labelledby={`panel-${s.id}`} className={i ? "border-t border-border" : ""}>
          <div className="flex h-10 items-center gap-2 pl-4 pr-1.5">
            <h2 id={`panel-${s.id}`} className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{s.title}</h2>
            {i === 0 && (
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t.hide}
                aria-expanded
                aria-controls="side-panel"
                data-testid="panel-hide"
                className="grid size-7 shrink-0 place-items-center rounded-full text-muted motion-safe:transition-colors motion-safe:duration-150 hover:bg-surface-2 hover:text-ink [&_svg]:size-3.5"
              >
                <ChevronRight aria-hidden />
              </button>
            )}
          </div>
          {s.body}
        </section>
      ))}
    </aside>
  );
}
