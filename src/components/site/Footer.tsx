// The footer, under the chalkboard's ledge: the same slate, chalk dust falling through it at three depths (near
// specks big, soft and quick; far ones fine and slow). Editorial and quiet on top of that: the line, the page's own
// links in three short columns, the legal line, and the wordmark set huge across the foot in WebGL chalk (written
// when it comes into view, dust drifting off it and knocked off where the pointer rubs), cropped by the page.
import Link from "next/link";
import { BRAND } from "@/config/brand";
import { en } from "@/i18n/en";
import { SITE_ROUTES } from "@/site/routes";
import { ChalkMark } from "./Chalk";
import { Dust } from "./Dust";
import { Logo } from "./Logo";

const t = en.site.footer, nav = en.site.nav;

const COLUMNS = [
  { title: t.product, links: nav.links.map((l) => ({ href: l.href, label: l.label, page: false })) },
  { title: t.account, links: [{ href: SITE_ROUTES.signIn, label: nav.signIn, page: true }, { href: SITE_ROUTES.signIn, label: nav.start, page: true }] },
  { title: t.legal, links: [{ href: "/privacy", label: t.privacy, page: true }, { href: "/terms", label: t.terms, page: true }] },
];

export function Footer() {
  return (
    <footer data-nav-dark data-dark className="s-grain relative z-10 overflow-hidden bg-s-slate text-s-chalk">
      <Dust mode="fall" count={620} seed={21} tone="slate" className="absolute inset-0 size-full" />
      <div className="relative mx-auto max-w-[1200px] px-4 pt-20 sm:px-6 sm:pt-24">
        <div className="grid gap-12 md:grid-cols-[1.2fr_2fr]">
          <div>
            <Link href="/" aria-label={en.site.home} className="inline-block rounded-[10px]"><Logo tone="chalk" /></Link>
            <p className="s-serif mt-5 max-w-[14em] text-[clamp(26px,2.6vw,36px)] italic leading-[1.1] text-s-chalk">{t.tagline}</p>
          </div>
          <nav aria-label={t.label} className="grid grid-cols-2 gap-10 sm:grid-cols-3">
            {COLUMNS.map((c) => (
              <div key={c.title}>
                <p className="text-[12.5px] font-medium uppercase tracking-[0.1em] text-s-chalk-2/80">{c.title}</p>
                <ul className="mt-4 flex flex-col gap-2.5">
                  {c.links.map((l) => (
                    <li key={l.label}>
                      {l.page ? (
                        <Link href={l.href} className="foot-link">{l.label}</Link>
                      ) : (
                        <a href={l.href} className="foot-link">{l.label}</a>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="mt-16 flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-6 text-[13.5px] text-s-chalk-2">
          <p>{t.rights}</p>
          <a href="#top" className="foot-link">{t.top} ↑</a>
        </div>
      </div>
      <ChalkMark text={BRAND.name} className="foot-mark s-display relative mt-6 select-none text-center" />
    </footer>
  );
}
