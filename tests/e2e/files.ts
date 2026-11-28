// Real files for the drop zone e2e, built here: a ZIP (and so a .pptx or .docx), a zip bomb, and a one-page PDF.
import { deflateRawSync } from "node:zlib";

/** A ZIP of these files (deflated), byte for byte as zip tools write it. */
export function zip(entries: { name: string; data: string | Uint8Array; store?: boolean }[]): Buffer {
  const enc = new TextEncoder(), locals: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const e of entries) {
    const raw = typeof e.data === "string" ? enc.encode(e.data) : e.data, packed = e.store ? Buffer.from(raw) : deflateRawSync(raw), name = Buffer.from(e.name);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(e.store ? 0 : 8, 8); l.writeUInt32LE(packed.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(e.store ? 0 : 8, 10); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    const local = Buffer.concat([l, name, packed]);
    locals.push(local); central.push(Buffer.concat([c, name]));
    at += local.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** A deck: one slide per title (with a line under it), speaker notes on the first. */
export function pptx(slides: string[], notes = ""): Buffer {
  const slide = (t: string) => `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`;
  return zip([...slides.map((t, i) => ({ name: `ppt/slides/slide${i + 1}.xml`, data: slide(t) })), ...(notes ? [{ name: "ppt/notesSlides/notesSlide1.xml", data: `<a:p><a:t>${notes}</a:t></a:p>` }] : [])]);
}

/** A ZIP whose one file is 8 MB of zeros: a few KB packed. */
export const bomb = () => zip([{ name: "zeros.txt", data: new Uint8Array(8 * 1024 * 1024) }]);

/** A one-page PDF with one line of text. */
export function pdf(text: string): Buffer {
  const body = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n";
  const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out);
}
