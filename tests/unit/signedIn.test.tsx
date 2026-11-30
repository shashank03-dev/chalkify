// @vitest-environment jsdom
// The public nav asks who is signed in: their name and picture, or null; never stuck on "asking".
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useSignedIn } from "@/components/site/useSignedIn";

const answer = (status: number, body: unknown): typeof fetch => async () => new Response(JSON.stringify(body), { status });

describe("useSignedIn", () => {
  it("is undefined while asking, then the person", async () => {
    const f = answer(200, { session: {}, user: { name: "Asha", image: "https://x/a.png" } });
    const { result } = renderHook(() => useSignedIn(f));
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toEqual({ name: "Asha", image: "https://x/a.png" }));
  });

  it("no picture is null, not a broken image", async () => {
    const f = answer(200, { user: { name: "Asha" } });
    const { result } = renderHook(() => useSignedIn(f));
    await waitFor(() => expect(result.current).toEqual({ name: "Asha", image: null }));
  });

  it("signed out (null), an error status, a malformed answer or no network all mean signed out", async () => {
    const cases: (typeof fetch)[] = [answer(200, null), answer(500, {}), answer(200, { user: { name: 3 } }), async () => { throw new Error("offline"); }];
    for (const f of cases) {
      const { result } = renderHook(() => useSignedIn(f));
      await waitFor(() => expect(result.current).toBeNull());
    }
  });

  it("asks once per page load: the nav mounting again reuses the answer", async () => {
    let calls = 0;
    const f: typeof fetch = async () => { calls++; return new Response(JSON.stringify({ user: { name: "Asha" } })); };
    for (let i = 0; i < 3; i++) {
      const { result, unmount } = renderHook(() => useSignedIn(f));
      await waitFor(() => expect(result.current).toEqual({ name: "Asha", image: null }));
      unmount();
    }
    expect(calls).toBe(1);
  });

  it("an answer after the page has gone is dropped", async () => {
    let done!: (r: Response) => void;
    const f: typeof fetch = () => new Promise((r) => { done = r; });
    const { result, unmount } = renderHook(() => useSignedIn(f));
    unmount();
    done(new Response(JSON.stringify({ user: { name: "Asha" } })));
    await new Promise((r) => setTimeout(r, 10));
    expect(result.current).toBeUndefined();
  });
});
