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
      undone: "Removed the last drawing",
      nothing_to_undo: "Nothing to undo",
      draw_failed: "Could not draw that",
    },
    preview: { add: "Add", skip: "Skip", addLabel: "Add this drawing (Tab)", skipLabel: "Skip this drawing (Esc)" },
    keysHint: "Tab add · Esc skip · Z undo",
  },
} as const;
