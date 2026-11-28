"use client";
// Setup, before the board (session-setup skill; one drop zone, Shashank's call 2026-11-28): no form. They drop or
// type anything about the talk (a deck, a PDF, notes, a zip, their website) and press Go. It is read in the browser,
// understood by the model in the background (lesson or product demo, its points, what to draw, their brand), and a
// piece that doesn't belong gets a warning first. Go always works: an analysis still running finishes on the board.
// What they want to check or change is one tap away, folded under the summary. A refresh keeps everything.
import { FileUp, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BRAND } from "@/config/brand";
import { addPieces, keep, loadBowl, openBoard, removePiece, saveBowl, setResult, toSend, warnings, type Bowl } from "@/setup/bowl";
import { newBudget } from "@/setup/unzip";
import { readFile, typedPieces, type Piece, type Refused } from "@/setup/drop";
import { pdfText } from "@/setup/pdf";
import type { Understood } from "@/setup/understand";
import { en } from "@/i18n/en";
import { Review } from "./Review";

const t = en.setup;
/** Old board links (/?pack=, /?clean) belong to the board: sent on with their query. */
const OLD_BOARD = /[?&](pack|clean)(=|&|$)/;
/** Typing settles this long before it is read again. */
const TYPED_MS = 1200;

/** Files as pieces (ZIPs opened, decks and PDFs read), sharing one decompression budget and file count. */
async function readFiles(files: File[]): Promise<{ pieces: Piece[]; refused: Refused[] }> {
  const budget = newBudget(), count = { n: 0 }, out = { pieces: [] as Piece[], refused: [] as Refused[] };
  for (const f of files) {
    const r = await readFile(f.name, new Uint8Array(await f.arrayBuffer()), pdfText, budget, 0, count);
    out.pieces.push(...r.pieces);
    out.refused.push(...r.refused);
  }
  return out;
}

/** A piece's name on its chip: a file's own name (not its path in a zip), a link's site. */
const kindLabel = (p: Piece) => (p.kind === "typed" ? t.typed : p.kind === "link" ? new URL(p.text).host : p.name.split("/").at(-1)!);

