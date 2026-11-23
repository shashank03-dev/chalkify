"use client";
// Board → PDF from a live tldraw editor (vector SVG, final static state) plus a transcript appendix.
import type { Editor } from "tldraw";
import type { TranscriptSegment } from "@contracts/types";
import { BRAND } from "@/config/brand";
import { enG } from "@/i18n/en-g";
import { downloadPdf, exportBoardPdf } from "./pdf";

/** Returns false when the board has nothing to export. */
export async function exportEditorPdf(editor: Editor, title: string, transcript: TranscriptSegment[], filename: string): Promise<boolean> {
  const ids = [...editor.getCurrentPageShapeIds()];
  if (ids.length === 0) return false;
  const svg = await editor.getSvgString(ids, { background: true, padding: 32 });
  if (!svg) return false;
  const bytes = await exportBoardPdf({
    title: `${BRAND.name}: ${title}`,
    boardSvg: svg.svg,
    transcript,
    labels: { transcript: enG.pdf.transcript, notes: enG.pdf.notes, page: enG.pdf.page },
    lectureStart: transcript[0]?.t_start,
  });
  downloadPdf(bytes, filename);
  return true;
}
