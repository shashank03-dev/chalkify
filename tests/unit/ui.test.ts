import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { HOTKEYS } from "@/config/hotkeys";
import { BRAND } from "@/config/brand";
import { isTypingTarget, keyLabel, resolveHotkey } from "@/components/hotkeys/keymap";
import { badgesFor } from "@/components/status/StatusBadges";
import { splitName } from "@/components/brand/Logo";
import { en } from "@/i18n/en";

describe("hotkeys come from the single HOTKEYS table", () => {
  it("resolves every key in the table (case-insensitive letters)", () => {
    for (const h of HOTKEYS) for (const k of h.keys) expect(resolveHotkey({ key: k.length === 1 ? k.toUpperCase() : k })?.action).toBe(h.action);
  });
  it("maps presenter-clicker keys and digits", () => {
    expect(resolveHotkey({ key: "PageDown" })?.action).toBe("clickerNext");
    expect(resolveHotkey({ key: "PageUp" })?.action).toBe("clickerPrev");
    expect(resolveHotkey({ key: "b" })?.action).toBe("drawWhatISaid");
    expect(resolveHotkey({ key: "Escape" })?.action).toBe("dismissGhost");
    expect(resolveHotkey({ key: "7" })).toEqual({ action: "pickAlternative", index: 6 });
  });
  it("ignores chords and unknown keys", () => {
    expect(resolveHotkey({ key: "z", metaKey: true })).toBeNull();
    expect(resolveHotkey({ key: "d", ctrlKey: true })).toBeNull();
    expect(resolveHotkey({ key: "q" })).toBeNull();
  });
  it("never fires while typing", () => {
    const input = { closest: (s: string) => (s.includes("input") ? {} : null), isContentEditable: false };
    const editable = { closest: () => null, isContentEditable: true };
    const div = { closest: () => null, isContentEditable: false };
    expect(isTypingTarget(input as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget(editable as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget(div as unknown as EventTarget)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
  it("cheatsheet labels", () => {
    expect(keyLabel(" ", en.hotkeys.keyNames)).toBe("Space");
    expect(keyLabel("z", en.hotkeys.keyNames)).toBe("Z");
    expect(keyLabel("F5", en.hotkeys.keyNames)).toBe("F5");
  });
});

describe("degradation badges (spec 8)", () => {
  const ok = { asr: "ok", llm: "ok", voice: "ok", sync: "ok", supabase: "ok" } as const;
  it("a healthy class shows no badges", () => {
    expect(badgesFor({ services: { ...ok }, muted: false, paused: false, voiceRecognised: true })).toEqual([]);
  });
  it("each failure shows its own badge text", () => {
    const b = badgesFor({ services: { asr: "down", llm: "down", voice: "down", sync: "down", supabase: "degraded" }, muted: true, paused: true, voiceRecognised: false });
    expect(b.map((x) => x.id)).toEqual(["muted", "paused", "voice-badge", "asr", "llm", "voice", "sync", "supabase"]);
    expect(b.find((x) => x.id === "asr")!.text).toBe(en.status.asr.down);
    expect(b.find((x) => x.id === "supabase")!.tone).toBe("warn");
  });
});

describe("brand", () => {
  it("the logo splits BRAND.name, not a literal", () => {
    const [a, b] = splitName(BRAND.name, BRAND.nameSplit);
    expect(a + b).toBe(BRAND.name);
    expect(splitName("abc", 99)).toEqual(["abc", ""]);
  });
  it("the product name is never written literally outside src/config/brand.ts (TODO markers excepted)", () => {
    const root = join(__dirname, "../..");
    const pkgNameLine = `"name": "${BRAND.name.toLowerCase()}"`; // package.json name is required by the spec
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (["node_modules", ".next", "coverage", "test-results", "playwright-report", ".git"].includes(name)) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|css|sql|json|md|mjs|toml)$/.test(name) && !p.endsWith(join("src", "config", "brand.ts")) && name !== "pnpm-lock.yaml" && p !== join(root, "MASTER_PROMPT.md")) {
          readFileSync(p, "utf8").split("\n").forEach((line, i) => {
            const cleaned = line.replace(new RegExp(`TODO\\(${BRAND.name}\\)`, "g"), "");
            if (new RegExp(BRAND.name, "i").test(cleaned) && !line.includes(pkgNameLine)) hits.push(`${p.replace(root, "")}:${i + 1}`);
          });
        }
      }
    };
    walk(root);
    expect(hits).toEqual([]);
  });
});
