"use client";
// Handwritten text with per-glyph jitter, wobble, alternates, stroke-dash reveal and AI ink tint (A9).
import { useMemo } from "react";
import { usePrefersReducedMotion } from "../usePrefersReducedMotion";
import { aiInkTint, handFontStack, layoutHandwriting, revealDelays, teacherFontFace } from "./handwriting";

export interface HandwritingTextProps {
  text: string;
  fontPx: number;
  maxWidth?: number;
  fontUrl: string | null;
  /** Teacher ink colour; AI-written text is always tinted from it. */
  ink: string;
  ai: boolean;
  seed?: string;
  animate?: boolean;
}

export function HandwritingText({ text, fontPx, maxWidth, fontUrl, ink, ai, seed, animate = true }: HandwritingTextProps) {
  const { glyphs, width, height } = useMemo(() => layoutHandwriting(text, { fontPx, maxWidth, seed }), [text, fontPx, maxWidth, seed]);
  const delays = useMemo(() => revealDelays(glyphs.length), [glyphs.length]);
  const reduced = usePrefersReducedMotion();
  const color = ai ? aiInkTint(ink) : ink;
  const face = teacherFontFace(fontUrl);
  const reveal = animate && !reduced;
  return (
    <svg width={Math.ceil(width + fontPx)} height={Math.ceil(height + fontPx * 0.3)} role="img" aria-label={text} style={{ overflow: "visible" }}>
      {face && <style>{face}</style>}
      {reveal && <style>{`@keyframes chalk-hand-draw{from{stroke-dashoffset:60}to{stroke-dashoffset:0}}@keyframes chalk-hand-fill{from{fill-opacity:0}to{fill-opacity:1}}`}</style>}
      <g fontFamily={handFontStack(fontUrl)} fontSize={fontPx} fill={color} stroke={color} strokeWidth={reveal ? 0.6 : 0}>
        {glyphs.map((g, i) => (
          <text
            key={i}
            x={g.x}
            y={g.y}
            transform={`rotate(${g.rot.toFixed(2)} ${g.x.toFixed(1)} ${g.y.toFixed(1)}) skewX(${g.skew})`}
            style={reveal ? { strokeDasharray: 60, animation: `chalk-hand-draw 380ms ease-out ${delays[i]}ms both, chalk-hand-fill 200ms ease-in ${delays[i] + 180}ms both` } : undefined}
            fontSize={fontPx * g.scale}
          >
            {g.ch}
          </text>
        ))}
      </g>
    </svg>
  );
}
