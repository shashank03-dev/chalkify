"use client";
// Sharing a talk from home: says plainly what a link shows and to whom, makes it on request, copies it, stops it.
// Stopping kills the link for good; sharing again makes a new one.
import { Check, Copy, Link2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { en } from "@/i18n/en";

const t = en.share;
const api = (talk: string) => `/api/shares/${encodeURIComponent(talk)}`;

export function ShareDialog({ talk, title, onClose }: { talk: string; title: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
    let live = true;
    void fetch(api(talk)).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((b: { token: string | null }) => { if (live) setToken(b.token); }, () => { if (live) { setToken(null); setNote(t.failed); } });
    return () => { live = false; };
  }, [talk]);

  const link = token ? `${location.origin}/s/${token}` : "";
  const ask = async (method: "POST" | "DELETE") => {
    setBusy(true);
    setNote("");
    const r = await fetch(api(talk), { method }).then((x) => (x.ok ? x.json() : null), () => null) as { token: string | null } | null;
    setBusy(false);
    if (!r) { setNote(t.failed); return; }
    setToken(r.token);
    setCopied(false);
    if (method === "DELETE") setNote(t.stopped);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); } catch { input.current?.select(); document.execCommand?.("copy"); }
    setCopied(true);
  };

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="share-title" data-testid="share-dialog" className="dash-dialog">
      <div className="px-6 pb-6 pt-5">
        <h2 id="share-title" className="text-[17px] font-medium text-s-ink">{t.dialog(title)}</h2>
        <p className="mt-2 text-[14px] leading-[1.5] text-s-muted">{t.explain}</p>
        {token === undefined ? null : token ? (
          <div className="mt-5 flex flex-col gap-3">
            <label className="sr-only" htmlFor="share-link">{t.linkLabel}</label>
            <div className="flex gap-2">
              <input ref={input} id="share-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} data-testid="share-link" className="h-11 min-w-0 flex-1 rounded-2xl border border-s-line bg-s-bg px-3 text-[14px] text-s-ink" />
              <button type="button" onClick={() => void copy()} className="s-key">{copied ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}{copied ? t.copied : t.copy}</button>
            </div>
            <button type="button" onClick={() => void ask("DELETE")} disabled={busy} className="self-start text-[14px] text-s-red underline-offset-4 hover:underline disabled:opacity-50">{t.stop}</button>
          </div>
        ) : (
          <button type="button" onClick={() => void ask("POST")} disabled={busy} aria-busy={busy} className="s-key mt-5"><Link2 aria-hidden className="size-4" />{busy ? t.making : t.make}</button>
        )}
        <p role="status" className="mt-3 min-h-[1.25em] text-[13px] text-s-muted">{note}</p>
        <div className="mt-2 flex justify-end">
          <button type="button" onClick={() => dialog.current?.close()} className="h-9 rounded-2xl px-3 text-[14px] text-s-muted hover:text-s-ink">{t.close}</button>
        </div>
      </div>
    </dialog>
  );
}
