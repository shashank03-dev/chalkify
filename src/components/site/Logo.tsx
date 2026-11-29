// The mark: a stick of chalk still drawing its line, with an amber spark. `draw` plays the line on once, in stop motion,
// then the spark pops. The lockup sets the drawing a little larger in its tile than the favicon does, so it reads at nav
// size, with a condensed wordmark that matches the site's headings, bevelled and shining (.s-wordmark). Hovering the lockup
// makes the spark hop and the shine cross again.
// src/app/icon.svg and src/app/apple-icon.png are the same drawing; change them together.
import { BRAND } from "@/config/brand";

/** The chalk line, ending under the chalk's tip. */
export const STROKE = "M10.5 46.5C15.5 46.5 18.5 35.5 24 35.5C29.5 35.5 26 47.5 31.5 47.5C34 47.5 35.2 42.5 36.2 39.6";

/** The drawing without its tile, in a 64 x 64 box. `.logo-ink` is the line, `.logo-dot` the spark (both animated). */
export function MarkArt({ strokeWidth = 4.4, pathLength }: { strokeWidth?: number; pathLength?: number }) {
  return (
    <g transform="translate(0.5 1.8)">
      <path className="logo-ink" pathLength={pathLength} d={STROKE} fill="none" stroke="#fcfbf7" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      <g fill="#fcfbf7" opacity={0.7}><circle cx="41.6" cy="44.2" r="1.1" /><circle cx="44.8" cy="41.2" r="0.8" /><circle cx="40.6" cy="48.2" r="0.7" /></g>
      <g transform="translate(36.6 38.4) rotate(-56)">
        <path d="M5 -4.8H23.4A2.6 2.6 0 0 1 26 -2.2V2.2A2.6 2.6 0 0 1 23.4 4.8H5L1 1.8Q0 0 1 -1.8Z" fill="#fcfbf7" />
        <path d="M5 1.8H26V2.2A2.6 2.6 0 0 1 23.4 4.8H5L1 1.8Z" fill="#d4d6f4" />
      </g>
      <g className="logo-dot" stroke="#ffb020" strokeWidth="3" strokeLinecap="round">
        <path d="M30.6 26.4L26.6 25" /><path d="M33.6 20.6L31 17.4" /><path d="M39.6 17.6L39.4 13.6" />
      </g>
    </g>
  );
}

export function LogoMark({ className, draw = false, large = false }: { className?: string; draw?: boolean; large?: boolean }) {
  // `large`: the drawing scaled up about the tile's centre so it fills more of a small tile.
  const g = large ? "translate(32 32) scale(1.1) translate(-32 -32)" : undefined;
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false" data-draw={draw ? "" : undefined}>
      <rect width="64" height="64" rx="17" fill="#3b3fd8" />
      <g transform={g}>
        <MarkArt pathLength={1} />
      </g>
    </svg>
  );
}

export function Logo({ draw = false, tone = "ink" }: { draw?: boolean; tone?: "ink" | "chalk" }) {
  return (
    <span className="s-logo inline-flex items-center gap-2.5">
      <LogoMark className="size-[30px] shrink-0" draw={draw} large />
      <span data-text={BRAND.name} className={`s-wordmark ${tone === "chalk" ? "s-wordmark-chalk" : ""} text-[20px] font-[650] leading-none tracking-[-0.025em] [font-stretch:88%]`}>{BRAND.name}</span>
    </span>
  );
}
