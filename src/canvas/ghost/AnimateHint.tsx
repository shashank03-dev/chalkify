"use client";
// A7: optional, dismissible "animate?" hint on static diagrams with steps. Never animates by itself.
import { enG } from "@/i18n/en-g";

export function AnimateHint({ show, onDismiss }: { show: boolean; onDismiss: () => void }) {
  if (!show) return null;
  return (
    <div role="note" className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs" style={{ borderColor: "var(--color-accent, #FFB020)", background: "var(--color-paper, #FCFBF7)", color: "var(--color-ink, #1C1D22)" }}>
      <span><b>{enG.ghost.animateHint}</b> {enG.ghost.animateHintBody}</span>
      <button type="button" onClick={onDismiss} aria-label={enG.ghost.animateHintDismiss} className="rounded-full px-1 leading-none" style={{ color: "var(--color-muted, #6B6F7B)" }}>×</button>
    </div>
  );
}
