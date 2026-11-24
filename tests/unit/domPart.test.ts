// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { domPartRect } from "@/board/tldrawPort";

// jsdom has no matchMedia and tldraw reads it at import; hoisted so it exists before the import above runs.
vi.hoisted(() => {
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
});

describe("domPartRect", () => {
  it("measures a [data-part] inside the shape's node; null when missing or not laid out", () => {
    // The first match is a hidden boil variant (0×0); the visible one is measured.
    document.body.innerHTML = `<div data-shape-id="shape:a"><svg><g data-part="root"></g><g data-part="root" id="shown"></g><g data-part="kid"></g></svg></div>`;
    const root = document.getElementById("shown")!;
    root.getBoundingClientRect = () => ({ left: 10, top: 20, width: 30, height: 40 }) as DOMRect;
    expect(domPartRect("shape:a", "root")).toEqual({ x: 10, y: 20, w: 30, h: 40 });
    expect(domPartRect("shape:a", "kid")).toBeNull(); // jsdom lays nothing out: zero size
    expect(domPartRect("shape:a", "nope")).toBeNull();
    expect(domPartRect("shape:b", "root")).toBeNull();
  });
});
