"use client";
import { useEffect, useRef } from "react";
import { HOTKEYS } from "@/config/hotkeys";
import { en } from "@/i18n/en";
import { keyLabel } from "./keymap";

export function Cheatsheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="cheatsheet-title"
      className="m-auto w-[min(92vw,520px)] rounded-2xl border border-border bg-surface p-6 text-ink shadow-xl backdrop:bg-black/40"
    >
      <h2 id="cheatsheet-title" className="mb-4 text-lg font-semibold">{en.hotkeys.title}</h2>
      <table className="w-full text-sm">
        <tbody>
          {HOTKEYS.map((h) => (
            <tr key={h.action} className="border-t border-border first:border-t-0">
              <td className="py-2 pr-4">{h.label}</td>
              <td className="py-2 text-right">
                {(h.action === "pickAlternative" ? ["1", "9"] : h.keys).map((k, i, arr) => (
                  <span key={k}>
                    <kbd className="rounded-md border border-border bg-paper px-1.5 py-0.5 font-mono text-xs">{keyLabel(k, en.hotkeys.keyNames)}</kbd>
                    {i < arr.length - 1 && <span className="px-1 text-muted">{h.action === "pickAlternative" ? "–" : "/"}</span>}
                  </span>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-4 text-xs text-muted">{en.hotkeys.clickerNote}</p>
      <form method="dialog" className="mt-4 text-right">
        <button className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white">{en.hotkeys.close}</button>
      </form>
    </dialog>
  );
}