export function SetupPage() {
  const router = useRouter();
  const [old] = useState(() => OLD_BOARD.test(window.location.search));
  useEffect(() => { if (old) router.replace(`/board${window.location.search}`); }, [old, router]);
  const [b, setB] = useState<Bowl>(() => loadBowl(window.sessionStorage));
  useEffect(() => saveBowl(window.sessionStorage, b), [b]);
  const [typed, setTyped] = useState(() => b.pieces.filter((p) => p.kind === "typed").map((p) => p.text).join("\n"));
  const [reading, setReading] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [failed, setFailed] = useState<"" | "failed" | "no_ai">("");
  const [over, setOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const asked = useRef(0);
  const [stamp, setStamp] = useState(0); // bumps when the pieces change: the analysis runs again

  /** Asks for the analysis of what is in the bowl now; an answer to an older ask is dropped. */
  const understand = useCallback(async (bowl: Bowl) => {
    const n = ++asked.current, pieces = toSend(bowl);
    if (!pieces.length) { setThinking(false); return; }
    setThinking(true);
    setFailed("");
    const r = await fetch("/api/setup/understand", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pieces }) }).catch(() => null);
    const u = r?.ok ? ((await r.json().catch(() => null)) as Understood | null) : null;
    if (n !== asked.current) return;
    setThinking(false);
    if (u?.kind) setB((x) => setResult(x, u));
    else setFailed(r?.status === 503 ? "no_ai" : "failed");
  }, []);

  useEffect(() => {
    if (!stamp) return;
    const id = setTimeout(() => void understand(b), 50);
    return () => clearTimeout(id);
    // Only a change of the pieces starts it, not every change of the result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  // What they type becomes the "typed" piece (and its links), read once they pause.
  const pieces = b.pieces;
  useEffect(() => {
    const id = setTimeout(() => {
      const next = typedPieces(typed), now = pieces.filter((p) => p.kind === "typed" || p.kind === "link");
      if (next.map((p) => p.text).join("\n") === now.map((p) => p.text).join("\n")) return;
      setB((x) => ({ ...x, pieces: [...next, ...x.pieces.filter((p) => p.kind !== "typed" && p.kind !== "link")] }));
      setStamp((s) => s + 1);
    }, TYPED_MS);
    return () => clearTimeout(id);
  }, [typed, pieces]);

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setReading(files.length === 1 ? files[0]!.name : `${files.length} files`);
    const r = await readFiles(files).catch(() => ({ pieces: [], refused: files.map((f) => ({ name: f.name, why: "unreadable" as const })) }));
    setReading(null);
    setB((x) => addPieces(x, r.pieces, r.refused));
    if (r.pieces.length) setStamp((s) => s + 1);
  };
  const remove = (p: Piece) => {
    if (p.kind === "typed") setTyped("");
    setB((x) => removePiece(x, p.id));
    setStamp((s) => s + 1);
  };
  const go = () => router.push(openBoard(window.sessionStorage, window.localStorage, b, thinking));

  if (old) return null;
  const u = b.result, warn = warnings(b)[0];
  const files = b.pieces.filter((p) => p.kind !== "typed");
  const line = reading ? t.reading(reading) : thinking ? t.thinking : failed === "no_ai" ? t.noAi : failed ? t.failed
    : u?.kind === "lesson" && u.lesson ? t.lessonLine(u.title, u.lesson.roadmap.items.length, u.lesson.notes?.things.length ?? 0)
    : u?.kind === "demo" && u.demo ? t.demoLine(u.title, u.demo.pack.system?.parts.length ?? 0) : t.dropHint;

  return (
    <main id="main" className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-5 px-4 py-10 text-ink sm:py-16">
      <header className="flex flex-col gap-3">
        <p className="flex items-center gap-2 text-sm text-muted">
          <span aria-hidden className="grid size-7 place-items-center rounded-full bg-primary-solid font-display text-[13px] font-semibold text-on-primary">{BRAND.name[0]}</span>
          {BRAND.name}
        </p>
        <h1 className="font-display text-2xl font-semibold sm:text-3xl">{t.title}</h1>
      </header>

      <div
        data-testid="drop-zone"
        data-over={over || undefined}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
        onDrop={(e) => { e.preventDefault(); setOver(false); const fs = [...e.dataTransfer.files]; if (fs.length) void addFiles(fs); else { const text = e.dataTransfer.getData("text"); if (text) setTyped((x) => `${x}\n${text}`.trim()); } }}
        className="relative flex flex-col gap-3 rounded-3xl border-2 border-dashed border-border bg-surface p-4 motion-safe:transition-colors motion-safe:duration-150 focus-within:border-primary data-[over]:border-primary data-[over]:bg-surface-2 sm:p-5"
      >
        <textarea
          aria-label={t.yourTalk}
          data-testid="drop-text"
          value={typed}
          onChange={(e) => setTyped(e.target.value.slice(0, 12_000))}
          placeholder={t.drop}
          rows={5}
          className="min-h-32 w-full resize-y bg-transparent text-base text-ink outline-none placeholder:text-muted"
        />
        {over && <p aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center rounded-3xl text-sm font-medium text-primary">{t.dropHere}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => fileInput.current?.click()} data-testid="drop-add"
            className="inline-flex h-9 items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-medium text-ink motion-safe:transition-colors motion-safe:duration-150 hover:bg-surface-2 [&_svg]:size-4">
            <FileUp aria-hidden />{t.addFiles}
          </button>
          <input ref={fileInput} type="file" multiple hidden data-testid="drop-files" accept=".pptx,.docx,.pdf,.txt,.md,.markdown,.csv,.json,.html,.htm,.svg,.zip,.ppt,.doc,.key"
            onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
          {files.length > 0 && (
            <ul aria-label={t.yourTalk} data-testid="drop-pieces" className="contents">
              {files.map((p) => (
                <li key={p.id} className="inline-flex h-9 max-w-full items-center gap-1 rounded-full bg-surface-2 pl-3 pr-1 text-sm text-ink">
                  <span className="min-w-0 truncate">{kindLabel(p)}</span>
                  <button type="button" onClick={() => remove(p)} aria-label={t.remove(kindLabel(p))} className="grid size-7 shrink-0 place-items-center rounded-full text-muted hover:bg-surface hover:text-ink [&_svg]:size-3.5"><X aria-hidden /></button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <p role="status" aria-live="polite" data-testid="drop-status" className={`text-sm ${failed === "failed" ? "text-danger" : u && !thinking && !reading ? "font-medium text-ink" : "text-muted"}`}>
          {line}
          {failed === "failed" && <button type="button" onClick={() => void understand(b)} data-testid="drop-retry" className="ml-2 font-medium text-ink underline underline-offset-2">{t.retry}</button>}
        </p>
        {b.refused.length > 0 && (
          <ul data-testid="drop-refused" className="text-sm text-muted">
            {b.refused.map((r) => <li key={r.name}>{t.refused(r.name.split("/").at(-1)!, t.refusedWhy[r.why] ?? r.why)}</li>)}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <button type="button" onClick={go} data-testid="setup-open"
          className="inline-flex h-12 w-full items-center justify-center rounded-full bg-primary-solid px-10 text-base font-semibold text-on-primary motion-safe:transition-colors motion-safe:duration-150 hover:bg-primary-solid-hover sm:w-auto">
          {t.go}
        </button>
        <p className="text-sm text-muted">{t.goHint}</p>
      </div>

      {u && <Review bowl={b} setBowl={setB} />}

      {warn && (
        <div role="alertdialog" aria-modal="true" aria-labelledby="warn-title" aria-describedby="warn-text" data-testid="drop-warning"
          onKeyDown={(e) => { if (e.key === "Escape") setB((x) => keep(x, warn.name)); }}
          className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-[2px]">
          <div className="flex w-full max-w-md flex-col gap-3 rounded-2xl border border-border bg-surface p-5 shadow-lg">
            <h2 id="warn-title" className="text-base font-semibold">{t.warnTitle}</h2>
            <p id="warn-text" className="text-sm text-ink">{u?.kind === "demo" ? t.warnDemo(warn.name.split("/").at(-1)!, warn.why) : t.warn(warn.name.split("/").at(-1)!, warn.why)}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" autoFocus onClick={() => { setB((x) => removePiece(x, warn.id)); setStamp((s) => s + 1); }} data-testid="warn-leave"
                className="inline-flex h-10 items-center rounded-full bg-primary-solid px-5 text-sm font-semibold text-on-primary hover:bg-primary-solid-hover">{t.leaveOut}</button>
              <button type="button" onClick={() => setB((x) => keep(x, warn.name))} data-testid="warn-keep"
                className="inline-flex h-10 items-center rounded-full border border-border bg-surface px-5 text-sm font-medium text-ink hover:bg-surface-2">{t.keepIt}</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
