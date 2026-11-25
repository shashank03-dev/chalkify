import { describe, expect, it } from "vitest";
import { activityText, didText } from "@/components/board/ActivityLine";
import { MOTIONS } from "@/board/plan";
import type { Did } from "@/board/session";

describe("activity line text", () => {
  it("every result the session can report has its own plain words", () => {
    const named = ["drew", "added", "connected", "moved", "resized", "recoloured", "relabelled", "zoomed", "erased"] as const;
    const bare = ["cleared", "undid", "camera", "unsure", "missing", "repeat", "failed", "whole_only"] as const;
    const all: Did[] = [...named.map((k) => ({ k, what: "Server" })), ...MOTIONS.map((motion) => ({ k: "animated" as const, what: "Server", motion })), ...bare.map((k) => ({ k }))];
    const texts = all.map(didText);
    for (const t of texts) expect(t.length).toBeGreaterThan(3);
    for (const [i, d] of all.entries()) if ("what" in d) expect(texts[i]).toContain("Server");
    expect(new Set(texts).size).toBe(texts.length); // no two results read the same
    expect(didText({ k: "whole_only" })).toBe("Only whole drawings can be erased, not one part");
  });

  it("long speech is cut with an ellipsis; results are joined in order", () => {
    const a = activityText({ id: 1, said: "a".repeat(80), did: [{ k: "drew", what: "circle" }, { k: "repeat" }] });
    expect(a.said).toHaveLength(48);
    expect(a.said.endsWith("…")).toBe(true);
    expect(a.did).toBe("Drew circle · Already on the board");
    expect(activityText({ id: 2, said: "short", did: [] })).toEqual({ said: "short", did: "" });
  });
});
