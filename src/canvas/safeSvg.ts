// The board's drawings are SVG markup kept in the board document, and the shapes put that markup into the page as is.
// A board document can come from anyone: a share link opens another person's board, and a saved board is whatever
// its owner's browser sent. So markup from a document is cut down to drawing before it reaches the page: SVG drawing
// elements only, no scripts, event handlers, links, foreign content or style sheets. What the board draws itself
// passes through unchanged.

const SVG_NS = "http://www.w3.org/2000/svg";

/** Every element the board's drawings use (strokes, fills, grain, clips, pictures, the flow dot), and nothing that can run or link. */
const ELEMENTS = new Set([
  "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "text", "tspan", "title", "desc",
  "defs", "symbol", "use", "clipPath", "mask", "pattern", "marker", "linearGradient", "radialGradient", "stop", "image",
  "filter", "feTurbulence", "feColorMatrix", "feComposite", "feGaussianBlur", "feOffset", "feBlend", "feFlood", "feMerge",
  "feMergeNode", "feDisplacementMap", "feMorphology", "feComponentTransfer", "feFuncR", "feFuncG", "feFuncB", "feFuncA",
  "set", "animateMotion",
]);

/** What `<set>` may change (the flow dot shows itself); anything else, a link above all, is not animated. */
const SETTABLE = new Set(["opacity", "visibility", "display"]);

/**
 * A picture's source: inline raster or SVG data, a file of this site (the stickers), or a web address (a teammate's
 * photo; which hosts may load is the page's CSP's call). A picture never runs anything.
 */
const PICTURE = /^(?:data:image\/(?:png|jpe?g|gif|webp|svg\+xml)[;,]|https?:\/\/|\/(?!\/))/i;
/** Styles that load something from elsewhere or run code in old browsers. */
const BAD_STYLE = /url\s*\(\s*['"]?\s*(?!#)|expression\s*\(|javascript:|@import|behaviou?r\s*:|-moz-binding/i;

function keepAttr(tag: string, a: Attr): boolean {
  const name = a.name.toLowerCase(), value = a.value.trim();
  if (name.startsWith("on")) return false;
  if (name === "href" || name === "xlink:href") return value.startsWith("#") || (tag === "image" && PICTURE.test(value));
  if (name === "style") return !BAD_STYLE.test(value);
  return !/^(?:javascript|vbscript|data:text\/html)/i.test(value.replace(/[\s\0]/g, ""));
}

function clean(parent: ParentNode) {
  for (const node of [...parent.childNodes]) {
    if (node.nodeType === 3) continue; // text is only ever text
    const el = node as Element;
    const known = node.nodeType === 1 && el.namespaceURI === SVG_NS && ELEMENTS.has(el.localName);
    if (!known || (el.localName === "set" && !SETTABLE.has(el.getAttribute("attributeName") ?? ""))) {
      node.parentNode!.removeChild(node); // comments, CDATA, HTML, MathML, scripts, links: gone with what is inside them
      continue;
    }
    for (const a of [...el.attributes]) if (!keepAttr(el.localName, a)) el.removeAttributeNode(a);
    clean(el);
  }
}

const done = new Map<string, string>();
const KEEP = 500;

/**
 * `markup` with only drawing left in it. `inSvg`: the markup goes inside an <svg> or <g> (a fragment of its children),
 * so it is read the way the page will read it there; otherwise it is a whole <svg> going into an HTML element. Parsed
 * in an inert template: nothing in it loads or runs while it is checked.
 */
export function safeSvg(markup: string, inSvg = false): string {
  const key = `${inSvg ? 1 : 0}${markup}`;
  const hit = done.get(key);
  if (hit !== undefined) return hit;
  const t = document.createElement("template");
  t.innerHTML = inSvg ? `<svg>${markup}</svg>` : markup;
  // Inside a wrapper, only what stayed in it counts: markup that closes the <svg> early lands outside and is dropped.
  const root: ParentNode = inSvg ? (t.content.firstChild as Element) : t.content;
  clean(root);
  const out = inSvg ? (root as Element).innerHTML : t.innerHTML;
  if (done.size >= KEEP) done.delete(done.keys().next().value!);
  done.set(key, out);
  return out;
}
