import { describe, expect, it, vi } from "vitest";
import { AuthClient, decodeClaims } from "@/auth/client";
import { KeyRing } from "@/auth/server/jwt";
import { handleAuth } from "@/auth/server/http";
import { makeAuth, ORIGIN } from "../auth/helpers";

/** A fetch that talks to the real auth HTTP handler, carrying cookies like a browser would. */
async function wiredClient() {
  const h = await makeAuth({ t: Date.now() });
  const jar = new Map<string, string>();
  let down = false;
  const f: typeof fetch = async (input, init = {}) => {
    if (down) throw new TypeError("network");
    const url = new URL(String(input), ORIGIN);
    const headers = new Headers(init.headers);
    headers.set("origin", ORIGIN);
    headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const res = await handleAuth(new Request(url, { ...init, headers }), url.pathname.replace("/api/auth/", ""), h.http);
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const [k, v] = kv!.split("=");
      if (c.includes("Max-Age=0")) jar.delete(k!);
      else jar.set(k!, v!);
    }
    return res;
  };
  return { h, client: new AuthClient("/api/auth", f), jar, setDown: (v: boolean) => (down = v) };
}

describe("auth client: session expiry never interrupts a class", () => {
  it("logs in, keeps the access token in memory and the refresh token only in a cookie", async () => {
    const { client, jar } = await wiredClient();
    const u = await client.login("rao@school.test", "correct horse battery");
    expect(u.role).toBe("teacher");
    expect(client.get().accessToken).toBeTruthy();
    expect(jar.has("__Host-chalk_rt")).toBe(true);
    client.dispose();
  });
  it("silent refresh rotates the token", async () => {
    const { client, h } = await wiredClient();
    await client.login("rao@school.test", "correct horse battery");
    const first = client.get().accessToken;
    h.nowRef.t += 2000; // new iat second
    expect(await client.refresh()).toBe(true);
    expect(client.get().accessToken).not.toBe(first);
    client.dispose();
  });
  it("a failed refresh mid-lecture keeps the user and only prompts on pause or after class", async () => {
    const { client, setDown } = await wiredClient();
    await client.login("rao@school.test", "correct horse battery");
    setDown(true);
    expect(await client.refresh()).toBe(false);
    expect(client.get().user).not.toBeNull();
    expect(client.get().needsReauth).toBe(true);
    expect(client.shouldPromptReauth("live")).toBe(false);
    expect(client.shouldPromptReauth("paused")).toBe(true);
    expect(client.shouldPromptReauth("ended")).toBe(true);
    client.dispose();
  });
  it("concurrent refresh calls share one request (no self-inflicted reuse detection)", async () => {
    const { client } = await wiredClient();
    await client.login("rao@school.test", "correct horse battery");
    const [a, b] = await Promise.all([client.refresh(), client.refresh()]);
    expect(a && b).toBe(true);
    expect(await client.refresh()).toBe(true);
    client.dispose();
  });
  it("schedules a refresh a minute before expiry", async () => {
    vi.useFakeTimers();
    const { ring } = await KeyRing.generate("k");
    const token = await ring.sign({ sub: "u", org_id: "o", role: "teacher" });
    let calls = 0;
    const f: typeof fetch = async (input) => {
      const p = String(input);
      if (p.endsWith("/csrf")) return new Response(JSON.stringify({ csrf: "c" }));
      calls++;
      return new Response(JSON.stringify({ accessToken: token, user: { id: "u", org_id: "o", role: "teacher", display_name: "T", is_minor: false, totp_enabled: false } }));
    };
    const c = new AuthClient("/api/auth", f);
    await c.login("a@b.test", "pw");
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(14 * 60_000 + 1000);
    expect(calls).toBe(2);
    c.dispose();
    vi.useRealTimers();
  });
  it("logout clears state; restore without a cookie returns null; errors carry codes", async () => {
    const { client } = await wiredClient();
    await expect(client.login("rao@school.test", "nope")).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });
    expect(await client.restore()).toBeNull();
    await client.login("rao@school.test", "correct horse battery");
    const states: boolean[] = [];
    client.subscribe((s) => states.push(!!s.user));
    await client.logout();
    expect(client.get().user).toBeNull();
    expect(states.at(-1)).toBe(false);
    await client.requestReset("rao@school.test");
    await expect(client.confirmReset("bad-token-xxxxxxxx", "a long new password")).rejects.toMatchObject({ code: "invalid_reset" });
    expect(decodeClaims("garbage")).toBeNull();
    client.dispose();
  });
});
