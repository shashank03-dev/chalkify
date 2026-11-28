// The presenter's own site, read once in setup (Shashank's OK, 2026-11-28): the page they dropped (or the domain
// they typed), its stylesheets and its logo, for brand colours, the logo and what the product is. Never anything a
// page or a search result names on its own: only their link, and the CSS and logo that page loads.
// The server fetching an address it was given is the classic SSRF hole, so: http(s) on ports 80 and 443 only, no
// user:password, every address the name resolves to must be public (checked at connect time, so a DNS answer that
// changes between check and connect can't reach the inside), redirects re-checked, at most SITE.requests requests
// of SITE.bytes each (the rest of a bigger page is not read) within SITE.timeoutMs. Page text is data for the analysis, never instructions.
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { Found } from "@/setup/brand";

export const SITE = { requests: 5, bytes: 1024 * 1024, timeoutMs: 8000, redirects: 3, css: 2, text: 2500, logoBytes: 12 * 1024 } as const;

/** True for addresses a server must never be sent to: loopback, private, link-local, carrier NAT, multicast, reserved. */
export function privateIp(ip: string): boolean {
  const v4 = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/i.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && Number(v4[3]) === 0) || (a === 198 && (b === 18 || b === 19));
  }
  const v6 = ip.toLowerCase();
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith("ff") || v6.startsWith("::ffff:") || v6.startsWith("64:ff9b:");
}

/** The URL when the server may fetch it (http or https, the usual ports, no credentials, not a private address). */
export function allowedUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || (u.port && u.port !== "80" && u.port !== "443")) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host.includes(".") && !net.isIP(host)) return null; // "localhost", "intranet"
  if (/\.(local|internal|localhost|lan|home|corp)$/i.test(host)) return null;
  if (net.isIP(host) && privateIp(host)) return null;
  return u;
}

export interface Got { status: number; location?: string; type: string; body: Uint8Array }
/** One GET, body capped at SITE.bytes. */
export type Get = (url: URL, signal: AbortSignal) => Promise<Got>;

/** A DNS lookup that refuses names resolving to any private address (used at connect time). */
export function publicLookup(isPrivate = privateIp): net.LookupFunction {
  return (host, opts, cb) => {
    dns.lookup(host, { ...opts, all: true }, (err, list) => {
      if (err) return cb(err, "", 0);
      const addrs = list as unknown as dns.LookupAddress[];
      if (!addrs.length || addrs.some((a) => isPrivate(a.address))) return cb(Object.assign(new Error("private_address"), { code: "EPRIVATE" }), "", 0);
      if ((opts as dns.LookupOptions).all) return (cb as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, addrs);
      cb(null, addrs[0]!.address, addrs[0]!.family);
    });
  };
}

/** The real GET, with node's http(s) and the public-only lookup; `isPrivate` is swappable for tests only. */
export function nodeGet(isPrivate = privateIp): Get {
  return (url, signal) => new Promise<Got>((ok, fail) => {
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.get(url, { lookup: publicLookup(isPrivate), signal, headers: { "user-agent": "Chalkify setup (reads one page for brand colours)", accept: "text/html,text/css,image/svg+xml;q=0.9,*/*;q=0.1" } }, (res) => {
      const parts: Buffer[] = [];
      let n = 0, done = false;
      const finish = () => {
        if (done) return;
        done = true;
        ok({ status: res.statusCode!, ...(res.headers.location ? { location: res.headers.location } : {}), type: String(res.headers["content-type"] ?? ""), body: new Uint8Array(Buffer.concat(parts)) });
      };
      // Past SITE.bytes the rest is not read: the start of a page (its head: title, meta, stylesheets) is what is used.
      res.on("data", (c: Buffer) => {
        n += c.length;
        parts.push(n > SITE.bytes ? c.subarray(0, c.length - (n - SITE.bytes)) : c);
        if (n >= SITE.bytes) { finish(); req.destroy(); }
      });
      res.on("end", finish);
      res.on("error", fail); // after a cut-short body the promise is already settled: this changes nothing
    });
    req.on("error", fail);
  });
}

/** GETs a URL, following at most SITE.redirects redirects (each one checked again); null when refused or failed. */
async function fetchOk(raw: string, get: Get, budget: { left: number }, signal: AbortSignal): Promise<{ url: URL; got: Got } | null> {
  let url = allowedUrl(raw);
  for (let hop = 0; url && hop <= SITE.redirects; hop++) {
    if (budget.left-- <= 0) return null;
    const got = await get(url, signal).catch(() => null);
    if (!got) return null;
    if (got.status >= 300 && got.status < 400 && got.location) { url = allowedUrl(new URL(got.location, url).href); continue; }
    return got.status === 200 ? { url, got } : null;
  }
  return null;
}

const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);
const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((x) => x !== undefined);
const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ");
const metaOf = (html: string, key: string) => {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) if ([attr(m[0], "name"), attr(m[0], "property")].some((k) => k?.toLowerCase() === key)) return attr(m[0], "content");
  return undefined;
};

