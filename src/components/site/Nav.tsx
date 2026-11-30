"use client";
// The site header: three pieces floating over the page. The logo on its own on the left, Sign in and Start free on a
// glass pill on the right, and in the middle a round ink keycap: "Menu", and a chip that rolls to the section
// you are reading. Pressing it morphs the keycap itself into the menu: one shape grows to the panel's size and rounds
// off while its ink thaws into frosted glass and a sheen crosses it; the links arrive in turn and a round lamp glides
// behind the one under the pointer on a spring, blurred and squashed by its own speed. Closing runs it backwards.
// Over the chalkboard the pieces turn to slate and chalk. Escape, an outside press or picking a link closes the menu
// and gives focus back to the keycap.
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { en } from "@/i18n/en";
import { GLIDE, settled, stepSpring, type SpringState } from "@/site/spring";
import { SITE_ROUTES } from "@/site/routes";
import { Logo } from "./Logo";
import { useSignedIn } from "./useSignedIn";

const t = en.site.nav;
const SECTIONS = t.links.map((l) => l.href.slice(1));

/** The lamp behind the panel's links: its top and height ride springs; speed becomes blur and squash. */
function useLamp(list: React.RefObject<HTMLElement | null>) {
  const lamp = useRef<HTMLSpanElement>(null);
  const st = useRef({ y: { x: 0, v: 0 } as SpringState, h: { x: 0, v: 0 } as SpringState, goal: { y: 0, h: 0 }, frame: 0, last: 0, shown: false, off: 0 });

  const to = useCallback((target: HTMLElement | null) => {
    const el = lamp.current, host = list.current, s = st.current;
    if (!el || !host) return;
    clearTimeout(s.off);
    if (!target) { s.off = window.setTimeout(() => { el.removeAttribute("data-on"); s.shown = false; }, 90); return; }
    const a = target.getBoundingClientRect(), b = host.getBoundingClientRect();
    s.goal = { y: a.top - b.top, h: a.height };
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.setAttribute("data-on", "");
    if (!s.shown || still) {
      // First hover: appear in place (it scales up from the link) rather than flying in from the last spot.
      s.y = { x: s.goal.y, v: 0 }; s.h = { x: s.goal.h, v: 0 };
      el.style.height = `${s.goal.h}px`; el.style.transform = `translateY(${s.goal.y}px)`; el.style.filter = "";
      s.shown = true;
      return;
    }
    const node: HTMLSpanElement = el;
    function tick(now: number) {
      s.frame = 0;
      const dt = s.last ? (now - s.last) / 1000 : 1 / 60;
      s.last = now;
      s.y = stepSpring(s.y, s.goal.y, dt, GLIDE);
      s.h = stepSpring(s.h, s.goal.h, dt, GLIDE);
      const speed = Math.abs(s.y.v);
      node.style.height = `${s.h.x.toFixed(2)}px`;
      node.style.transform = `translateY(${s.y.x.toFixed(2)}px) scaleX(${(1 - Math.min(0.06, speed / 16000)).toFixed(3)})`;
      node.style.filter = speed > 60 ? `blur(${Math.min(3, speed / 900).toFixed(2)}px)` : "";
      if (!settled(s.y, s.goal.y) || !settled(s.h, s.goal.h)) s.frame = requestAnimationFrame(tick);
      else { s.last = 0; node.style.filter = ""; }
    }
    if (!s.frame) s.frame = requestAnimationFrame(tick);
  }, [list]);

  useEffect(() => {
    const s = st.current;
    return () => { cancelAnimationFrame(s.frame); clearTimeout(s.off); };
  }, []);
  return { lamp, to };
}

/** The chip's words: coming in one after another from below, or (`out`) leaving upward the same way. */
function ChipWords({ text, out = false }: { text: string; out?: boolean }) {
  return (
    <span className={out ? "nav-chip-text nav-chip-out" : "nav-chip-text"}>
      {text.split(" ").map((w, i) => <span key={i} className="nav-chip-word" style={{ "--i": i } as React.CSSProperties}>{w}</span>)}
    </span>
  );
}

