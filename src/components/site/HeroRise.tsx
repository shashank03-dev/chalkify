"use client";
// The hero comes in under the opening's wipe: while the cover is up its lines are held down, soft and see-through;
// as the stroke wipes off they rise into focus in turn and the characters hop up after them. With no opening (seen
// this visit, reduced motion) nothing is hidden and nothing moves.
import { gsap } from "gsap";
import { useEffect } from "react";
import { INTRO_REVEAL } from "./Intro";

export function HeroRise() {
  useEffect(() => {
    if (document.documentElement.dataset.intro === "seen" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lines = [...document.querySelectorAll<HTMLElement>("#top [data-rise]")];
    const chars = [...document.querySelectorAll<HTMLElement>("#top [data-rise-char]")];
    gsap.set(lines, { opacity: 0, y: 48, filter: "blur(10px)" });
    gsap.set(chars, { opacity: 0, y: 36 });
    let done = false;
    const show = () => {
      if (done) return;
      done = true;
      gsap.to(lines, { opacity: 1, y: 0, filter: "blur(0px)", duration: 1.1, ease: "expo.out", stagger: 0.09, delay: 0.2, clearProps: "opacity,transform,filter" });
      gsap.to(chars, { opacity: 1, y: 0, duration: 0.7, ease: "back.out(2.2)", stagger: 0.07, delay: 0.7, clearProps: "opacity,transform" });
    };
    addEventListener(INTRO_REVEAL, show);
    // Never leave the hero hidden if the opening is cut short.
    const safety = window.setTimeout(show, 3200);
    return () => {
      removeEventListener(INTRO_REVEAL, show);
      clearTimeout(safety);
      gsap.killTweensOf([...lines, ...chars]);
      gsap.set([...lines, ...chars], { clearProps: "opacity,transform,filter" });
    };
  }, []);
  return null;
}
