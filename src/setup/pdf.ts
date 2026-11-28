// A PDF's text, in the browser, with Mozilla's pdf.js (pdfjs-dist). Its worker code runs on this page (loaded first,
// so pdf.js uses it in place of a worker file the bundler would have to serve). Scripts in the PDF never run
// (isEvalSupported off), fonts are not loaded (only the text is wanted, so pdf.js stays quiet about them), and at most
// DROP.pdfPages pages are read.
import { DROP } from "./drop";

interface PdfJs {
  getDocument(o: { data: Uint8Array; isEvalSupported: boolean; disableFontFace: boolean; useSystemFonts: boolean; verbosity: number }): { promise: Promise<PdfDoc>; destroy(): Promise<void> };
}
interface PdfDoc { numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: { str?: string; hasEOL?: boolean }[] }> }> }

/** The text of the first DROP.pdfPages pages, one line per text line, pages apart. */
export async function pdfText(bytes: Uint8Array, load: () => Promise<PdfJs> = loadPdfJs): Promise<string> {
  const task = (await load()).getDocument({ data: bytes.slice(), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, DROP.pdfPages); n++) {
      const items = (await (await doc.getPage(n)).getTextContent()).items;
      pages.push(items.map((i) => (i.str ?? "") + (i.hasEOL ? "\n" : "")).join("").trim());
    }
    return pages.filter(Boolean).join("\n\n");
  } finally {
    await task.destroy();
  }
}

/** The real pdf.js (the legacy build runs in every browser Chalkify supports, and in Node for the tests). */
async function loadPdfJs(): Promise<PdfJs> {
  // @ts-expect-error -- the worker ships without types; it only has to run (it sets globalThis.pdfjsWorker)
  await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  return (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJs;
}
