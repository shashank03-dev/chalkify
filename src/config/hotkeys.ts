// Hotkey map (spec 4.3). One source for handlers and the "?" cheatsheet.
export type HotkeyAction =
  | "acceptGhost" | "dismissGhost" | "drawWhatISaid" | "pickAlternative" | "undoAi"
  | "toggleMute" | "cycleAnimation" | "presenterToken" | "toggleSandbox" | "toggleLock"
  | "cheatsheet" | "clickerNext" | "clickerPrev";

export interface Hotkey { action: HotkeyAction; keys: string[]; label: string }

export const HOTKEYS: Hotkey[] = [
  { action: "acceptGhost", keys: ["Tab", " "], label: "Accept ghost" },
  { action: "dismissGhost", keys: ["Escape"], label: "Dismiss ghost" },
  { action: "drawWhatISaid", keys: ["d", "b"], label: "Draw what I just said (last 20 s)" },
  { action: "pickAlternative", keys: ["1", "2", "3", "4", "5", "6", "7", "8", "9"], label: "Pick alternative from tray" },
  { action: "undoAi", keys: ["z"], label: "Undo last AI action" },
  { action: "toggleMute", keys: ["m"], label: "Mute / unmute AI listening" },
  { action: "cycleAnimation", keys: ["a"], label: "Cycle static / stop-motion / smooth" },
  { action: "presenterToken", keys: ["p"], label: "Take or pass presenter token" },
  { action: "toggleSandbox", keys: ["s"], label: "Toggle sandbox mode" },
  { action: "toggleLock", keys: ["l"], label: "Lock / unlock students' view" },
  { action: "cheatsheet", keys: ["?"], label: "Show this cheatsheet" },
  { action: "clickerNext", keys: ["PageDown"], label: "Clicker: next step / accept" },
  { action: "clickerPrev", keys: ["PageUp"], label: "Clicker: previous step" },
];
