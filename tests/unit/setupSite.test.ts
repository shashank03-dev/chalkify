// Reading the presenter's own site (src/server/site.ts): only public addresses, redirects re-checked, capped requests
// and bytes; the page's title, words, brand colours and logo; the logo made safe. The real GET runs against a local
// server here (the private-address check swapped out for that only), and refuses that same server by default.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { allowedUrl, cleanSvg, coloursOf, hexesIn, nodeGet, pageText, privateIp, publicLookup, readSite, SITE, type Get, type Got } from "@/server/site";

const enc = (s: string) => new TextEncoder().encode(s);
const page = (html: string, type = "text/html; charset=utf-8"): Got => ({ status: 200, type, body: enc(html) });
/** A fake web: URL -> response; every URL asked for is logged. */
function web(map: Record<string, Got | (() => Got)>) {
  const asked: string[] = [];
  const get: Get = async (url) => {
    asked.push(url.href);
    const r = map[url.href];
    if (!r) throw new Error("ENOTFOUND");
    return typeof r === "function" ? r() : r;
  };
  return { get, asked };
}

const HTML = `<!doctype html><html><head><title>Acme  &amp; Co</title><meta name="description" content="Payments for small shops">
<meta name="theme-color" content="#FF6600"><link rel="stylesheet" href="/main.css"><link rel="icon" href="/f.ico"><link rel=stylesheet href='https://cdn.acme.com/x.css'><link rel="stylesheet" href="/third.css">
<style>:root{--brand-primary:#1DB954}</style></head><body><header><a class="logo" href="/"><svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(1)</script><circle fill="#1DB954" r="5"/><a href="https://evil.example">x</a></svg></a></header>
<h1>Get paid faster</h1><p>Acme takes card payments in your shop.</p><p>Acme takes card payments in your shop.</p><li>No fees</li><p>a</p><script>var x = "<p>hidden</p>"</script><svg><text>not text</text></svg></body></html>`;

describe("which addresses the server may fetch", () => {
  it("refuses private, loopback, link-local, carrier NAT, multicast and reserved addresses, IPv4 and IPv6", () => {
    for (const ip of ["0.0.0.0", "10.1.2.3", "127.0.0.1", "100.64.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "192.0.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "fc00::1", "fd12::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1"]) expect(privateIp(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "192.0.1.1", "198.20.0.1", "100.63.0.1", "169.253.0.1", "172.32.0.1", "100.128.0.1", "192.169.0.1", "2606:4700::1111", "::ffff:8.8.8.8"]) expect(privateIp(ip), ip).toBe(false);
  });
  it("only http(s), the usual ports, no credentials, real public names", () => {
    expect(allowedUrl("https://acme.com/a")?.href).toBe("https://acme.com/a");
    expect(allowedUrl("http://acme.com:80/")).not.toBeNull();
    for (const u of ["ftp://acme.com", "file:///etc/passwd", "https://acme.com:8080/", "https://u:p@acme.com/", "http://localhost/", "http://intranet/", "http://printer.local/", "http://db.internal/", "http://127.0.0.1/", "http://[::1]/", "http://2130706433/", "http://0x7f.1/", "not a url"]) expect(allowedUrl(u), u).toBeNull();
    expect(allowedUrl("http://8.8.8.8/")).not.toBeNull();
  });
});

