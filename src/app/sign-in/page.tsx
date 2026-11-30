// Sign-in (/sign-in): one way in, Google. Beside it, on the chalkboard slate, the board a moment after you start
// talking: the water cycle drawn in, the caption of what was said, the mic listening (stageshow "stage with gutters":
// the window inset on a coloured ground, running off the bottom; one chip on its corner). The way home is at the top.
import { ArrowLeft } from "lucide-react";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { boilCss } from "@/canvas/animation/boil";
import { siteFonts } from "@/components/site/fonts";
import { GoogleButton } from "@/components/site/GoogleButton";
import { Logo } from "@/components/site/Logo";
import { SignInBoard } from "@/components/site/SignInBoard";
import { RiseBlock, RiseHeading, Words } from "@/components/site/Rise";
import { en } from "@/i18n/en";
import { grainFilter } from "@/library/design";
import { userOf } from "@/server/auth";
import { app } from "@/server/app";
import { drawingSize } from "@/site/art";
import { safeNext } from "@/site/routes";

const t = en.signIn;

export const metadata: Metadata = { title: "Sign in", description: en.site.description };
export const viewport: Viewport = { themeColor: "#f6f8fc", colorScheme: "light" };

type Search = Promise<{ next?: string | string[]; error?: string | string[] }>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function SignIn({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const next = safeNext(one(q.next));
  // Already signed in: straight on to where they were going.
  if (await userOf(app().auth, await headers())) redirect(next);
  const water = drawingSize("water") ?? { w: 1, h: 1 };
  return (
    <div data-site className={`${siteFonts} grid min-h-dvh lg:grid-cols-[minmax(460px,1fr)_1.2fr]`}>
      <style dangerouslySetInnerHTML={{ __html: boilCss() }} />
      <svg width="0" height="0" aria-hidden="true" focusable="false" className="absolute" dangerouslySetInnerHTML={{ __html: `<defs>${grainFilter()}</defs>` }} />

      <main id="main" className="flex flex-col px-5 py-5 sm:px-10 sm:py-7">
        <div className="flex items-center justify-between gap-4">
          <Link href="/" aria-label={en.site.home} className="rounded-[10px]"><Logo draw /></Link>
          <Link href="/" className="group flex h-10 items-center gap-2 rounded-[20px] pl-3 pr-4 text-[14px] font-medium text-s-ink-2 shadow-[inset_0_0_0_1px_rgb(20_19_16/0.5)] transition-colors duration-150 hover:bg-[rgb(20_19_16/0.05)] hover:text-s-ink">
            <ArrowLeft aria-hidden className="size-4 transition-transform duration-200 group-hover:-translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0" strokeWidth={1.9} />
            {t.back}
          </Link>
        </div>
        <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center py-16">
          <RiseBlock mode="load">
            <RiseHeading as="h1" label={t.title} className="s-display text-[clamp(48px,5.4vw,76px)] text-s-ink">
              <span className="block"><Words text={t.titleParts[0]} /></span>
              <span className="block"><Words text={t.titleParts[1]} className="s-serif text-s-indigo" /></span>
            </RiseHeading>
          </RiseBlock>
          <p className="mt-5 text-[17px] leading-[1.5] text-s-muted">{t.sub}</p>
          <div className="mt-10"><GoogleButton next={next} error={!!one(q.error)} /></div>
          <p className="mt-3 text-[13px] leading-[1.5] text-s-muted">
            {t.agree[0]} <Link href="/terms" className="text-s-ink-2 underline decoration-[rgb(20_19_16/0.25)] underline-offset-[3px] transition-colors hover:text-s-ink hover:decoration-current">{t.agree[1]}</Link> {t.agree[2]} <Link href="/privacy" className="text-s-ink-2 underline decoration-[rgb(20_19_16/0.25)] underline-offset-[3px] transition-colors hover:text-s-ink hover:decoration-current">{t.agree[3]}</Link>{t.agree[4]}
          </p>
        </div>
      </main>

      <aside aria-hidden="true" className="relative hidden p-3 lg:block">
        <SignInBoard size={water} />
      </aside>
    </div>
  );
}
