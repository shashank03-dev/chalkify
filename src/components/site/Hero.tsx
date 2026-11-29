// The first screen. A serif kicker, the line in two halves (a condensed grotesk and a light serif), a mic sticker standing in for a word, die-cut stickers you can flick, one sentence, two buttons, and the
// characters standing on a chalk line bent into a smile (src/site/slope.ts). Chalk dust drifts behind it all.
// Of these, the five helpers fly into the board below (data-actor); everywhere else they are copies.
import { ArrowRight, Clapperboard, Hand, Play, Presentation } from "lucide-react";
import Link from "next/link";
import { en } from "@/i18n/en";
import { HERO_IDS } from "@/site/cast";
import { CHAR_SHARE, SLOPE_BOX, slopePath, standOn } from "@/site/slope";
import { SITE_ROUTES } from "@/site/routes";
import { Character } from "./Character";
import { Dust } from "./Dust";
import { HeroRise } from "./HeroRise";
import { Sticker } from "./Sticker";

const t = en.site.hero;
const FEET = standOn(HERO_IDS.length);

/** "You (mic) talk.": a round mic sticker sits in the line like a word. */
function MicSticker() {
  return (
    <span className="relative mx-[0.08em] inline-grid size-[0.74em] -translate-y-[0.04em] -rotate-6 place-items-center rounded-full border-[0.045em] border-white bg-s-indigo align-middle shadow-[0_0.06em_0.16em_-0.04em_rgb(20_19_16/0.5)]">
      <span className="level flex h-[0.3em] items-center gap-[0.045em]">
        {[0.45, 1, 0.7, 0.9, 0.4].map((h, i) => <i key={i} className="w-[0.045em] rounded-full bg-white" style={{ height: `${h * 100}%` }} />)}
      </span>
    </span>
  );
}

const SLIDES = (
  <span className="s-cut rounded-[14px] bg-s-card py-2 pl-2.5 pr-3.5 text-[19px] text-s-ink">
    <span className="relative grid size-7 place-items-center">
      <Presentation aria-hidden className="size-6" strokeWidth={1.8} />
      <span className="absolute h-[2.5px] w-8 rotate-[-38deg] rounded-full bg-s-red" />
    </span>
    {t.stickers.slides}
  </span>
);
const MP4 = (
  <span className="s-cut size-[86px] flex-col justify-center !gap-1 rounded-full bg-s-indigo text-[20px] text-white">
    <Clapperboard aria-hidden className="size-[22px]" strokeWidth={1.9} />
    {t.stickers.mp4}
  </span>
);
const HANDS = (
  <span className="s-cut rounded-full bg-s-amber py-2.5 pl-3 pr-4 text-[19px] text-s-ink">
    <Hand aria-hidden className="size-5" strokeWidth={2} />
    {t.stickers.hands}
  </span>
);

