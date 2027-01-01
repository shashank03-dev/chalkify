// The landing page (/). Always light, on soft frost; it ends on a framed chalkboard. The drawings are the
// board's own (src/site/art.ts), served as static files from /art; the page carries the boil player and crayon grain
// once for the ones it inlines, and the CSS chalk filter the chalk type falls back to without WebGL.
import type { Metadata, Viewport } from "next";
import { boilCss } from "@/canvas/animation/boil";
import { siteFonts } from "@/components/site/fonts";
import { Draws, type DrawSizes } from "@/components/site/Draws";
import { End } from "@/components/site/End";
import { Faq } from "@/components/site/Faq";
import { Footer } from "@/components/site/Footer";
import { Hero } from "@/components/site/Hero";
import { Intro } from "@/components/site/Intro";
import { Nav } from "@/components/site/Nav";
import { SmoothScroll } from "@/components/site/SmoothScroll";
import { Story, type StorySizes } from "@/components/site/Story";
import { BRAND } from "@/config/brand";
import { en } from "@/i18n/en";
import { grainFilter } from "@/library/design";
import { drawingSize } from "@/site/art";

export const metadata: Metadata = {
  title: { absolute: `${BRAND.name}: ${BRAND.tagline}` },
  description: en.site.description,
  openGraph: { title: `${BRAND.name}: ${BRAND.tagline}`, description: en.site.description, type: "website", siteName: BRAND.name },
};
export const viewport: Viewport = { themeColor: "#f6f8fc", colorScheme: "light" };

/** Chalk in CSS, for a browser without WebGL: ragged edges and gaps where the board's tooth shows through. */
const CHALK_ROUGH = `<filter id="chalk-rough" x="-5%" y="-10%" width="110%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="3" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="2.6" result="d"/><feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="1" seed="11" result="g"/><feColorMatrix in="g" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -1.6 1.55" result="gaps"/><feComposite in="d" in2="gaps" operator="in"/></filter>`;

const size = (k: string) => drawingSize(k) ?? { w: 1, h: 1 };

export default function Home() {
  const draws: DrawSizes = { lesson: size("lesson"), meeting: size("meeting"), demo: size("demo"), correct: size("correct"), take: size("take"), brand: size("brand") };
  const story: StorySizes = { heading: size("heading"), rain: size("rain"), point: size("point"), tree: size("tree") };
  return (
    <div data-site className={`${siteFonts} min-h-dvh overflow-x-clip`}>
      <Intro />
      <style dangerouslySetInnerHTML={{ __html: boilCss() }} />
      <svg width="0" height="0" aria-hidden="true" focusable="false" className="absolute" dangerouslySetInnerHTML={{ __html: `<defs>${grainFilter()}${CHALK_ROUGH}</defs>` }} />
      <SmoothScroll />
      <Nav />
      <main id="main">
        <Hero />
        <Story sizes={story} />
        <Draws sizes={draws} />
        <Faq />
        <End />
      </main>
      <Footer />
    </div>
  );
}
