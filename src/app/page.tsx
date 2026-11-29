// The landing page (/). Always light, on chalk-cream paper; it ends on a slate chalkboard. The drawings are the
// board's own (src/site/art.ts), served as static files from /art; the page carries the boil player and crayon grain
// once for the ones it inlines, and the chalk filter the board's type is written with.
import type { Metadata, Viewport } from "next";
import { boilCss } from "@/canvas/animation/boil";
import { siteFonts } from "@/components/site/fonts";
import { Draws, type DrawSizes } from "@/components/site/Draws";
import { End } from "@/components/site/End";
import { Faq } from "@/components/site/Faq";
import { Footer } from "@/components/site/Footer";
import { Free } from "@/components/site/Free";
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
  openGraph: { title: `${BRAND.name}: ${BRAND.tagline}`, description: en.site.description, type: "website" },
};
export const viewport: Viewport = { themeColor: "#f1ede4", colorScheme: "light" };

const size = (k: string) => drawingSize(k) ?? { w: 1, h: 1 };

export default function Home() {
  const draws: DrawSizes = { lesson: size("lesson"), demo: size("demo"), correct: size("correct"), take: size("take"), brand: size("brand") };
  const story: StorySizes = { heading: size("heading"), rain: size("rain"), point: size("point"), tree: size("tree") };
  return (
    <div data-site className={`${siteFonts} min-h-dvh overflow-x-clip`}>
      <Intro />
      <style dangerouslySetInnerHTML={{ __html: boilCss() }} />
      <svg width="0" height="0" aria-hidden="true" focusable="false" className="absolute" dangerouslySetInnerHTML={{ __html: `<defs>${grainFilter()}</defs>` }} />
      <SmoothScroll />
      <Nav />
      <main id="main">
        <Hero />
        <Story sizes={story} />
        <Draws sizes={draws} />
        <Free />
        <Faq />
        <End />
      </main>
      <Footer />
    </div>
  );
}
