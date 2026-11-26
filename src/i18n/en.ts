// Every UI string lives here. The product name is interpolated from BRAND, never written literally.
import { BRAND } from "@/config/brand";

export const en = {
  meta: { title: BRAND.name, description: BRAND.tagline },
  nav: { skip: "Skip to the board" },
  board: {
    label: "Board",
    start: "Start listening",
    stop: "Stop listening",
    retry: "Try again",
    status: {
      off: "Press start, then teach out loud",
      starting: "Starting the mic…",
      listening: "Listening",
      sleeping: "Listening (quiet room)",
      thinking: "Drawing…",
      connecting: "Connecting to speech service…",
      micBlocked: "Mic blocked. Allow the microphone in the address bar, then try again.",
      noMic: "No microphone found. Plug one in, then try again.",
      micError: "Could not start the mic.",
      asrDown: "Speech service unavailable.",
    },
    notice: {
      ai_busy: "AI busy: will try that line again with your next sentence",
      ai_failed: "AI could not answer that line",
      ai_quota: "AI daily limit reached: speech won’t draw until it resets. Orders like “zoom in” still work",
      undone: "Undone",
      nothing_to_undo: "Nothing to undo",
      draw_failed: "Could not draw that",
      cleared: "Board cleared. Say “undo” or press Z to bring it back",
      removed: "Removed. Say “undo” or press Z to bring it back",
      not_found: "Couldn’t find that on the board",
    },
    keysHint: "Z undo",
    /** A Demo Pack (?pack=) loaded for this board, or why it did not. */
    pack: {
      loaded: (product: string) => `Demo: ${product}`,
      failed: (problem: string) => `Demo pack didn’t load: ${problem}`,
    },
    /** The activity line: what the board did for the last thing said. */
    activity: {
      label: "What the board just did",
      drew: (w: string) => `Drew ${w}`,
      added: (w: string) => `Added to ${w}`,
      connected: (w: string) => `Arrow ${w}`,
      moved: (w: string) => `Moved ${w}`,
      resized: (w: string) => `Resized ${w}`,
      recoloured: (w: string) => `Recoloured ${w}`,
      relabelled: (w: string) => `Renamed ${w}`,
      zoomed: (w: string) => `Zoomed to ${w}`,
      erased: (w: string) => `Erased ${w}`,
      animated: { point: (w: string) => `Pointed at ${w}`, flow: (w: string) => `Showed the flow in ${w}`, spin: (w: string) => `Spun ${w}`, pulse: (w: string) => `Pulsed ${w}`, shake: (w: string) => `Shook ${w}`, grow: (w: string) => `Grew ${w}` },
      cleared: "Cleared the board",
      undid: "Took back the last step",
      camera: "Moved the view",
      unsure: "Not sure what you meant, so I left the board as it is",
      missing: "Couldn’t find that on the board",
      repeat: "Already on the board",
      failed: "Couldn’t draw that",
      whole_only: "Only whole drawings can be erased, not one part",
    },
  },
} as const;
