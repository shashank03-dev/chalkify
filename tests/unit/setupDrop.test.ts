// What a drop becomes (src/setup/drop.ts, unzip.ts, pdf.ts): typed words and links, text files, decks, documents,
// PDFs, a logo, ZIPs of them; and every hostile file refused with the reason (zip bombs, nesting, too many files,
// encrypted, ZIP64, old Office formats).
import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { decodeXml, DROP, forAnalysis, linksIn, officeText, readFile, typedPieces } from "@/setup/drop";
import { listZip, newBudget, readEntry, unzip, ZIP, ZipError } from "@/setup/unzip";
import { pdfText } from "@/setup/pdf";

interface E { name: string; data: Uint8Array | string; store?: boolean; flags?: number; claim?: number; method?: number }
/** A real ZIP, built byte by byte (local headers, central directory, end record); `claim` lies about the size. */
function zip(entries: E[], opts: { zip64?: boolean; count?: number } = {}): Uint8Array {
  const enc = new TextEncoder(), locals: Uint8Array[] = [], central: Uint8Array[] = [];
  let at = 0;
  for (const e of entries) {
    const raw = typeof e.data === "string" ? enc.encode(e.data) : e.data;
    const packed = e.store ? raw : new Uint8Array(deflateRawSync(raw));
    const name = enc.encode(e.name), method = e.method ?? (e.store ? 0 : 8), size = e.claim ?? raw.length;
    const l = new DataView(new ArrayBuffer(30));
    l.setUint32(0, 0x04034b50, true); l.setUint16(6, e.flags ?? 0, true); l.setUint16(8, method, true);
    l.setUint32(18, packed.length, true); l.setUint32(22, size, true); l.setUint16(26, name.length, true);
    const local = new Uint8Array([...new Uint8Array(l.buffer), ...name, ...packed]);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(8, e.flags ?? 0, true); c.setUint16(10, method, true);
    c.setUint32(20, packed.length, true); c.setUint32(24, size, true); c.setUint16(28, name.length, true); c.setUint32(42, at, true);
    central.push(new Uint8Array([...new Uint8Array(c.buffer), ...name]));
    locals.push(local);
    at += local.length;
  }
  const cd = central.reduce((n, x) => n + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(10, opts.count ?? entries.length, true); end.setUint32(12, cd, true); end.setUint32(16, opts.zip64 ? 0xffffffff : at, true);
  return new Uint8Array([...locals.flatMap((x) => [...x]), ...central.flatMap((x) => [...x]), ...new Uint8Array(end.buffer)]);
}
const noPdf = async () => "";
const slide = (text: string) => `<p:sld><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p><a:p><a:r><a:t>Second &amp; line</a:t></a:r></a:p></p:txBody></p:sld>`;
const deck = zip([
  { name: "ppt/slides/slide2.xml", data: slide("How it draws") },
  { name: "ppt/slides/slide1.xml", data: slide("How it listens") },
  { name: "ppt/notesSlides/notesSlide1.xml", data: "<a:p><a:t>Say the mic part slowly</a:t></a:p><a:p><a:t>1</a:t></a:p>" },
  { name: "ppt/media/image1.png", data: new Uint8Array(10) },
]);
const docx = zip([{ name: "word/document.xml", data: '<w:body><w:p><w:r><w:t xml:space="preserve">The water </w:t></w:r><w:r><w:t>cycle</w:t></w:r></w:p><w:p><w:r><w:t>Evaporation</w:t></w:r></w:p></w:body>' }]);

describe("unzip", () => {
  it("lists files only (no folders, no macOS forks) and reads stored and deflated entries", async () => {
    const z = zip([{ name: "notes/", data: "" , store: true }, { name: "__MACOSX/x", data: "x" }, { name: "notes/._a.txt", data: "x" }, { name: "notes/a.txt", data: "hello", store: true }, { name: "b.md", data: "# Title" }]);
    expect(listZip(z).map((e) => e.name)).toEqual(["notes/a.txt", "b.md"]);
    const files = await unzip(z, () => true, newBudget());
    expect(new TextDecoder().decode(files.get("notes/a.txt"))).toBe("hello");
    expect(new TextDecoder().decode(files.get("b.md"))).toBe("# Title");
  });
  it("refuses a zip bomb by its claimed ratio, and by what it really decompresses to (the claim lied)", async () => {
    const zeros = new Uint8Array(4 * 1024 * 1024); // 4 MB of zeros packs into a few KB: a ratio near 1000
    await expect(unzip(zip([{ name: "bomb.txt", data: zeros }]), () => true, newBudget())).rejects.toMatchObject({ problem: "bomb" });
    await expect(unzip(zip([{ name: "liar.txt", data: zeros, claim: 10 }]), () => true, newBudget())).rejects.toMatchObject({ problem: "bomb" });
  });
  it("refuses entries past the per-entry and whole-drop limits, encrypted ones, ZIP64, too many, and broken files", async () => {
    await expect(unzip(zip([{ name: "big", data: "x", claim: ZIP.entryBytes + 1 }]), () => true, newBudget())).rejects.toMatchObject({ problem: "too_big" });
    await expect(unzip(zip([{ name: "a", data: "hello" }]), () => true, { left: 2 })).rejects.toMatchObject({ problem: "too_big" });
    await expect(unzip(zip([{ name: "a", data: "hello", store: true, claim: 1 }]), () => true, { left: 2 })).rejects.toMatchObject({ problem: "too_big" });
    await expect(unzip(zip([{ name: "s", data: "secret", flags: 1 }]), () => true, newBudget())).rejects.toMatchObject({ problem: "encrypted" });
    expect(() => listZip(zip([{ name: "a", data: "x" }], { zip64: true }))).toThrow(ZipError);
    expect(() => listZip(zip([{ name: "a", data: "x" }], { count: ZIP.entries + 1 }))).toThrow("too_many");
    expect(() => listZip(new Uint8Array(100))).toThrow("not_zip");
    const z = zip([{ name: "a", data: "x" }]);
    expect(() => listZip(z.slice(0, 5).length ? new Uint8Array([...z.slice(0, z.length - 22 - 47), ...z.slice(z.length - 22)]) : z)).toThrow("unreadable");
    await expect(unzip(zip([{ name: "m", data: "x", method: 12 }]), () => true, newBudget())).rejects.toMatchObject({ problem: "unreadable" });
    const garbled = zip([{ name: "g", data: "hello world hello world" }]);
    garbled[30 + 1] ^= 0xff; // corrupt the deflate data
    garbled[30 + 2] ^= 0xff;
    await expect(unzip(garbled, () => true, newBudget())).rejects.toMatchObject({ problem: "unreadable" });
  });
  it("refuses a ZIP64 entry, and a central directory shorter than it says", () => {
    expect(() => listZip(zip([{ name: "a", data: "x", claim: 0xffffffff }]))).toThrow("zip64");
    expect(() => listZip(zip([{ name: "a", data: "x" }], { count: 2 }))).toThrow("unreadable");
  });
  it("refuses an entry whose local header or data is missing", async () => {
    const z = zip([{ name: "a.txt", data: "hello" }]);
    const [e] = listZip(z);
    await expect(readEntry(z, { ...e!, at: z.length }, newBudget())).rejects.toMatchObject({ problem: "unreadable" });
    await expect(readEntry(z, { ...e!, packed: z.length }, newBudget())).rejects.toMatchObject({ problem: "unreadable" });
    const bad = zip([{ name: "a.txt", data: "x" }]);
    expect(() => listZip(new Uint8Array([...bad.slice(0, -22), ...(() => { const t = bad.slice(-22); t[16] = 0xff; t[17] = 0xff; t[18] = 0x00; return t; })()]))).toThrow("unreadable");
  });
});

describe("Office text", () => {
  it("decodes entities, keeps paragraphs as lines", () => {
    expect(decodeXml("a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos; &#233; &#x1F600; &#0;")).toBe("a & b <c> \"d\" 'e' é 😀 ");
    expect(officeText("<a:p><a:t>One</a:t><a:t> two</a:t></a:p><a:p></a:p><a:p><a:t>Three</a:t></a:p>", "a")).toBe("One two\nThree");
  });
});

describe("readFile", () => {
  it("a deck: slides in order, each slide's notes after it (slide numbers dropped); media ignored", async () => {
    const r = await readFile("talk.pptx", deck, noPdf);
    expect(r.refused).toEqual([]);
    expect(r.pieces[0]).toMatchObject({ name: "talk.pptx", kind: "slides" });
    expect(r.pieces[0]!.text).toBe("Slide 1: How it listens\nSecond & line\nNotes: Say the mic part slowly\n\nSlide 2: How it draws\nSecond & line");
  });
  it("a document, a text file, an SVG logo, a PDF (through the reader given)", async () => {
    expect((await readFile("plan.docx", docx, noPdf)).pieces[0]).toMatchObject({ kind: "doc", text: "The water cycle\nEvaporation" });
    expect((await readFile("odd.docx", zip([{ name: "word/other.xml", data: "<w:t>x</w:t>" }]), noPdf)).refused).toEqual([{ name: "odd.docx", why: "empty" }]);
    expect((await readFile("notes.md", new TextEncoder().encode("# Forces\r\n\r\n\r\n\r\nPush   and pull"), noPdf)).pieces[0]).toMatchObject({ kind: "text", text: "# Forces\n\nPush and pull" });
    expect((await readFile("logo.svg", new TextEncoder().encode(" <svg/> "), noPdf)).pieces[0]).toMatchObject({ kind: "logo", text: "<svg/>" });
    expect((await readFile("a.pdf", new Uint8Array(4), async () => "Page one")).pieces[0]).toMatchObject({ kind: "pdf", text: "Page one" });
  });
  it("a zip of notes: every file inside read, nested decks too; a zip three deep is refused; hidden files skipped", async () => {
    const inner = zip([{ name: "deck.pptx", data: deck, store: true }, { name: "x.txt", data: "Inner notes" }, { name: "deeper.zip", data: zip([{ name: "y.txt", data: "deep" }]), store: true }]);
    const outer = zip([{ name: "notes.txt", data: "Topic: water" }, { name: ".DS_Store", data: "junk" }, { name: "more.zip", data: inner, store: true }, { name: "plan.docx", data: docx, store: true }]);
    const r = await readFile("all.zip", outer, noPdf);
    expect(r.pieces.map((p) => [p.name, p.kind])).toEqual([["all.zip/notes.txt", "text"], ["all.zip/more.zip/deck.pptx", "slides"], ["all.zip/more.zip/x.txt", "text"], ["all.zip/plan.docx", "doc"]]);
    expect(r.refused).toEqual([{ name: "all.zip/more.zip/deeper.zip", why: "bomb" }]); // a zip in a zip in a zip
    expect((await readFile("empty.zip", zip([{ name: ".hidden", data: "x" }]), noPdf)).refused).toEqual([{ name: "empty.zip", why: "empty" }]);
  });
  it("refuses too many files, too big, old Office, unknown types, empty files, broken ones; a bomb inside a zip", async () => {
    const many = zip(Array.from({ length: DROP.files + 5 }, (_, i) => ({ name: `n${i}.txt`, data: `note ${i}` })));
    const r = await readFile("many.zip", many, noPdf);
    expect(r.pieces).toHaveLength(DROP.files - 1);
    expect(r.refused.at(-1)!.why).toBe("too_many");
    expect((await readFile("huge.txt", new Uint8Array(DROP.fileBytes + 1), noPdf)).refused[0]!.why).toBe("too_big");
    expect((await readFile("big.svg", new Uint8Array(DROP.logoBytes + 1), noPdf)).refused[0]!.why).toBe("too_big");
    expect((await readFile("old.ppt", new Uint8Array(4), noPdf)).refused[0]!.why).toBe("old_office");
    expect((await readFile("photo.heic", new Uint8Array(4), noPdf)).refused[0]!.why).toBe("unsupported");
    expect((await readFile("noext", new Uint8Array(4), noPdf)).refused[0]!.why).toBe("unsupported");
    expect((await readFile("blank.txt", new TextEncoder().encode("   "), noPdf)).refused[0]!.why).toBe("empty");
    expect((await readFile("bad.pptx", new Uint8Array(40), noPdf)).refused[0]!.why).toBe("not_zip");
    expect((await readFile("bad.pdf", new Uint8Array(4), async () => { throw new Error("broken"); })).refused[0]!.why).toBe("unreadable");
    const bomb = zip([{ name: "z.txt", data: new Uint8Array(4 * 1024 * 1024) }]);
    expect((await readFile("b.zip", zip([{ name: "ok.txt", data: "fine" }, { name: "b.zip", data: bomb, store: true }]), noPdf)).refused).toEqual([{ name: "b.zip/b.zip", why: "bomb" }]);
  });
});

describe("typed words and links", () => {
  it("finds full links and bare domains, never emails or file names, at most DROP.links", () => {
    expect(linksIn("See https://acme.com/docs, and acme.io. Mail me at me@mail.com; slides.pptx and notes.md")).toEqual(["https://acme.com/docs", "https://acme.io/"]);
    expect(linksIn("a.com b.com c.com d.com")).toHaveLength(DROP.links);
    expect(linksIn("http://[bad")).toEqual([]);
    expect(linksIn("https://acme.com https://acme.com")).toEqual(["https://acme.com/"]);
  });
  it("what they typed is one piece, its links pieces of their own; nothing typed is nothing", () => {
    const p = typedPieces("I'll teach the water cycle to Year 7. Our site: acme.com");
    expect(p.map((x) => x.kind)).toEqual(["typed", "link"]);
    expect(p[1]!.text).toBe("https://acme.com/");
    expect(typedPieces("   ")).toEqual([]);
  });
  it("the analysis gets at most DROP.sendBytes of text (UTF-8, so the request fits the server's cap); links always go", () => {
    const big = (n: string, ch = "x") => ({ id: n, name: n, kind: "text" as const, text: ch.repeat(DROP.pieceChars) });
    const logo = { id: "g", name: "logo.svg", kind: "logo" as const, text: "<svg/>" };
    const out = forAnalysis([big("a"), big("b"), big("c"), big("d"), big("e"), { id: "l", name: "https://a.com/", kind: "link", text: "https://a.com/" }, logo]);
    expect(out.map((x) => x.name)).toEqual(["a", "b", "c", "d", "https://a.com/"]); // the logo no longer fits
    const bytes = (xs: { text: string; kind: string }[]) => xs.filter((x) => x.kind !== "link").reduce((n, x) => n + new TextEncoder().encode(x.text).length, 0);
    expect(bytes(out)).toBe(DROP.sendBytes);
    const wide = forAnalysis([logo, big("hindi", "जल"), big("more", "जल")]); // 3 bytes a character
    expect(bytes(wide)).toBeLessThanOrEqual(DROP.sendBytes);
    expect(wide[0]!.name).toBe("logo.svg");
    expect(forAnalysis([{ ...big("x"), text: "" }])).toEqual([]);
  });
});

/** A one-page PDF with one line of text (pdf.js rebuilds the cross-reference table itself). */
function onePagePdf(text: string): Uint8Array {
  const body = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n";
  const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return new TextEncoder().encode(out);
}

describe("pdfText (real pdf.js)", () => {
  it("reads a PDF's text", async () => {
    expect(await pdfText(onePagePdf("The water cycle"))).toBe("The water cycle");
  });
  it("reads at most DROP.pdfPages pages, and always closes the document", async () => {
    let got = 0, closed = false;
    const page = { getTextContent: async () => ({ items: [{ str: "line", hasEOL: true }, { str: "two" }, {}] }) };
    const fake = async () => ({ getDocument: () => ({ promise: Promise.resolve({ numPages: 500, getPage: async () => { got++; return page; } }), destroy: async () => { closed = true; } }) });
    const t = await pdfText(new Uint8Array(1), fake);
    expect(got).toBe(DROP.pdfPages);
    expect(t.startsWith("line\ntwo\n\nline")).toBe(true);
    expect(closed).toBe(true);
    const broken = async () => ({ getDocument: () => ({ promise: Promise.resolve({ numPages: 1, getPage: async () => { throw new Error("bad"); } }), destroy: async () => { closed = false; } }) });
    await expect(pdfText(new Uint8Array(1), broken)).rejects.toThrow("bad");
    expect(closed).toBe(false);
  });
});