describe("readSite", () => {
  it("title, description, the page's words (no scripts, no repeats), brand colours in the skill's order, and the logo made safe", async () => {
    const w = web({
      "https://acme.com/": page(HTML),
      "https://acme.com/main.css": page(".btn{background:#1DB954;color:#fff}.x{color:#1db954}.y{color:rgb(0, 112, 243)}.z{border:#ccc}", "text/css"),
      "https://cdn.acme.com/x.css": page("a{color:#0070F3}", "text/css"),
    });
    const s = (await readSite("https://acme.com/", w.get))!;
    expect(s).toMatchObject({ url: "https://acme.com/", title: "Acme & Co", description: "Payments for small shops", text: "Get paid faster\nAcme takes card payments in your shop.\nNo fees" });
    expect(s.colours).toEqual([{ hex: "#1DB954", from: "logo" }, { hex: "#FF6600", from: "theme-color" }, { hex: "#0070F3", from: "css" }]);
    expect(s.logo).toBe('<svg viewBox="0 0 10 10"><circle fill="#1DB954" r="5"/><a>x</a></svg>');
    expect(w.asked).toEqual(["https://acme.com/", "https://acme.com/main.css", "https://cdn.acme.com/x.css"]); // at most SITE.css sheets
  });
  it("an SVG logo image is fetched when there is no inline one; og:site_name names it", async () => {
    const html = `<meta property="og:site_name" content="Acme"><meta property="og:description" content="Pay"><img src="/img/logo.svg?v=2" alt="Acme"><img src="/photo.png" class="logo">`;
    const w = web({ "https://acme.com/": page(html), "https://acme.com/img/logo.svg?v=2": page('<svg><rect fill="#0A84FF"/></svg>', "image/svg+xml") });
    const s = (await readSite("https://acme.com/", w.get))!;
    expect(s).toMatchObject({ title: "Acme", description: "Pay", logo: '<svg><rect fill="#0A84FF"/></svg>' });
    expect(s.colours[0]).toEqual({ hex: "#0A84FF", from: "logo" });
    const notSvg = web({ "https://acme.com/": page(html), "https://acme.com/img/logo.svg?v=2": page("<html>", "text/html") });
    expect((await readSite("https://acme.com/", notSvg.get))!.logo).toBeNull();
  });
  it("follows redirects (each checked again), at most SITE.redirects; a redirect inside is refused", async () => {
    const hop = (to: string): Got => ({ status: 301, location: to, type: "", body: new Uint8Array() });
    const w = web({ "http://acme.com/": hop("https://acme.com/"), "https://acme.com/": hop("/home"), "https://acme.com/home": page("<title>Home</title>") });
    expect((await readSite("http://acme.com/", w.get))!.url).toBe("https://acme.com/home");
    const inside = web({ "https://acme.com/": hop("http://169.254.169.254/latest/meta-data/") });
    expect(await readSite("https://acme.com/", inside.get)).toBeNull();
    expect(inside.asked).toEqual(["https://acme.com/"]);
    const loop = web({ "https://a.com/": hop("https://b.com/"), "https://b.com/": hop("https://a.com/") });
    expect(await readSite("https://a.com/", loop.get)).toBeNull();
    expect(loop.asked.length).toBeLessThanOrEqual(SITE.redirects + 1);
  });
  it("at most SITE.requests requests in all", async () => {
    const hop = (to: string): Got => ({ status: 302, location: to, type: "", body: new Uint8Array() });
    const html = `<link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css"><img class="logo" src="/l.svg">`;
    const w = web({ "https://acme.com/": hop("https://acme.com/1"), "https://acme.com/1": hop("https://acme.com/2"), "https://acme.com/2": page(html), "https://acme.com/a.css": page("a{}", "text/css"), "https://acme.com/b.css": page("b{}", "text/css"), "https://acme.com/l.svg": page("<svg></svg>", "image/svg+xml") });
    await readSite("https://acme.com/", w.get);
    expect(w.asked.length).toBe(SITE.requests);
  });
  it("nothing usable: refused address, not HTML, an error page, a failed fetch", async () => {
    expect(await readSite("http://localhost/", web({}).get)).toBeNull();
    expect(await readSite("https://acme.com/", web({ "https://acme.com/": page("{}", "application/json") }).get)).toBeNull();
    expect(await readSite("https://acme.com/", web({ "https://acme.com/": { status: 404, type: "text/html", body: enc("no") } }).get)).toBeNull();
    expect(await readSite("https://acme.com/", web({}).get)).toBeNull();
    expect(await readSite("https://acme.com/", web({ "https://acme.com/": { status: 301, type: "", body: new Uint8Array() } }).get)).toBeNull();
    // A stylesheet that fails or isn't CSS is skipped; the page still reads.
    const w = web({ "https://acme.com/": page('<title>T</title><link href="/x"><link rel="stylesheet"><img><img class="logo"><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css">'), "https://acme.com/b.css": page("<html>", "text/html") });
    expect((await readSite("https://acme.com/", w.get))!.title).toBe("T");
  });
});

