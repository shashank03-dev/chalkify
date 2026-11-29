// The site's drawings as static SVG files (src/site/art.ts), built once at build time and cached hard: the landing
// page references them instead of inlining hundreds of KB of ink into the HTML and the React payload.
import { artFile, artNames } from "@/site/art";

export const dynamicParams = false;

export function generateStaticParams() {
  return artNames().map((name) => ({ name }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const svg = artFile((await params).name);
  if (!svg) return new Response("Not found", { status: 404 });
  return new Response(svg, {
    headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=31536000, immutable" },
  });
}
