"use client";
// The site header: one frosted-glass bar floating over the page. Logo, the page's sections, Sign in, Start free.
// A soft lamp glides behind the link under the pointer (a spring, blurred and stretched by its own speed), the
// section you are reading gets an amber dot, and over the chalkboard the glass turns dark. Below 860px the sections
// fold into a menu: three lines that cross into an X, a glass sheet whose links rise in turn. Escape, an outside
// press or picking a link closes it and gives focus back to the button.
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { en } from "@/i18n/en";
import { GLIDE, settled, stepSpring, type SpringState } from "@/site/spring";
import { SITE_ROUTES } from "@/site/routes";
import { Logo } from "./Logo";

const t = en.site.nav;
const SECTIONS = t.links.map((l) => l.href.slice(1));

/** The lamp behind the links: position and width ride springs; speed becomes blur and stretch. Owns its element's ref. */
function useLamp(bar: React.RefObject<HTMLElement | null>) {
  const lamp = useRef<HTMLSpanElement>(null);
  const st = useRef({ x: { x: 0, v: 0 } as SpringState, w: { x: 0, v: 0 } as SpringState, goal: { x: 0, w: 0 }, frame: 0, last: 0, shown: false, off: 0 });

  const to = useCallback((target: HTMLElement | null) => {
    const el = lamp.current, host = bar.current, s = st.current;
    if (!el || !host) return;
    clearTimeout(s.off);
    if (!target) { s.off = window.setTimeout(() => { el.removeAttribute("data-on"); s.shown = false; }, 120); return; }
    const a = target.getBoundingClientRect(), b = host.getBoundingClientRect();
    s.goal = { x: a.left - b.left, w: a.width };
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!s.shown || still) {
      // First hover: appear in place rather than flying in from the last spot.
      s.x = { x: s.goal.x, v: 0 }; s.w = { x: s.goal.w, v: 0 };
      el.style.width = `${s.goal.w}px`; el.style.transform = `translateX(${s.goal.x}px)`; el.style.filter = "";
      s.shown = true;
      el.setAttribute("data-on", "");
      return;
    }
    el.setAttribute("data-on", "");
    const node: HTMLSpanElement = el;
    function tick(now: number) {
      s.frame = 0;
      const dt = s.last ? (now - s.last) / 1000 : 1 / 60;
      s.last = now;
      s.x = stepSpring(s.x, s.goal.x, dt, GLIDE);
      s.w = stepSpring(s.w, s.goal.w, dt, GLIDE);
      const speed = Math.abs(s.x.v);
      node.style.width = `${s.w.x.toFixed(2)}px`;
      node.style.transform = `translateX(${s.x.x.toFixed(2)}px) scaleY(${(1 - Math.min(0.12, speed / 9000)).toFixed(3)})`;
      node.style.filter = speed > 40 ? `blur(${Math.min(5, speed / 600).toFixed(2)}px)` : "";
      if (!settled(s.x, s.goal.x) || !settled(s.w, s.goal.w)) s.frame = requestAnimationFrame(tick);
      else s.last = 0;
    }
    if (!s.frame) s.frame = requestAnimationFrame(tick);
  }, [bar]);

  useEffect(() => {
    const s = st.current;
    return () => { cancelAnimationFrame(s.frame); clearTimeout(s.off); };
  }, []);
  return { lamp, to };
}