describe("page parts", () => {
  it("colours: #rgb, #rrggbb and rgb(); greys are never brand colours; at most 5", () => {
    expect(hexesIn("#abc #A1B2C3 rgb(300, 0, 10) rgba(1,2,3,0.5)")).toEqual(["#AABBCC", "#A1B2C3", "#FF000A", "#010203"]);
    expect(coloursOf("", "a{color:#000;background:#fff;border:#777}", null)).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) => `--brand-${i}: #${(i + 1).toString(16).repeat(2)}0000;`).join("");
    expect(coloursOf("", many, null)).toHaveLength(5);
    expect(coloursOf('<meta name="theme-color" content="#222">', "", null)).toEqual([]);
  });
  it("the logo: scripts, handlers, outside links and comments gone; too big or not an SVG is no logo", () => {
    expect(cleanSvg(`<svg onclick='x()'><!-- c --><use xlink:href="#a"/><image href='https://x/y.png'/><foreignObject><div/></foreignObject></svg>`)).toBe('<svg><use xlink:href="#a"/><image/></svg>');
    expect(cleanSvg("<div></div>")).toBeNull();
    expect(cleanSvg(`<svg>${"x".repeat(SITE.logoBytes)}</svg>`)).toBeNull();
  });
  it("page words: headings, paragraphs and list items only, cut to SITE.text", () => {
    expect(pageText("<h2>Why <b>us</b></h2><div>skip</div><noscript><p>no</p></noscript><template><p>t</p></template><p>Fast &amp; cheap&nbsp;now &quot;ok&quot; &#39;yes&apos; &lt;tag&gt;</p>")).toBe("Why us\nFast & cheap now \"ok\" 'yes' <tag>");
    expect(pageText(`<p>${"word ".repeat(2000)}</p>`).length).toBe(SITE.text);
  });
});

describe("the real GET (node http)", () => {
  let server: http.Server, base = "";
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/big") { res.writeHead(200, { "content-type": "text/html" }); res.end("x".repeat(SITE.bytes + 10)); return; }
      if (req.url === "/moved") { res.writeHead(301, { location: "/" }); res.end(); return; }
      if (req.url === "/bare") { res.writeHead(204); res.end(); return; }
      if (req.url === "/cut") { res.writeHead(200, { "content-type": "text/html" }); res.write("partial"); setTimeout(() => res.socket?.destroy(), 20); return; }
      res.writeHead(200, { "content-type": "text/html" }); res.end("<title>Local</title>");
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

  const ctl = () => AbortSignal.timeout(3000);
  it("reads a page, a redirect, and only the first SITE.bytes of a bigger body (private check swapped out for the test server)", async () => {
    const get = nodeGet(() => false);
    expect(await get(new URL(`${base}/`), ctl())).toMatchObject({ status: 200, type: "text/html" });
    expect(await get(new URL(`${base}/moved`), ctl())).toMatchObject({ status: 301, location: "/" });
    expect(await get(new URL(`${base}/bare`), ctl())).toMatchObject({ status: 204, type: "" });
    expect((await get(new URL(`${base}/big`), ctl())).body.length).toBe(SITE.bytes); // seen live: supabase.com's page is over 1 MB
    await expect(get(new URL(`${base}/cut`), ctl())).rejects.toThrow(); // the connection dropped mid-page
  });
  it("by default a name resolving to a private address is refused at connect time", async () => {
    const port = (server.address() as AddressInfo).port;
    await expect(nodeGet()(new URL(`http://localhost:${port}/`), ctl())).rejects.toThrow("private_address");
    await expect(nodeGet()(new URL(`https://localhost:${port}/`), ctl())).rejects.toThrow("private_address");
  });
  it("the lookup: errors pass through; all:true gets every address; one address otherwise", async () => {
    const look = publicLookup(() => false);
    const call = (host: string, opts: object) => new Promise<unknown[]>((ok) => look(host, opts as never, (...a: unknown[]) => ok(a)));
    expect((await call("no-such-host.invalid", {}))[0]).toBeTruthy();
    const all = await call("localhost", { all: true });
    expect(all[0]).toBeNull();
    expect(Array.isArray(all[1])).toBe(true);
    const one = await call("localhost", {});
    expect(typeof one[1]).toBe("string");
  });
});
