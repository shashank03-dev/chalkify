"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { authClient, type AuthState } from "@/auth/client";

/** Restores the session from the refresh cookie once, then follows the shared client. */
export function useAuth(): AuthState & { ready: boolean } {
  const c = authClient();
  const state = useSyncExternalStore((cb) => c.subscribe(cb), () => c.get(), () => c.get());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    if (c.get().user) {
      queueMicrotask(() => alive && setReady(true));
    } else {
      void c.restore().finally(() => alive && setReady(true));
    }
    return () => {
      alive = false;
    };
  }, [c]);
  return { ...state, ready: ready || !!state.user };
}
