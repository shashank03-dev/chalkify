"use client";
// /replay/[id]: timeline scrubber over transcript segments and AI board ops (4.10), with PDF export.
import { useState } from "react";
import type { TranscriptSegment } from "@contracts/types";
import { ReplayPage } from "@/components/pages/ReplayPage";
import { renderComponentSvg } from "@/library";
import { downloadPdf, exportBoardPdf } from "@/export/pdf";
import { loadReplay, type ReplayLog } from "@/replay/log";
import type { ReplayState } from "@/replay/timeline";
import { BRAND } from "@/config/brand";
import { enG } from "@/i18n/en-g";
import { en } from "@/i18n/en";

const CELL = { w: 360, h: 260, gap: 24, cols: 3 };

/** Board at a moment of the replay as one SVG: each live AI shape in reading order. Final static state per shape. */
export function replayBoardSvg(state: ReplayState): string {
  const items = [...state.shapes.values()].filter((s) => s.create);
  const rows = Math.max(1, Math.ceil(items.length / CELL.cols));
  const W = CELL.cols * (CELL.w + CELL.gap) + CELL.gap, H = rows * (CELL.h + CELL.gap) + CELL.gap;
  const cells = items.map((s, i) => {
    const x = CELL.gap + (i % CELL.cols) * (CELL.w + CELL.gap), y = CELL.gap + Math.floor(i / CELL.cols) * (CELL.h + CELL.gap);
    const ref = s.create!.ref;
    let inner: string | null = null;
    try { inner = ref ? renderComponentSvg(ref) : null; } catch { inner = null; }
    const terms = s.patches.flatMap((p) => (Array.isArray(p.add_terms) ? (p.add_terms as string[]) : []));
    const label = escapeXml([ref?.component.replace(/^cmp_/, "").replace(/_/g, " ") ?? "diagram", ...terms].join(" · "));
    const body = inner
      ? placeSvg(inner, x, y, CELL.w, CELL.h - 28)
      : `<rect x="${x}" y="${y}" width="${CELL.w}" height="${CELL.h - 28}" rx="12" fill="none" stroke="#3B3FD8" stroke-dasharray="6 4"/>`;
    return `${body}<text x="${x + 4}" y="${y + CELL.h - 8}" font-family="Inter, sans-serif" font-size="14" fill="#1C1D22">${label}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#FCFBF7"/>${cells.join("")}</svg>`;
}

/** Nests a standalone component SVG at a cell, keeping its viewBox so it scales to fit. */
function placeSvg(svg: string, x: number, y: number, w: number, h: number): string {
  return svg.replace(/^\s*<svg\b([^>]*)>/, (_m, attrs: string) => `<svg x="${x}" y="${y}" width="${w}" height="${h}"${attrs.replace(/\s(?:width|height|x|y)="[^"]*"/g, "")}>`);
}

function escapeXml(s: string) {
  return s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
}

/** Client-only (the route loads it with ssr:false): the replay log lives in this browser. */
export function ReplayClient({ lectureId }: { lectureId: string }) {
  const [log] = useState<ReplayLog>(() => loadReplay(lectureId));
  const exportPdf = async (segments: TranscriptSegment[], state: ReplayState) => {
    const bytes = await exportBoardPdf({
      title: `${BRAND.name}: ${en.replay.title}`, boardSvg: replayBoardSvg(state), transcript: segments,
      labels: { transcript: enG.pdf.transcript, notes: enG.pdf.notes, page: enG.pdf.page },
    });
    downloadPdf(bytes, `${lectureId}-replay.pdf`);
  };
  return (
    <div className="h-dvh">
      <ReplayPage
        segments={log.segments}
        ops={log.ops}
        renderBoard={(state) => <div className="h-full overflow-auto" data-testid="replay-board" dangerouslySetInnerHTML={{ __html: replayBoardSvg(state) }} />}
        onExportPdf={(state) => exportPdf(log.segments, state)}
      />
    </div>
  );
}
