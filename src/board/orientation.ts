// The board wants a phone held sideways: in portrait the board is a narrow strip and the toolbars take a quarter of it.
// Where the browser allows it (Android Chrome, in fullscreen, after a tap) the board locks itself to landscape and lets
// go when they leave; iPhone Safari can't lock or go fullscreen (no element Fullscreen API, no orientation lock), so
// there the page asks them to turn the phone. Researched 2026-11-30: MDN ScreenOrientation.lock(), WebKit bug 257695.

/** A phone (touch, short side under 600 css px) held upright: ask for landscape. Tablets and laptops are left alone. */
export function wantsLandscape(view: { w: number; h: number }, coarse: boolean): boolean {
  return coarse && Math.min(view.w, view.h) < 600 && view.h > view.w;
}

interface Doc { documentElement: { requestFullscreen?: (o?: { navigationUI?: string }) => Promise<void> }; fullscreenElement?: Element | null; exitFullscreen?: () => Promise<void> }
interface Orient { lock?: (o: string) => Promise<void>; unlock?: () => void }

/** True when this browser can go fullscreen and lock the orientation (Android Chrome); false on iPhone. */
export function canLock(d: Doc, o: Orient | undefined): boolean {
  return typeof d.documentElement.requestFullscreen === "function" && typeof o?.lock === "function";
}

/** Fullscreen, then landscape. Must run from a tap. False when either is refused (then fullscreen is left again). */
export async function lockLandscape(d: Doc, o: Orient | undefined): Promise<boolean> {
  if (!canLock(d, o)) return false;
  try {
    await d.documentElement.requestFullscreen!({ navigationUI: "hide" });
    await o!.lock!("landscape");
    return true;
  } catch {
    if (d.fullscreenElement) await d.exitFullscreen?.().catch(() => undefined);
    return false;
  }
}

/** Leaving the board: back to however they hold the phone, out of fullscreen. Never throws. */
export async function releaseLandscape(d: Doc, o: Orient | undefined): Promise<void> {
  try { o?.unlock?.(); } catch { /* not locked */ }
  if (d.fullscreenElement) await d.exitFullscreen?.().catch(() => undefined);
}
