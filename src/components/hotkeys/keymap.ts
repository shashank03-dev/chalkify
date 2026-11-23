// Resolves a KeyboardEvent to a HotkeyAction from the single HOTKEYS table (spec 4.3).
import { HOTKEYS, type HotkeyAction } from "@/config/hotkeys";

export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

export function resolveHotkey(e: KeyLike): { action: HotkeyAction; index: number } | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null; // leave browser and tldraw chords alone
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  for (const h of HOTKEYS) {
    const i = h.keys.findIndex((k) => (k.length === 1 ? k.toLowerCase() : k) === key);
    if (i >= 0) return { action: h.action, index: i };
  }
  return null;
}

/** Typing in a field or editing a shape's text must never trigger hotkeys. */
export function isTypingTarget(el: EventTarget | null): boolean {
  if (!el || typeof (el as HTMLElement).closest !== "function") return false;
  const h = el as HTMLElement;
  if (h.isContentEditable) return true;
  return !!h.closest("input, textarea, select, [contenteditable='true'], [role='textbox']");
}

export function keyLabel(k: string, names: Record<string, string>): string {
  return names[k] ?? (k.length === 1 ? k.toUpperCase() : k);
}
