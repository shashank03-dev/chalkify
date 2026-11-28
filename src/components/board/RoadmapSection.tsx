"use client";
// The roadmap, as a printed agenda (roadmap skill UI rules): a plain list read at a glance. States by weight and one
// mark, never by colour alone: todo is muted; now is ink, medium, with a short bar in the brand accent; done is ink
// with a small check. Over 8 rows the done ones fold into "3 covered". No pills, no green, no progress bar, nothing
// that loops; a state change cross-fades in 150 ms, nothing moves under reduced motion. Changes are announced
// politely, at most once every 10 s.
import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { clockOf, panelView, type Roadmap, type RoadmapItem } from "@/board/roadmap";
import { en } from "@/i18n/en";

const t = en.board.roadmap;
const ANNOUNCE_MS = 10_000;

function Row({ item, start }: { item: RoadmapItem; start?: number }) {
  const time = item.state === "todo" ? "" : clockOf(item.startedAt, start);
  return (
    <li
      aria-label={t.row[item.state](item.title)}
      aria-current={item.state === "now" ? "step" : undefined}
      data-state={item.state}
      className="relative grid h-8 grid-cols-[16px_1fr_auto] items-center gap-2 pl-4 pr-4 text-sm"
    >
      {item.state === "now" && <span aria-hidden className="absolute left-0 top-1.5 h-5 w-[3px] rounded-r-full bg-primary-solid" />}
      <span aria-hidden className="grid place-items-center text-ink">{item.state === "done" && <Check size={14} strokeWidth={2.25} />}</span>
      <span className={"truncate motion-safe:transition-colors motion-safe:duration-150 " + (item.state === "todo" ? "text-muted" : item.state === "now" ? "font-medium text-ink" : "text-ink")}>{item.title}</span>
      <span aria-hidden className="text-right tabular-nums text-muted">{time}</span>
    </li>
  );
}

export function RoadmapSection({ roadmap, now }: { roadmap: Roadmap; now: number }) {
  const v = panelView(roadmap);
  const current = roadmap.items.find((i) => i.state === "now");
  const [said, setSaid] = useState("");
  const last = useRef(-Infinity);
  // Polite and rare: the newest "now", at most once every 10 s (a quick run of changes says only the last one).
  useEffect(() => {
    if (!current) return;
    const text = t.announce(current.title);
    const wait = Math.max(0, last.current + ANNOUNCE_MS - Date.now());
    const timer = setTimeout(() => {
      last.current = Date.now();
      setSaid(text);
    }, wait);
    return () => clearTimeout(timer);
  }, [current?.id, current?.title]); // eslint-disable-line react-hooks/exhaustive-deps

  const minutes = roadmap.plannedMin && roadmap.startedAt !== undefined ? t.minutes(Math.max(0, Math.floor((now - roadmap.startedAt) / 60_000)), roadmap.plannedMin) : "";
  if (!roadmap.items.length) return <p data-testid="roadmap-empty" className="px-4 pb-4 pt-1 text-[13px] text-muted">{t.empty}</p>;
  return (
    <div data-testid="roadmap" className="pb-2">
      {minutes && <p className="px-4 pb-1 text-[13px] tabular-nums text-muted">{minutes}</p>}
      {v.folded > 0 && <p data-testid="roadmap-folded" className="flex h-8 items-center gap-2 px-4 text-[13px] text-muted"><Check aria-hidden size={14} />{t.covered(v.folded)}</p>}
      <ol aria-label={t.list}>{v.planned.map((i) => <Row key={i.id} item={i} start={roadmap.startedAt} />)}</ol>
      {v.added.length > 0 && (
        <>
          <p className="mx-4 mt-1 flex h-7 items-center border-t border-border text-[13px] text-muted">{t.added}</p>
          <ol aria-label={t.added}>{v.added.map((i) => <Row key={i.id} item={i} start={roadmap.startedAt} />)}</ol>
        </>
      )}
      <p aria-live="polite" className="sr-only" data-testid="roadmap-live">{said}</p>
    </div>
  );
}
