"use client";
// Lenis smooth scroll for the landing page, driven by GSAP's ticker so ScrollTrigger and the scroll stay in step.
// Off under reduced motion (native scroll). Anchor links (#how) glide, landing below the fixed header. `smooth()`
// hands out the running instance (Lenis's own `window.lenis` is only its version info, not the instance).
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import "lenis/dist/lenis.css";
import { useEffect } from "react";

gsap.registerPlugin(ScrollTrigger);

/** Room the fixed header takes, so an anchor lands below it. */
export const HEADER_OFFSET = -88;

let running: Lenis | null = null;
/** The running smooth scroll, or null (reduced motion, or not on this page). */
export const smooth = () => running;

export function SmoothScroll() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lenis = new Lenis({ anchors: { offset: HEADER_OFFSET }, lerp: 0.11, wheelMultiplier: 1 });
    running = lenis;
    const raf = (time: number) => lenis.raf(time * 1000);
    const onScroll = () => ScrollTrigger.update();
    lenis.on("scroll", onScroll);
    gsap.ticker.add(raf);
    gsap.ticker.lagSmoothing(0);
    // Images and fonts change heights after first layout: measure again once everything is in.
    const refresh = () => ScrollTrigger.refresh();
    window.addEventListener("load", refresh, { once: true });
    void document.fonts?.ready.then(refresh);
    return () => {
      window.removeEventListener("load", refresh);
      gsap.ticker.remove(raf);
      lenis.off("scroll", onScroll);
      lenis.destroy();
      if (running === lenis) running = null;
    };
  }, []);
  return null;
}