export function Hero() {
  return (
    <section id="top" aria-label={t.label} className="relative z-20 flex min-h-[100svh] flex-col">
      <div aria-hidden="true" className="s-grain absolute inset-0 -z-10 overflow-hidden">
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(58% 46% at 50% 0%, rgb(59 63 216 / 0.13), transparent 72%), radial-gradient(38% 42% at 6% 96%, rgb(255 176 32 / 0.13), transparent 70%), radial-gradient(30% 36% at 96% 64%, rgb(59 63 216 / 0.07), transparent 70%)",
          }}
        />
        <Dust mode="drift" count={150} className="absolute inset-0 size-full" />
      </div>
      <HeroRise />

      <div className="relative mx-auto flex w-full max-w-[1280px] flex-1 flex-col items-center px-4 pt-[clamp(118px,16vh,168px)] text-center sm:px-6">
        <p data-rise className="s-serif text-[clamp(19px,1.8vw,25px)] italic leading-tight tracking-[-0.01em] text-s-ink-2">{t.kicker}</p>

        <div className="relative mt-[clamp(14px,2.2vh,24px)] max-w-full">
          <h1 className="s-display text-[clamp(50px,8.7vw,148px)] text-s-ink">
            <span className="sr-only">{t.label}</span>
            <span aria-hidden="true">
              <span data-rise className="block">
                {t.line1[0]}
                <MicSticker />
                {t.line1[1]}
              </span>
              <span data-rise className="block">
                {t.line2[0]} <span className="s-serif text-s-indigo">{t.line2[1]}</span>
              </span>
            </span>
          </h1>
          <Sticker className="hidden lg:block" style={{ left: "-13%", top: "-26%" }} tilt={-9}>{SLIDES}</Sticker>
          <Sticker className="hidden lg:block" style={{ right: "-9%", top: "-30%" }} tilt={8}>{MP4}</Sticker>
          <Sticker className="hidden lg:block" style={{ right: "-14%", bottom: "-24%" }} tilt={-6}>{HANDS}</Sticker>
        </div>

        <p data-rise className="mt-[clamp(20px,3vh,32px)] max-w-[33em] text-[clamp(16px,1.35vw,19px)] leading-[1.5] text-s-muted">{t.sub}</p>

        <div data-rise className="mt-[clamp(22px,3.4vh,36px)] flex flex-wrap items-center justify-center gap-3">
          <Link href={SITE_ROUTES.signIn} className="s-btn s-btn-ink">
            {t.start}
            <span className="s-btn-badge" aria-hidden="true">
              <ArrowRight className="size-[18px]" strokeWidth={2.2} />
              <ArrowRight className="size-[18px]" strokeWidth={2.2} />
            </span>
          </Link>
          <a href="#how" className="s-btn s-btn-glass">
            <span aria-hidden="true" className="s-glass" />
            <span className="s-ring-wrap" aria-hidden="true">
              <span className="s-btn-badge"><Play className="ml-0.5 size-4 fill-current" strokeWidth={0} /></span>
              <svg className="s-chalk-ring" viewBox="0 0 62 62" focusable="false">
                <path pathLength={1} d="M33 4.5C47 4 57.5 14.5 57 30C56.5 45.5 45 57.5 30 57C15 56.5 4.5 45 5 30.5C5.5 16 16.5 5.5 36 6.5" />
                <path pathLength={1} d="M28 7C42 5.5 55 15 55.5 31C56 46 44 55.5 29.5 55" />
              </svg>
            </span>
            {t.watch}
          </a>
        </div>

        <div data-rise className="mt-8 flex items-center justify-center gap-3 lg:hidden" aria-hidden="true">
          <span className="scale-[0.82] -rotate-6">{SLIDES}</span>
          <span className="scale-[0.82] rotate-3">{HANDS}</span>
        </div>
      </div>

      <div className="pointer-events-none relative mx-auto mt-6 w-full max-w-[980px] px-4 lg:-mt-[clamp(60px,9vw,140px)] pb-[clamp(16px,3vh,32px)]">
        <div className="relative w-full" style={{ aspectRatio: `${SLOPE_BOX.w} / ${SLOPE_BOX.h}` }}>
          <svg aria-hidden="true" focusable="false" viewBox={`0 0 ${SLOPE_BOX.w} ${SLOPE_BOX.h}`} className="absolute inset-0 size-full text-s-ink/20">
            <path d={slopePath()} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {HERO_IDS.map((id, n) => (
            <div
              key={id}
              data-actor={id}
              data-rise-char
              className="pointer-events-auto absolute -translate-x-1/2 -translate-y-[94%]"
              style={{ left: `${FEET[n]!.x}%`, top: `${FEET[n]!.y}%`, width: `max(${CHAR_SHARE * 100}%, 42px)` }}
            >
              <Character id={id} />
            </div>
          ))}
        </div>
        {/* The row rises over the buttons on a wide screen: only the characters take the pointer, the box and line do not. */}
      </div>
    </section>
  );
}
