// Board + notes PDF export (spec 4.10, A7): client-side vector SVG -> PDF, final static state,
// transcript appendix. Callers pass the board SVG already rendered in its final static state
// (see finalStateForExport in canvas/animation/timeline.ts).
import { jsPDF } from "jspdf";
import { svg2pdf } from "svg2pdf.js";
import type { TranscriptSegment } from "@contracts/types";
import { BRAND } from "@/config/brand";
import { formatClock } from "../replay/timeline";
import { pdfSafeSvg } from "./shapeSvg";

export interface PdfExportInput {
  title: string;
  boardSvg: string | SVGSVGElement;
  transcript: TranscriptSegment[];
  notes?: string;
  /** i18n strings, so the PDF follows the UI language. */
  labels: { transcript: string; notes: string; page: (n: number, of: number) => string };
  lectureStart?: number;
}

const MARGIN = 36;

function toSvgElement(input: string | SVGSVGElement): SVGSVGElement {
  // CSS variables and non-WinAnsi characters do not survive svg2pdf; resolve them first.
  const svg = pdfSafeSvg(typeof input === "string" ? input : new XMLSerializer().serializeToString(input));
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const el = doc.documentElement;
  if (el.nodeName !== "svg" || doc.getElementsByTagName("parsererror").length) throw new Error("board SVG is not valid");
  return document.importNode(el, true) as unknown as SVGSVGElement;
}

function svgSize(el: SVGSVGElement): { w: number; h: number } {
  const vb = (el.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const w = Number.parseFloat(el.getAttribute("width") ?? "") || vb[2] || 800;
  const h = Number.parseFloat(el.getAttribute("height") ?? "") || vb[3] || 600;
  return { w, h };
}

export async function exportBoardPdf(input: PdfExportInput): Promise<Uint8Array> {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4", compress: true });
  const pw = doc.internal.pageSize.getWidth(), ph = doc.internal.pageSize.getHeight();
  doc.setProperties({ title: input.title, creator: BRAND.name });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(input.title, MARGIN, MARGIN);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(107, 111, 123);
  doc.text(`${BRAND.name} · ${BRAND.domain}`, pw - MARGIN, MARGIN, { align: "right" });
  doc.setTextColor(28, 29, 34);

  // Board page: vector SVG fitted into the page under the title.
  const el = toSvgElement(input.boardSvg);
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:-99999px;top:0;";
  host.appendChild(el);
  document.body.appendChild(host);
  try {
    const { w, h } = svgSize(el);
    // svg2pdf scales via the viewBox; without one it clips instead of fitting.
    if (!el.getAttribute("viewBox")) el.setAttribute("viewBox", `0 0 ${w} ${h}`);
    const top = MARGIN + 16, availW = pw - 2 * MARGIN, availH = ph - top - MARGIN;
    const s = Math.min(availW / w, availH / h);
    await svg2pdf(el, doc, { x: MARGIN + (availW - w * s) / 2, y: top, width: w * s, height: h * s });
  } finally {
    host.remove();
  }

  // Notes and transcript appendix, portrait text pages.
  const writeSection = (heading: string, lines: string[]) => {
    if (!lines.length) return;
    doc.addPage("a4", "portrait");
    const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
    let y = MARGIN;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.text(heading, MARGIN, y);
    y += 22;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    for (const line of lines) {
      for (const part of doc.splitTextToSize(line, w - 2 * MARGIN) as string[]) {
        if (y > h - MARGIN) { doc.addPage("a4", "portrait"); y = MARGIN; }
        doc.text(part, MARGIN, y);
        y += 14;
      }
      y += 4;
    }
  };
  if (input.notes?.trim()) writeSection(input.labels.notes, input.notes.trim().split(/\n+/));
  const start = input.lectureStart ?? Math.min(...input.transcript.map((s) => s.t_start), Infinity);
  writeSection(
    input.labels.transcript,
    input.transcript.filter((s) => s.is_final && s.text.trim()).sort((a, b) => a.t_start - b.t_start).map((s) => `[${formatClock(s.t_start - (Number.isFinite(start) ? start : 0))}] ${s.text.trim()}`),
  );

  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(107, 111, 123);
    doc.text(input.labels.page(i, n), doc.internal.pageSize.getWidth() - MARGIN, doc.internal.pageSize.getHeight() - 18, { align: "right" });
  }
  return new Uint8Array(doc.output("arraybuffer"));
}

/** Triggers a browser download of the PDF bytes. */
export function downloadPdf(bytes: Uint8Array, filename: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".pdf") ? filename : `${filename}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
