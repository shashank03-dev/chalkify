"use client";
// The only control on the board: start/stop listening, one status line, and short notices.
import { Mic, RotateCcw, Square } from "lucide-react";
import type { MicState, StatusKey } from "@/board/listener";
import { en } from "@/i18n/en";

const TONE: Record<StatusKey, "ok" | "busy" | "bad" | "idle"> = {
  off: "idle", starting: "busy", connecting: "busy", listening: "ok", sleeping: "ok", thinking: "busy",
  micBlocked: "bad", noMic: "bad", micError: "bad", asrDown: "bad",
};
const DOT = { ok: "bg-success", busy: "bg-primary", bad: "bg-danger", idle: "bg-muted" } as const;

export interface MicPillProps {
  mic: MicState;
  status: StatusKey;
  notice: string | null;
  onStart(): void;
  onStop(): void;
}

export function MicPill({ mic, status, notice, onStart, onStop }: MicPillProps) {
  const live = mic === "on" || mic === "starting";
  const tone = TONE[status];
  const failed = tone === "bad";
  return (
    <div className="pointer-events-auto flex max-w-[calc(100vw-32px)] items-center gap-2 rounded-full border border-border bg-surface/95 py-1.5 pl-1.5 pr-4 shadow-md backdrop-blur" data-testid="mic-pill">
      <button
        type="button"
        onClick={live && !failed ? onStop : onStart}
        aria-pressed={live && !failed}
        data-testid="mic-toggle"
        className={
          "inline-flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 text-[13px] font-medium transition-colors [&_svg]:size-4 " +
          (live && !failed ? "bg-danger-soft text-danger hover:bg-danger/15" : "bg-primary-solid text-on-primary hover:bg-primary-solid-hover")
        }
      >
        {failed ? <RotateCcw aria-hidden /> : live ? <Square aria-hidden fill="currentColor" /> : <Mic aria-hidden />}
        {failed ? en.board.retry : live ? en.board.stop : en.board.start}
      </button>
      <span aria-hidden className={`size-2 shrink-0 rounded-full ${DOT[tone]} ${status === "listening" ? "animate-pulse" : ""}`} />
      <p role="status" aria-live="polite" data-testid="mic-status" data-status={status} className={"min-w-0 truncate text-[13px] " + (failed ? "text-danger" : "text-ink-2")}>
        {notice ?? en.board.status[status]}
      </p>
      {live && !failed && !notice && <span className="hidden shrink-0 text-xs text-muted md:inline">· {en.board.keysHint}</span>}
    </div>
  );
}
