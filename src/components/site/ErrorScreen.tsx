// The site's 404 and error screens: one line, one sentence, the way back. Same look as the landing page.
import Link from "next/link";
import { siteFonts } from "./fonts";
import { Logo } from "./Logo";

export function ErrorScreen({ title, sub, children }: { title: string; sub: string; children?: React.ReactNode }) {
  return (
    <div data-site className={`${siteFonts} flex min-h-dvh flex-col px-6 py-6 sm:px-10`}>
      <Link href="/" aria-label="Chalkify home" className="w-max rounded-lg"><Logo /></Link>
      <main id="main" className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center py-16">
        <h1 className="text-[clamp(30px,3.4vw,38px)] font-medium leading-[1.1] tracking-[-0.035em] text-s-ink">{title}</h1>
        <p className="mt-3 text-[16px] text-s-muted">{sub}</p>
        <div className="mt-8 flex gap-2">{children}</div>
      </main>
    </div>
  );
}
