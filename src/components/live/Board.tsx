"use client";
// The board: tldraw, synced through the Durable Object room when a sync URL is set, local otherwise.
import { useSync } from "@tldraw/sync";
import { useEffect, type ReactNode } from "react";
import { Tldraw, type Editor, type TLAssetStore } from "tldraw";
import "tldraw/tldraw.css";
import type { ServiceStatus } from "@contracts/types";
import { en } from "@/i18n/en";
import { CHALK_SHAPE_UTILS } from "@/canvas/shapes/ChalkShapes";

// TODO(Chalkify): upload board assets to R2 through the sync worker instead of inlining data URLs [src/components/live/Board.tsx]
const inlineAssets: TLAssetStore = {
  async upload(_asset, file) {
    const src = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
    return { src };
  },
  resolve(asset) {
    return asset.props.src;
  },
};

interface BoardProps {
  onMount: (editor: Editor) => void | (() => void);
  readOnly?: boolean;
  children?: ReactNode;
}

const licenseKey = process.env.NEXT_PUBLIC_TLDRAW_LICENSE_KEY;

export function LocalBoard({ onMount, readOnly, children }: BoardProps) {
  return (
    <Tldraw licenseKey={licenseKey} shapeUtils={CHALK_SHAPE_UTILS} onMount={(e) => {
      if (readOnly) e.updateInstanceState({ isReadonly: true });
      return onMount(e);
    }}>
      {children}
    </Tldraw>
  );
}

/** `uri` is a stable function so token rotation never re-creates the store (and the live session). */
export function SyncedBoard({ uri, onMount, readOnly, onStatus, children }: BoardProps & { uri: () => string; onStatus: (s: ServiceStatus) => void }) {
  const store = useSync({ uri, assets: inlineAssets, shapeUtils: CHALK_SHAPE_UTILS });
  const status: ServiceStatus =
    store.status === "synced-remote" ? (store.connectionStatus === "online" ? "ok" : "down") : store.status === "error" ? "down" : "degraded";
  useEffect(() => onStatus(status), [status, onStatus]);
  if (store.status === "loading") return <p className="p-6 text-muted">{en.common.loading}</p>;
  if (store.status === "error") {
    // Sync down at start: keep teaching on a local board; it merges when the room is reachable again.
    return <LocalBoard onMount={onMount} readOnly={readOnly}>{children}</LocalBoard>;
  }
  return (
    <Tldraw licenseKey={licenseKey} shapeUtils={CHALK_SHAPE_UTILS} store={store} onMount={(e) => {
      if (readOnly) e.updateInstanceState({ isReadonly: true });
      return onMount(e);
    }}>
      {children}
    </Tldraw>
  );
}
