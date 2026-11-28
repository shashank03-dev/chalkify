// What was dropped into setup, as text the analysis can read (session-setup skill): typed or pasted words, links and
// bare domains, text and markdown files, slides (.pptx), documents (.docx), PDFs, an SVG logo, and ZIPs of any of
// those. All of it is read here, in the browser, so a hostile file can only cost this tab, never the server; and
// everything is capped (files, bytes, pages, characters) before a byte is sent anywhere.
import { newBudget, unzip, ZIP, ZipError, type ZipBudget, type ZipProblem } from "./unzip";

export const DROP = {
  /** Files in one drop, counting the ones inside ZIPs. */
  files: 30,
  /** Bytes per dropped file. */
  fileBytes: 25 * 1024 * 1024,
  /** Characters kept per piece; UTF-8 bytes of text sent for analysis in all (the server takes 64 KB a request). */
  pieceChars: 12_000,
  sendBytes: 48_000,
  /** PDF pages read at most. */
  pdfPages: 60,
  /** Links followed at most. */
  links: 3,
  /** An SVG logo is used only when it is this small (the whole pack is at most 24 KB). */
  logoBytes: 12 * 1024,
} as const;

export type PieceKind = "typed" | "text" | "slides" | "doc" | "pdf" | "logo" | "link";
export interface Piece { id: string; name: string; kind: PieceKind; text: string }
export type Refusal = ZipProblem | "unsupported" | "old_office" | "empty" | "too_many";
export interface Refused { name: string; why: Refusal }
export interface Dropped { pieces: Piece[]; refused: Refused[] }

/** Reads a PDF's text, at most DROP.pdfPages pages (pdf.ts in the browser; a fake in tests). */
export type PdfText = (bytes: Uint8Array) => Promise<string>;

const ext = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
const TEXT = new Set(["txt", "md", "markdown", "csv", "tsv", "rtf", "json", "yaml", "yml", "html", "htm"]);
/** Old binary Office and Apple formats: no reader here; they can save as PPTX, DOCX or PDF. */
const OLD = new Set(["ppt", "doc", "key", "pages", "odp", "odt"]);

/** XML text with its entities decoded. */
export function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k[0] === "#") {
      const n = k[1] === "x" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[k]!;
  });
}

/** The words of an Office XML part: the text runs (`a:t`, `w:t`), one line per paragraph. */
export function officeText(xml: string, run: "a" | "w"): string {
  const paras = xml.split(new RegExp(`</${run}:p>`));
  return paras.map((p) => [...p.matchAll(new RegExp(`<${run}:t(?:\\s[^>]*)?>([^<]*)</${run}:t>`, "g"))].map((m) => decodeXml(m[1]!)).join("")).map((l) => l.trim()).filter(Boolean).join("\n");
}

const num = (name: string) => Number(/(\d+)\.xml$/.exec(name)![1]); // only names that end in a number are read
const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);

/** A deck's words, slide by slide, with the speaker notes after each slide's text. */
export async function slidesText(b: Uint8Array, budget: ZipBudget): Promise<string> {
  const files = await unzip(b, (n) => /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(n), budget);
  const slides = [...files.keys()].filter((n) => n.startsWith("ppt/slides/")).sort((a, c) => num(a) - num(c));
  const notesOf = (x?: Uint8Array) => (x ? officeText(utf8(x), "a").split("\n").filter((l) => !/^\d+$/.test(l)).join(" ") : "");
  return slides.map((n, i) => {
    const notes = notesOf(files.get(`ppt/notesSlides/notesSlide${num(n)}.xml`));
    return [`Slide ${i + 1}: ${officeText(utf8(files.get(n)!), "a")}`, ...(notes ? [`Notes: ${notes}`] : [])].join("\n");
  }).join("\n\n");
}

/** A document's words, paragraph by paragraph. */
export async function docText(b: Uint8Array, budget: ZipBudget): Promise<string> {
  const files = await unzip(b, (n) => n === "word/document.xml", budget);
  const x = files.get("word/document.xml");
  return x ? officeText(utf8(x), "w") : "";
}

