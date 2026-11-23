"use client";
import { useEffect, useRef } from "react";
import type { HotkeyAction } from "@/config/hotkeys";
import { isTypingTarget, resolveHotkey } from "./keymap";

export type HotkeyHandlers = Partial<Record<HotkeyAction, (index: number) => boolean | void>>;

/**
 * Capture-phase listener so our keys win over tldraw's tool shortcuts (d, a, l, s, ...).
 * A handler returning false lets the key fall through (e.g. Tab with no ghost keeps focus navigation).
 */
export function useHotkeys(handlers: HotkeyHandlers, opts: { enabled?: boolean; isEditing?: () => boolean } = {}) {
  const ref = useRef(handlers);
  const optsRef = useRef(opts);
  useEffect(() => {
    ref.current = handlers;
    optsRef.current = opts;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (optsRef.current.enabled === false || e.defaultPrevented) return;
      if (isTypingTarget(e.target) || optsRef.current.isEditing?.()) return;
      const hit = resolveHotkey(e);
      if (!hit) return;
      const fn = ref.current[hit.action];
      if (!fn) return;
      const handled = fn(hit.index);
      if (handled === false) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);
}
