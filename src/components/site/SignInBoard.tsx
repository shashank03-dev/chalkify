"use client";
// The sign-in page's picture: the board on a slate ground, a moment after the talk began. The water cycle draws
// itself in, the caption shows what was said, the mic is listening, and the recording chip sits on the window's
// corner. Decorative (the page hides it from assistive tech).
import { en } from "@/i18n/en";
import { Stage, Window } from "@/vendor/stageshow";
import { Character } from "./Character";
import { Dust } from "./Dust";
import { InkDrawing } from "./InkDrawing";
import { LogoMark } from "./Logo";

const t = en.site.story;

export function SignInBoard({ size }: { size: { w: number; h: number } }) {
  return (
    <div className="signin-ground s-grain relative flex h-full flex-col overflow-hidden rounded-[30px]">
      <Dust mode="fall" count={380} seed={5} tone="slate" className="absolute inset-0 size-full" />
      <div className="relative flex flex-1 items-start justify-center px-[7%] pt-[8%]">
        <div className="w-full max-w-[760px]">
          <Stage width={760} height={620} className="signin-stage">
            {() => (
              <>
                <Window url={<span className="text-[12px] text-[#6b6b72]">chalkify.app/board</span>} urlShape="pill" className="signin-window" body={{ className: "dot-paper-site" }}>
                  <div className="story-strip"><LogoMark className="size-[22px]" large />{t.board}</div>
                  <div className="absolute inset-x-0 top-[64px] flex justify-center px-10 text-[#1c1d22]">
                    <InkDrawing name="water" {...size} mode="play" play className="w-full max-w-[330px]" />
                  </div>
                  <div className="story-bottom" style={{ top: 476 }}>
                    <div className="story-caption"><span>{t.steps[0].said}</span><i aria-hidden="true" /></div>
                    <div className="story-dockbar">
                      <div className="story-mic">
                        <span className="level story-level">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ height: `${30 + ((i * 37) % 70)}%` }} />)}</span>
                        <span className="story-stop"><i /></span>
                      </div>
                    </div>
                  </div>
                </Window>
                <div className="signin-chip"><span className="signin-dot" />{t.listening} · 00:42</div>
              </>
            )}
          </Stage>
        </div>
      </div>
      <div className="pointer-events-auto absolute bottom-[-18px] left-[6%] w-[96px]" data-dark>
        <Character id="mic" />
      </div>
    </div>
  );
}
