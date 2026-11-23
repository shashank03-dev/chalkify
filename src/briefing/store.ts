// Topic maps: saved in the browser immediately (so class can start even if the DB is down) and
// to Supabase via /api/briefing (topic_maps + topic_nodes with pgvector embeddings).
import type { TopicMap } from "@contracts/types";

const KEY = (id: string) => `briefing:${id}`;

export interface SavedBriefing { map: TopicMap; topic: string; savedAt: number; remote: boolean }

export function saveLocal(b: SavedBriefing) {
  try {
    localStorage.setItem(KEY(b.map.lecture_id), JSON.stringify(b));
  } catch {
    /* quota exceeded: the remote copy is the source of truth */
  }
}

export function loadLocal(id: string): SavedBriefing | null {
  try {
    const v = localStorage.getItem(KEY(id));
    return v ? (JSON.parse(v) as SavedBriefing) : null;
  } catch {
    return null;
  }
}

export function listLocal(): SavedBriefing[] {
  const out: SavedBriefing[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith("briefing:")) continue;
      const v = localStorage.getItem(k);
      if (v) out.push(JSON.parse(v) as SavedBriefing);
    }
  } catch {
    return out;
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

export async function saveRemote(map: TopicMap, token: string | null, f: typeof fetch = fetch): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await f("/api/briefing", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(map),
    });
    return res.ok;
  } catch {
    return false;
  }
}
