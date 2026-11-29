// /privacy and /terms: one column of plain text in the site's look, the way back at the top.
import Link from "next/link";
import type { LegalDoc } from "@/site/legal";
import { siteFonts } from "./fonts";
import { Logo } from "./Logo";

export function LegalPage({ doc }: { doc: LegalDoc }) {
  return (
    <div data-site className={`${siteFonts} min-h-dvh px-6 py-6 sm:px-10`}>
      <Link href="/" aria-label="Chalkify home" className="inline-block w-max rounded-lg"><Logo /></Link>
      <main id="main" className="mx-auto max-w-[640px] py-16">
        <h1 className="text-[clamp(32px,4vw,44px)] font-medium leading-[1.08] tracking-[-0.035em] text-s-ink">{doc.title}</h1>
        <p className="mt-2 text-[14px] text-s-muted">Last updated {doc.updated}</p>
        <p className="mt-6 text-[16.5px] leading-[1.6] text-s-ink-2">{doc.intro}</p>
        {doc.sections.map((s) => (
          <section key={s.heading} className="mt-10">
            <h2 className="text-[18px] font-medium text-s-ink">{s.heading}</h2>
            <ul className="mt-3 flex flex-col gap-2.5">
              {s.body.map((p) => <li key={p} className="text-[15.5px] leading-[1.6] text-s-ink-2">{p}</li>)}
            </ul>
          </section>
        ))}
      </main>
    </div>
  );
}