export function Nav() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [over, setOver] = useState<"light" | "dark">("light");
  const [current, setCurrent] = useState<string | null>(null);
  const header = useRef<HTMLElement>(null);
  const links = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const sheetId = useId();
  const { lamp, to: lampTo } = useLamp(links);

  // Scrolled, and whether the bar sits over a dark (chalkboard) section.
  useEffect(() => {
    let frame = 0;
    const check = () => {
      frame = 0;
      setScrolled(scrollY > 8);
      const mid = (header.current?.getBoundingClientRect().bottom ?? 72) - 30;
      const dark = [...document.querySelectorAll<HTMLElement>("[data-nav-dark]")].some((s) => {
        const r = s.getBoundingClientRect();
        return r.top <= mid && r.bottom >= mid;
      });
      setOver(dark ? "dark" : "light");
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(check); };
    check();
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => { cancelAnimationFrame(frame); removeEventListener("scroll", onScroll); removeEventListener("resize", onScroll); };
  }, []);

  // The section in the middle of the screen is the current one.
  useEffect(() => {
    const seen = new Map<string, number>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) seen.set(e.target.id, e.isIntersecting ? e.intersectionRatio : 0);
      let best: string | null = null, top = 0;
      for (const [id, r] of seen) if (r > top) { top = r; best = id; }
      setCurrent(best);
    }, { rootMargin: "-45% 0px -45% 0px", threshold: [0, 0.01, 1] });
    for (const id of SECTIONS) { const el = document.getElementById(id); if (el) io.observe(el); }
    return () => io.disconnect();
  }, []);

  // The phone menu: Escape, a press outside, or growing past the breakpoint closes it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    const onDown = (e: PointerEvent) => { if (!header.current?.contains(e.target as Node)) setOpen(false); };
    const wide = matchMedia("(min-width: 860px)");
    const onWide = () => { if (wide.matches) setOpen(false); };
    addEventListener("keydown", onKey);
    addEventListener("pointerdown", onDown);
    wide.addEventListener("change", onWide);
    return () => { removeEventListener("keydown", onKey); removeEventListener("pointerdown", onDown); wide.removeEventListener("change", onWide); };
  }, [open]);

  return (
    <header ref={header} data-scrolled={scrolled ? "" : undefined} data-over={over} className="fixed inset-x-0 top-3 z-50 px-3 sm:top-4 sm:px-4">
      {/* The sheet sits beside the bar, not inside it: a blur nested in another blur only sees the bar. */}
      <div className="relative mx-auto max-w-[1120px]">
        <div className="s-glass relative flex h-[60px] items-center rounded-[30px] pl-[18px] pr-2">
          <Link href="/" aria-label={en.site.home} className="shrink-0 rounded-[10px]">
            <Logo draw tone={over === "dark" ? "chalk" : "ink"} />
          </Link>

          <nav ref={links} aria-label={t.label} className="relative mx-auto hidden h-full items-center min-[860px]:flex" onPointerLeave={() => lampTo(null)}>
            <span ref={lamp} aria-hidden="true" className="s-nav-lamp" />
            {t.links.map((l) => (
              <a
                key={l.href}
                href={l.href}
                aria-current={current === l.href.slice(1) ? "true" : undefined}
                onPointerEnter={(e) => e.pointerType === "mouse" && lampTo(e.currentTarget)}
                onFocus={(e) => lampTo(e.currentTarget)}
                onBlur={() => lampTo(null)}
                className="s-nav-link"
              >
                {l.label}
              </a>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1 min-[860px]:ml-0">
            <span className="hidden sm:block"><Link href={SITE_ROUTES.signIn} className="s-nav-link">{t.signIn}</Link></span>
            <Link href={SITE_ROUTES.signIn} className={`flex h-11 items-center rounded-[22px] px-5 text-[14.5px] font-medium transition-[transform,background-color] duration-150 active:scale-[0.97] ${over === "dark" ? "bg-s-chalk text-s-ink hover:bg-white" : "bg-s-ink text-s-chalk hover:bg-[#2a2823]"}`}>
              {t.start}
            </Link>
            <button
              ref={button}
              type="button"
              aria-label={t.menu}
              aria-expanded={open}
              aria-controls={sheetId}
              onClick={() => setOpen((o) => !o)}
              className="grid size-11 place-items-center rounded-[22px] transition-colors duration-150 hover:bg-[rgb(20_19_16/0.06)] min-[860px]:hidden"
            >
              <span className="s-burger" aria-hidden="true"><i /><i /><i /></span>
            </button>
          </div>
        </div>

        <nav
          id={sheetId}
          aria-label={t.label}
          data-open={open ? "" : undefined}
          inert={!open}
          className="s-sheet s-glass absolute inset-x-0 top-[calc(100%+8px)] rounded-[26px] p-2 min-[860px]:hidden"
        >
          <ul className="w-full">
            {[...t.links, { href: SITE_ROUTES.signIn, label: t.signIn }].map((l, i) => (
              <li key={l.href} style={{ "--i": i } as React.CSSProperties}>
                <a href={l.href} onClick={() => setOpen(false)} className="flex h-14 items-center justify-between rounded-[18px] px-4 text-[26px] font-bold uppercase leading-none tracking-[-0.01em] [font-stretch:75%] transition-colors duration-150 hover:bg-[color-mix(in_srgb,currentColor_7%,transparent)]">
                  {l.label}
                  <span aria-hidden="true" className="text-[15px] font-medium normal-case text-s-muted [font-stretch:100%]">0{i + 1}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
