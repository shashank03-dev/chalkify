// @vitest-environment jsdom
// Markup from a board document is cut down to drawing before the page shows it (a shared board can come from anyone);
// everything the board draws itself comes through unchanged.
import { describe, expect, it, vi } from "vitest";
// tldraw reads matchMedia when it loads; jsdom has none.
vi.hoisted(() => { window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia; });
import { safeSvg } from "@/canvas/safeSvg";
import { buildShape, ringShape } from "@/board/tldrawPort";
import { connector, orLink } from "@/board/compose";
import { recapSvg } from "@/demo/closing";
import { flowSvg } from "@/canvas/animation/meaning";
import { handMarkup } from "@/canvas/handwriting/handwriting";
import { lookOf, morphSvg, openingSvg, type OpeningCues } from "@/demo/opening";
import { formulaMarkup } from "@/export/shapeSvg";
import { placeFormula, toFormulaShape } from "@/layout/formula";
import { grainFilter } from "@/library/design";
import { buildSketch } from "@/library/sketch";

/** The markup as the page itself would read it back (same parser), with nothing removed. */
const asRead = (markup: string, inSvg = false) => {
  const t = document.createElement("template");
  t.innerHTML = inSvg ? `<svg>${markup}</svg>` : markup;
  return inSvg ? (t.content.firstChild as Element).innerHTML : t.innerHTML;
};
const svgOf = (item: Parameters<typeof buildShape>[0]) => String(buildShape(item, "seed")!.props.svg);
const CUES: OpeningCues = { product: "Chalkify", brand: "#3B3FD8", lineCues: [], problem: "Boring slides", line: "You talk, it draws", logo: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#3B3FD8"/></svg>' };

describe("safeSvg: the board's own drawings pass unchanged", () => {
  it.each([
    ["doodle", svgOf({ kind: "doodle", doodle: "heart", title: "Heart" })],
    ["picture diagram", svgOf({ kind: "diagram", title: "Water", nodes: [{ id: "s", label: "sea", icon: "sea" }, { id: "c", label: "clouds", icon: "cloud" }], edges: [{ from: "s", to: "c", label: "rises" }] })],
    ["sketch", svgOf({ kind: "sketch", title: "Lemon", sketch: buildSketch("Lemon", [{ id: "lemon", label: "lemon", draw: "ellipse 200 200 110 80 bold; line 300 200 330 190", fill: "amber" }])! })],
    ["correction", svgOf({ kind: "correction", wrong: "three chambers", right: "four chambers" })],
    ["shape", svgOf({ kind: "shape", shape: "circle", title: "circle", label: "the sun" })],
    ["team with photos and logo", svgOf({ kind: "team", team: { product: "Chalkify", brand: "#3B3FD8", logo: CUES.logo, members: [{ name: "Asha Rao", role: "engineer", photo: "https://lh3.googleusercontent.com/a/x" }, { name: "Ben", photo: "/team/ben.jpg" }] } })],
    ["flow dots", flowSvg([{ from: "a", to: "b", points: [{ x: 0, y: 0 }, { x: 40, y: 10 }] }], 100, 50, "#3B3FD8")!.svg],
    ["recap row", recapSvg(["Water", "Clouds"], [{ svg: svgOf({ kind: "doodle", doodle: "heart", title: "Heart" }) }, null]).svg],
    ["arrow and the 'or' of a second take", connector({ x: 0, y: 0, w: 100, h: 80 }, { x: 400, y: 20, w: 100, h: 80 }, "sends")!.svg + orLink({ x: 0, y: 0, w: 100, h: 80 }, { x: 400, y: 20, w: 100, h: 80 })!.svg],
    ["pointing ring", ringShape({ x: 0, y: 0, w: 120, h: 60 }).svg],
  ])("%s", (_name, markup) => {
    expect(markup.length).toBeGreaterThan(50);
    expect(safeSvg(markup)).toBe(asRead(markup));
  });

  it("fragments that go inside an <svg>: handwriting, a formula with its cards, the opening and its morph, the grain filter", () => {
    const f = toFormulaShape(placeFormula({ tex: "F = m a", variables: [{ symbol: "F", meaning: "force" }] }, { bounds: [], lastStroke: { x: 0, y: 0 }, safeFrame: { x: 0, y: 0, w: 4000, h: 4000, minFontPx: 24 } }));
    for (const markup of [
      handMarkup("Photosynthesis", { fontPx: 36, maxWidth: 900, seed: "s" }),
      formulaMarkup(JSON.parse(f.payload)),
      openingSvg(lookOf(CUES, "name")!, "s").svg,
      morphSvg(lookOf(CUES, "problem")!, lookOf(CUES, "name")!, "s").svg,
      grainFilter(),
    ]) expect(safeSvg(markup, true)).toBe(asRead(markup, true));
  });
});

describe("safeSvg: what a crafted board can't put on the page", () => {
  const ok = '<svg viewBox="0 0 10 10"><path d="M0 0L10 10" stroke="currentColor"></path></svg>';

  it("scripts, event handlers and HTML go; the drawing stays", () => {
    const out = safeSvg(`<img src="x" onerror="alert(1)"><svg onload="alert(1)" viewBox="0 0 10 10"><script>alert(1)</script><path d="M0 0L10 10" stroke="currentColor" onclick="alert(1)"></path><foreignObject><div onmouseover="alert(1)">x</div></foreignObject><a href="javascript:alert(1)"><circle r="2"></circle></a><iframe src="https://evil.example"></iframe><style>*{display:none}</style><!-- note --></svg>`);
    expect(out).toBe(ok);
  });

  it("links and pictures: only references inside the drawing, inline pictures, site files and web pictures", () => {
    const out = safeSvg('<svg><image href="javascript:alert(1)"></image><image href="data:text/html,<script>alert(1)</script>"></image><image href="//evil.example/a.png"></image><image xlink:href="data:image/png;base64,AAAA"></image><image href="/stickers/cat.svg"></image><image href="https://lh3.googleusercontent.com/a"></image><use href="#a"></use><use href="https://evil.example/s.svg#a"></use><path d="M0 0" filter="url(#chalk-grain)"></path></svg>');
    expect(out).toBe('<svg><image></image><image></image><image></image><image xlink:href="data:image/png;base64,AAAA"></image><image href="/stickers/cat.svg"></image><image href="https://lh3.googleusercontent.com/a"></image><use href="#a"></use><use></use><path d="M0 0" filter="url(#chalk-grain)"></path></svg>');
  });

  it("animation may show the flow dot, never change a link or a handler; script-like values and outside styles go", () => {
    const out = safeSvg('<svg><circle r="2" opacity="0"><set attributeName="opacity" to="1"></set><set to="1"></set><set attributeName="href" to="javascript:alert(1)"></set><set attributeName="onclick" to="alert(1)"></set><animate attributeName="href" values="javascript:alert(1)"></animate></circle><g style="animation-delay:100ms"></g><g style="background:url(https://evil.example/t.png)"></g><g style="width:expression(alert(1))"></g><rect fill="java&#10;script:alert(1)" stroke="red"></rect></svg>');
    expect(out).toBe('<svg><circle r="2" opacity="0"><set attributeName="opacity" to="1"></set></circle><g style="animation-delay:100ms"></g><g></g><g></g><rect stroke="red"></rect></svg>');
  });

  it("inside an <svg>: markup that closes it early, or breaks out into HTML, is dropped", () => {
    expect(safeSvg('<path d="M0 0"></path></svg><img src="x" onerror="alert(1)">', true)).toBe('<path d="M0 0"></path>');
    expect(safeSvg('<g><p>out</p><img src="x" onerror="alert(1)"></g><path d="M1 1"></path>', true)).toBe("<g></g>");
    expect(safeSvg('<path d="M0 0" stroke=""/><img src=x onerror=alert(1)>"></path>', true)).toBe('<path d="M0 0" stroke=""></path>');
    // A stroke colour written to break out of its quotes ends as attributes, which go.
    expect(safeSvg(`<path d="M0 0" stroke="#000" onmouseover="alert(1)" x=""></path>`, true)).toBe('<path d="M0 0" stroke="#000" x=""></path>');
  });

  it("text stays text; comments and processing instructions go; the same markup twice gives the same answer", () => {
    const m = '<svg><text x="1">a &lt;b&gt; &amp; c</text><?xml-stylesheet href="x"?></svg>';
    expect(safeSvg(m)).toBe('<svg><text x="1">a &lt;b&gt; &amp; c</text></svg>');
    expect(safeSvg(m)).toBe(safeSvg(m));
    expect(safeSvg("")).toBe("");
    expect(safeSvg("just words")).toBe("just words");
  });

  it("keeps a bounded memory of what it has checked", () => {
    for (let i = 0; i < 600; i++) expect(safeSvg(`<svg><rect width="${i}"></rect></svg>`)).toBe(`<svg><rect width="${i}"></rect></svg>`);
  });
});
