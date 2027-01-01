import { ImageResponse } from "next/og";
import { BRAND } from "@/config/brand";

// The picture a shared link shows (Open Graph and, through twitter-image.tsx, X): the tagline over a board that drew
// a small diagram while someone talked. Made once at build time.
export const alt = `${BRAND.name}: ${BRAND.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const INK = "#0b0e13", INDIGO = "#3b3fd8", PAPER = "#fcfdff", MUTED = "#5b6270";
const box = (label: string) => (
  <div style={{ display: "flex", padding: "12px 24px", border: `4px solid ${INK}`, borderRadius: 18, fontSize: 30, color: INK, background: "white", whiteSpace: "nowrap" }}>{label}</div>
);
const arrow = <div style={{ display: "flex", fontSize: 40, color: INDIGO }}>→</div>;

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", padding: "64px 72px", background: PAPER, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", fontSize: 38, color: INK }}>
          <span>{BRAND.name.slice(0, BRAND.nameSplit)}</span>
          <span style={{ color: INDIGO }}>{BRAND.name.slice(BRAND.nameSplit)}</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", fontSize: 112, lineHeight: 1.05, letterSpacing: -3, color: INK }}>
          <span>You talk.</span>
          <span style={{ color: INDIGO }}>The board draws.</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          {box("Your card")}{arrow}{box("Shop")}{arrow}{box("Bank")}
          <span style={{ marginLeft: 24, fontSize: 28, color: MUTED }}>Drawn as you say it.</span>
        </div>
      </div>
    ),
    size,
  );
}
