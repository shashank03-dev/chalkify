// A link to the site, pasted anywhere, shows a large picture with the tagline.
import { expect, test } from "./fixtures";

test.use({ storageState: { cookies: [], origins: [] } });

test("the landing page names a 1200x630 Open Graph and X image, and both are served as PNGs", async ({ request }) => {
  const html = await (await request.get("/")).text();
  const meta = (key: string) => html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]+)"`))?.[1];
  expect(meta("twitter:card")).toBe("summary_large_image");
  expect(meta("og:image:width")).toBe("1200");
  expect(meta("og:image:height")).toBe("630");
  for (const key of ["og:image", "twitter:image"]) {
    const res = await request.get(new URL(meta(key)!).pathname);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("image/png");
  }
});