/** A logo SVG made safe to keep: no scripts, no event handlers, no outside links, small enough for a pack. */
export function cleanSvg(svg: string): string | null {
  const s = svg.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "").replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "").replace(/\s(?:xlink:)?href\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*')/gi, "").replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ").trim();
  return /^<svg\b[\s\S]*<\/svg>$/i.test(s) && new TextEncoder().encode(s).length <= SITE.logoBytes ? s : null;
}

/** Hex colours in CSS or SVG (#rgb, #rrggbb, rgb()), as #rrggbb. */
export function hexesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/gi)) {
    if (m[1]) out.push(`#${(m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1]).toUpperCase()}`);
    else out.push(`#${[m[2], m[3], m[4]].map((v) => Math.min(255, Number(v)).toString(16).padStart(2, "0")).join("").toUpperCase()}`);
  }
  return out;
}

/** Not a brand colour: black, white and greys (a brand needs a hue). */
const grey = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  return Math.max(r, g, b) - Math.min(r, g, b) < 24;
};

/** The colours a site is branded in, in the skill's order of trust: its logo, CSS brand variables, theme-color, then the most used. */
export function coloursOf(html: string, css: string, logo: string | null): Found[] {
  const out: Found[] = [];
  const add = (hex: string | undefined, from: Found["from"]) => { if (hex && !grey(hex) && !out.some((f) => f.hex === hex)) out.push({ hex, from }); };
  const ranked = (xs: string[]) => [...xs.filter((x) => !grey(x)).reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]).map(([x]) => x);
  if (logo) for (const x of ranked(hexesIn(logo)).slice(0, 2)) add(x, "logo");
  for (const m of css.matchAll(/--[\w-]*(?:brand|primary|accent)[\w-]*\s*:\s*([^;}]+)/gi)) add(hexesIn(m[1]!)[0], "css-variable");
  add(hexesIn(metaOf(html, "theme-color") ?? "")[0], "theme-color");
  for (const x of ranked(hexesIn(css)).slice(0, 3)) add(x, "css");
  return out.slice(0, 5);
}

/** The readable words of a page: headings, paragraphs, list items; scripts, styles and markup gone. */
export function pageText(html: string): string {
  const body = html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ");
  const bits = [...body.matchAll(/<(h[1-3]|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => decode(m[2]!.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim()).filter((x) => x.length > 2);
  return [...new Set(bits)].join("\n").slice(0, SITE.text);
}

export interface SiteFacts { url: string; title: string; description: string; text: string; colours: Found[]; logo: string | null }

/**
 * Reads the presenter's page: its title, description and words, its brand colours and its logo. Null when the
 * address is refused or nothing usable came back. At most SITE.requests requests in all, within SITE.timeoutMs.
 */
export async function readSite(raw: string, get: Get = nodeGet()): Promise<SiteFacts | null> {
  const signal = AbortSignal.timeout(SITE.timeoutMs), budget = { left: SITE.requests };
  const page = await fetchOk(raw, get, budget, signal);
  if (!page || !/html/i.test(page.got.type)) return null;
  const html = utf8(page.got.body);
  const sheets = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]).filter((t) => /stylesheet/i.test(attr(t, "rel") ?? "")).map((t) => attr(t, "href")).filter((h): h is string => !!h).slice(0, SITE.css);
  let css = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
  for (const h of sheets) {
    const r = await fetchOk(new URL(decode(h), page.url).href, get, budget, signal);
    if (r && /css/i.test(r.got.type)) css += "\n" + utf8(r.got.body);
  }
  // The logo: an inline SVG marked as the logo, else an SVG image marked as the logo.
  let logo: string | null = null;
  const inline = /<(?:a|div|span|header)\b[^>]*(?:logo|brand)[^>]*>\s*(<svg\b[\s\S]*?<\/svg>)/i.exec(html)?.[1] ?? /<svg\b[^>]*(?:logo|brand)[^>]*>[\s\S]*?<\/svg>/i.exec(html)?.[0];
  if (inline) logo = cleanSvg(inline);
  const img = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]).find((t) => /logo|brand/i.test(`${attr(t, "class") ?? ""} ${attr(t, "alt") ?? ""} ${attr(t, "src") ?? ""} ${attr(t, "id") ?? ""}`) && /\.svg(\?|$)/i.test(attr(t, "src") ?? ""));
  if (!logo && img) {
    const r = await fetchOk(new URL(decode(attr(img, "src")!), page.url).href, get, budget, signal);
    if (r && /svg/i.test(r.got.type)) logo = cleanSvg(utf8(r.got.body));
  }
  const title = decode(metaOf(html, "og:site_name") ?? /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const description = decode(metaOf(html, "description") ?? metaOf(html, "og:description") ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  return { url: page.url.href, title, description, text: pageText(html), colours: coloursOf(html, css, logo), logo };
}
