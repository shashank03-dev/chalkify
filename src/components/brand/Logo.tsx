// Wordmark from BRAND.name: first part in Ink, rest in Chalk Indigo, amber dot pulsing while listening.
import { BRAND } from "@/config/brand";

export function splitName(name: string, at: number): [string, string] {
  const i = Math.max(0, Math.min(name.length, at));
  return [name.slice(0, i), name.slice(i)];
}

export function Logo({ listening = false, size = 24 }: { listening?: boolean; size?: number }) {
  const [a, b] = splitName(BRAND.name, BRAND.nameSplit);
  const width = Math.round(size * 0.62 * BRAND.name.length + size * 0.9);
  return (
    <svg role="img" aria-label={BRAND.name} width={width} height={size * 1.3} viewBox={`0 0 ${width} ${size * 1.3}`}>
      <text x={0} y={size} fontFamily="var(--font-space-grotesk), sans-serif" fontWeight={700} fontSize={size}>
        <tspan fill="var(--c-ink)">{a}</tspan>
        <tspan fill="var(--c-primary)">{b}</tspan>
      </text>
      {listening && <circle className="chalk-pulse" cx={width - size * 0.3} cy={size * 0.35} r={size * 0.16} fill="var(--c-accent)" />}
    </svg>
  );
}
