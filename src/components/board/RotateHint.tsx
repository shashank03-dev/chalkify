"use client";
// A phone held upright on the board: a hand-drawn phone turns on its side and asks them to do the same. On Android one
// tap goes fullscreen and locks landscape; on iPhone (no lock) it waits for them to turn it, with the Rotation Lock tip.
// Leaving the board lets go of the lock and fullscreen, so the rest of the site is upright again.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { siteFonts } from "@/components/site/fonts";
import { canLock, lockLandscape, releaseLandscape, wantsLandscape } from "@/board/orientation";
import { withoutGrain } from "@/library/design";
import { iconSvg } from "@/library/icons";
import { en } from "@/i18n/en";

const t = en.board.rotate;

const subscribe = (fn: () => void) => {
  addEventListener("resize", fn);
  screen.orientation?.addEventListener?.("change", fn);
  return () => { removeEventListener("resize", fn); screen.orientation?.removeEventListener?.("change", fn); };
};
const upright = () => wantsLandscape({ w: innerWidth, h: innerHeight }, matchMedia("(pointer: coarse)").matches);

export function RotateHint() {
  const ask = useSyncExternalStore(subscribe, upright, () => false);
  const [state, setState] = useState<"idle" | "locking" | "failed">("idle");
  const lockable = useMemo(() => typeof document !== "undefined" && canLock(document as never, screen.orientation as never), []);
  // The house icon is a drawing group in a 100 x 100 box; the board's paper grain isn't on this page, so none.
  const phone = useMemo(() => `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">${withoutGrain(iconSvg("phone") ?? "")}</svg>`, []);

  // Leaving the board: upright again, out of fullscreen.
  useEffect(() => () => { void releaseLandscape(document as never, screen.orientation as never); }, []);

  if (!ask) return null;
  const go = async () => {
    setState("locking");
    setState((await lockLandscape(document as never, screen.orientation as never)) ? "idle" : "failed");
  };
  return (
    <div data-site role="dialog" aria-modal="true" aria-labelledby="rotate-title" data-testid="rotate-hint" className={`${siteFonts} rotate-hint`}>
      <div aria-hidden="true" className="rotate-phone" dangerouslySetInnerHTML={{ __html: phone }} />
      <h2 id="rotate-title" className="mt-6 text-[22px] font-medium tracking-[-0.02em] text-s-ink">{t.title}</h2>
      <p className="mt-2 max-w-[30ch] text-[15px] leading-[1.45] text-s-ink-2">{t.text}</p>
      {lockable
        ? <button type="button" onClick={() => void go()} disabled={state === "locking"} data-testid="rotate-lock" className="s-key mt-6">{state === "locking" ? t.locking : t.lock}</button>
        : <p className="mt-5 max-w-[32ch] text-[13px] leading-[1.45] text-s-muted">{t.iphone}</p>}
      {state === "failed" && <p role="alert" className="mt-3 max-w-[32ch] text-[13px] text-s-muted">{t.failed}</p>}
    </div>
  );
}