export function Nav() {
  const [open, setOpen] = useState(false);
  // Signed in: their picture and a way back to their talks, not Sign in / Start free. Hidden (space kept) while asking.
  const me = useSignedIn();
  // True while the menu folds back into the keycap: only then (and while opening) does the shape animate its size.
  // Closed, it follows the chip's own glide exactly, so nothing inside is ever clipped.
  const [folding, setFolding] = useState(false);
  const isOpen = useRef(false);
  const foldTimer = useRef(0);
  const setMenu = useCallback((next: boolean) => {
    if (isOpen.current === next) return;
    isOpen.current = next;
    setOpen(next);
    clearTimeout(foldTimer.current);
    setFolding(!next);
    if (!next) foldTimer.current = window.setTimeout(() => setFolding(false), 760);
  }, []);
  useEffect(() => () => clearTimeout(foldTimer.current), []);
  const [scrolled, setScrolled] = useState(false);
  const [over, setOver] = useState<"light" | "dark">("light");
  // The section being read, and the one before it (its words leave the chip as the new ones come in).
  const [sec, setSec] = useState<{ now: string | null; prev: string | null }>({ now: null, prev: null });
  const current = sec.now;
  const chip = useRef<HTMLSpanElement>(null);
  const header = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const { lamp, to: lampTo } = useLamp(list);
  const label = (id: string | null) => t.links.find((l) => l.href.slice(1) === id)?.label ?? "";
  const here = label(current), before = label(sec.prev);

  // The chip's width glides to fit the new words instead of jumping.
  useLayoutEffect(() => {
    const el = chip.current, text = el?.querySelector<HTMLElement>(".nav-chip-text");
    if (!el || !text) return;
    el.style.width = here ? `${Math.ceil(text.scrollWidth) + 28}px` : "0px";
  }, [here]);

  // The morph's two sizes: the keycap's own width (it changes with the chip) and the open menu's height.
  useLayoutEffect(() => {
    const host = menu.current, r = row.current, p = sheet.current;
    if (!host || !r || !p) return;
    const size = () => {
      host.style.setProperty("--cw", `${Math.ceil(r.offsetWidth)}px`);
      host.style.setProperty("--ph", `${Math.ceil(p.offsetHeight + p.offsetTop)}px`);
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(r);
    ro.observe(p);
    return () => ro.disconnect();
  }, []);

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
      setSec((s) => (s.now === best ? s : { now: best, prev: s.now }));
    }, { rootMargin: "-45% 0px -45% 0px", threshold: [0, 0.01, 1] });
    for (const id of SECTIONS) { const el = document.getElementById(id); if (el) io.observe(el); }
    return () => io.disconnect();
  }, []);

  // The panel: Escape or a press outside closes it.
  useEffect(() => {
    if (!open) { lampTo(null); return; }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(false); button.current?.focus(); } };
    const onDown = (e: PointerEvent) => { if (!header.current?.contains(e.target as Node)) setMenu(false); };
    addEventListener("keydown", onKey);
    addEventListener("pointerdown", onDown);
    return () => { removeEventListener("keydown", onKey); removeEventListener("pointerdown", onDown); };
  }, [open, lampTo, setMenu]);

  return (
    <header ref={header} data-scrolled={scrolled ? "" : undefined} data-over={over} data-menu={open ? "open" : undefined} className="fixed inset-x-0 top-3 z-50 px-3 sm:top-4 sm:px-4">
      <div data-over-tone className="relative mx-auto grid h-[52px] max-w-[1180px] grid-cols-[1fr_auto_auto] items-center gap-2 min-[420px]:grid-cols-[1fr_auto_1fr] min-[420px]:gap-0">
        <Link href="/" aria-label={en.site.home} className="justify-self-start rounded-[10px] pl-1">
          <Logo draw tone={over === "dark" ? "chalk" : "ink"} />
        </Link>

        <div ref={menu} className="nav-menu order-3 justify-self-end min-[420px]:order-none min-[420px]:justify-self-center">
          <div className="nav-shell" data-open={open ? "" : undefined} data-folding={folding ? "" : undefined}>
            <span aria-hidden="true" className="nav-shell-glass" />
            <span aria-hidden="true" className="nav-shell-ink" />
            <span aria-hidden="true" className="nav-shell-sheen" />
            <span aria-hidden="true" className="nav-shell-edge" />
            <div ref={row} className="nav-pill">
              <button
                ref={button}
                type="button"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => setMenu(!isOpen.current)}
                className="nav-toggle"
              >
                <span className="nav-burger" aria-hidden="true"><i /><i /></span>
                {t.menu}
              </button>
              {/* Which section you are reading: rolls to the next one as you scroll. Decorative; the menu marks it too. */}
              <span ref={chip} className="nav-chip" aria-hidden="true" data-on={here ? "" : undefined}>
                {before && <ChipWords key={`out-${before}-${here}`} text={before} out />}
                <ChipWords key={`in-${here}`} text={here} />
              </span>
            </div>

            <div ref={sheet} id={panelId} className="nav-panel" data-open={open ? "" : undefined} inert={!open}>
              <nav aria-label={t.label}>
                <ul ref={list} className="relative" onPointerLeave={() => lampTo(null)}>
                  <span ref={lamp} aria-hidden="true" className="nav-lamp" />
                  {[...t.links, { href: SITE_ROUTES.signIn, label: t.signIn }].map((l, i) => (
                    <li key={l.label} style={{ "--i": i } as React.CSSProperties}>
                      <a
                        href={l.href}
                        aria-current={current === l.href.slice(1) ? "true" : undefined}
                        onClick={() => setMenu(false)}
                        onPointerEnter={(e) => e.pointerType === "mouse" && lampTo(e.currentTarget)}
                        onFocus={(e) => lampTo(e.currentTarget)}
                        className="nav-link"
                      >
                        <span className="nav-link-num" aria-hidden="true">0{i + 1}</span>
                        <span className="flex-1">{l.label}</span>
                        <ArrowUpRight aria-hidden className="nav-link-arrow size-[18px]" strokeWidth={2} />
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
              <div className="nav-panel-foot">
                <span>{t.foot}</span>
                <Link href={me ? SITE_ROUTES.start : SITE_ROUTES.signIn} onClick={() => setMenu(false)} className="s-key">{me ? t.open : t.start}</Link>
              </div>
            </div>
          </div>
        </div>

        {/* Phones: one row (logo, this, Menu), never a second row floating over the page; under 375 px the menu's own
            footer has it. */}
        <div className="nav-island order-2 hidden justify-self-end gap-1 p-[5px] min-[375px]:flex min-[420px]:order-none" data-pending={me === undefined ? "" : undefined}>
          <span aria-hidden="true" className="s-glass" />
          {me ? (
            <>
              <span className="hidden min-[420px]:block">
                <Link href={SITE_ROUTES.account} aria-label={t.account(me.name)} title={me.name} className="nav-me">
                  {me.image
                    // eslint-disable-next-line @next/next/no-img-element -- a Google avatar URL; next/image would need its host allow-listed for no gain
                    ? <img src={me.image} alt="" referrerPolicy="no-referrer" className="size-8 rounded-full" />
                    : <span aria-hidden className="grid size-8 place-items-center rounded-full bg-s-indigo-soft text-[14px] font-medium text-s-indigo">{me.name.slice(0, 1).toUpperCase()}</span>}
                </Link>
              </span>
              <Link href={SITE_ROUTES.start} data-testid="nav-open" className="s-key">{t.open}</Link>
            </>
          ) : (
            <>
              <span className="hidden sm:block"><Link href={SITE_ROUTES.signIn} className="s-nav-link">{t.signIn}</Link></span>
              <Link href={SITE_ROUTES.signIn} className="s-key">{t.start}</Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
