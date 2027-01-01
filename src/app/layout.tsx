import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { BRAND } from "@/config/brand";
import { introScript } from "@/components/site/Intro";
import { en } from "@/i18n/en";
import "@/styles/theme.css";

// The app's fonts. Not preloaded: every page would fetch them first, and on the landing page (which uses the site
// fonts, src/components/site/fonts.ts) they only compete with its render-blocking CSS. The app's pages load them as
// their CSS asks, shown in a fallback font until then (swap).
const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-inter", display: "swap", preload: false });
const space = Space_Grotesk({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-space-grotesk", display: "swap", preload: false });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains-mono", display: "swap", preload: false });

export const metadata: Metadata = {
  title: { default: BRAND.name, template: `%s · ${BRAND.name}` },
  description: BRAND.tagline,
  applicationName: BRAND.name,
  // Link previews need absolute image URLs on a host that serves this app. On Vercel that is the project's production
  // address (a system variable Vercel sets itself); BRAND.domain is kept for builds elsewhere.
  metadataBase: new URL(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL ?? BRAND.domain}`),
  openGraph: { siteName: BRAND.name, type: "website" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FCFBF7" },
    { media: "(prefers-color-scheme: dark)", color: "#131418" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Before first paint, <html> is marked when the landing's opening has played this visit (or motion is reduced), so
    // it never flashes. The mark is made before React hydrates, so React must not treat it as a mismatch. The script
    // lives here, not in the page: the root layout is never re-rendered on client navigation, a page would be.
    <html lang="en" className={`${inter.variable} ${space.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: introScript }} />
      </head>
      <body className="min-h-dvh overflow-hidden bg-paper text-ink">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">
          {en.nav.skip}
        </a>
        {children}
        {/* Not in dev: there it loads a debug copy from Vercel's CDN, which the CSP blocks. */}
        {process.env.NODE_ENV === "production" && <Analytics />}
      </body>
    </html>
  );
}