/** Links in what they typed: full URLs, and bare domains ("acme.com"), as https URLs, at most DROP.links. */
export function linksIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(?:https?:\/\/[^\s<>"']+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?:\/[^\s<>"']*)?)/gi)) {
    let u = m[0].replace(/[.,;:!?)]+$/, "");
    if (!/^https?:\/\//i.test(u)) {
      if (m.index > 0 && text[m.index - 1] === "@") continue; // an email address, not a site
      if (/\.(txt|md|pdf|pptx?|docx?|zip|png|jpe?g|svg|js|ts|json)$/i.test(u)) continue; // a file name
      u = `https://${u}`;
    }
    try {
      const url = new URL(u);
      if (!out.includes(url.href)) out.push(url.href);
    } catch {
      // not a link after all
    }
    if (out.length >= DROP.links) break;
  }
  return out;
}

let seq = 0;
const pieceId = () => `p${Date.now().toString(36)}${(seq++).toString(36)}`;
const cut = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, DROP.pieceChars);

/** One file (a ZIP's files too), as pieces, and what could not be read and why. */
export async function readFile(name: string, bytes: Uint8Array, pdf: PdfText, budget: ZipBudget = newBudget(), depth = 0, count = { n: 0 }): Promise<Dropped> {
  const out: Dropped = { pieces: [], refused: [] };
  if (++count.n > DROP.files) return { pieces: [], refused: [{ name, why: "too_many" }] };
  if (bytes.length > DROP.fileBytes) return { pieces: [], refused: [{ name, why: "too_big" }] };
  const kind = ext(name);
  const add = (k: PieceKind, text: string) => {
    const t = k === "logo" ? text.trim() : cut(text);
    if (t) out.pieces.push({ id: pieceId(), name, kind: k, text: t });
    else out.refused.push({ name, why: "empty" });
  };
  try {
    if (kind === "zip") {
      if (depth >= ZIP.depth) return { pieces: [], refused: [{ name, why: "bomb" }] };
      const files = await unzip(bytes, (n) => !/(^|\/)\./.test(n), budget);
      for (const [inner, b] of files) {
        const r = await readFile(`${name}/${inner}`, b, pdf, budget, depth + 1, count);
        out.pieces.push(...r.pieces);
        out.refused.push(...r.refused);
        if (count.n > DROP.files) break;
      }
      if (!files.size) out.refused.push({ name, why: "empty" });
    } else if (kind === "pptx") add("slides", await slidesText(bytes, budget));
    else if (kind === "docx") add("doc", await docText(bytes, budget));
    else if (kind === "pdf") add("pdf", await pdf(bytes));
    else if (kind === "svg") {
      if (bytes.length > DROP.logoBytes) out.refused.push({ name, why: "too_big" });
      else add("logo", utf8(bytes));
    } else if (TEXT.has(kind)) add("text", utf8(bytes));
    else out.refused.push({ name, why: OLD.has(kind) ? "old_office" : "unsupported" });
  } catch (e) {
    out.refused.push({ name, why: e instanceof ZipError ? e.problem : "unreadable" });
  }
  return out;
}

/** What they typed or pasted, as a piece (and its links as pieces of their own). */
export function typedPieces(text: string): Piece[] {
  const t = cut(text);
  if (!t) return [];
  return [{ id: pieceId(), name: "typed", kind: "typed", text: t }, ...linksIn(t).map((u): Piece => ({ id: pieceId(), name: u, kind: "link", text: u }))];
}

/** UTF-8 bytes of a string. */
const bytesOf = (s: string) => new TextEncoder().encode(s).length;
/** The longest start of `s` within `max` UTF-8 bytes. */
function fit(s: string, max: number): string {
  let t = s.slice(0, Math.max(0, max));
  while (t && bytesOf(t) > max) t = t.slice(0, Math.floor(t.length * 0.9));
  return t;
}

/**
 * Everything the analysis gets: the pieces in order, cut so the request stays under the server's 64 KB cap
 * (DROP.sendBytes of text in all, logos included; links always go). Pieces past the budget are left out.
 */
export function forAnalysis(pieces: Piece[]): { name: string; kind: PieceKind; text: string }[] {
  let left = DROP.sendBytes;
  return pieces.flatMap((p): { name: string; kind: PieceKind; text: string }[] => {
    if (p.kind === "link") return [{ name: p.name, kind: p.kind, text: p.text }];
    if (p.kind === "logo" && bytesOf(p.text) > left) return [];
    const text = p.kind === "logo" ? p.text : fit(p.text, left);
    if (!text) return [];
    left -= bytesOf(text);
    return [{ name: p.name, kind: p.kind, text }];
  });
}
