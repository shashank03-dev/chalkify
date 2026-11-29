// The site's two type families. Both are variable, because the headings change weight under the pointer.
//
// They stand in for the fonts extrafazant.nl uses: Helvetica Now Variable (Monotype) and Serrif (both paid). Mona Sans
// has the same weight and width axes as Helvetica Now; Newsreader is a light display serif like Serrif. With licensed
// files, swap these two loaders for next/font/local with the same `variable` names and nothing else changes.
import { Mona_Sans, Newsreader } from "next/font/google";

/** Headings (condensed, uppercase) and all body text. Axes: wght 200-900, wdth 75-125. */
export const sans = Mona_Sans({ subsets: ["latin"], axes: ["wdth"], variable: "--font-site-sans", display: "swap" });

/** The serif half of each heading. Axes: wght 200-800, opsz 6-72. */
export const serif = Newsreader({ subsets: ["latin"], axes: ["opsz"], style: ["normal", "italic"], variable: "--font-site-serif", display: "swap" });

/** Put on the root element of every site page. */
export const siteFonts = `${sans.variable} ${serif.variable}`;
