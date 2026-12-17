import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Sent = { url: string; body: Record<string, unknown> };

function page(href: string, referrer: string) {
  const sent: Sent[] = [];
  const storage = new Map<string, string>();
  vi.stubGlobal("window", { location: new URL(href) });
  vi.stubGlobal("document", { referrer, querySelector: () => null });
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(null, { status: 204 });
    }),
  );
  return sent;
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("pageviewSource", () => {
  it("keeps the link's tags and only the referrer's host", async () => {
    const { pageviewSource } = await import("../src/beacon.js");
    expect(
      pageviewSource(
        "https://blog.example.com/post?utm_source=cosmicglue&utm_medium=footer&utm_campaign=winter&token=secret",
        "https://news.ycombinator.com/item?id=1&user=private",
      ),
    ).toEqual({ source: "cosmicglue", medium: "footer", campaign: "winter", referrer: "news.ycombinator.com" });
    expect(pageviewSource("https://example.com/?ref=newsletter", "")).toEqual({ source: "newsletter" });
  });

  it("drops same-site and non-web referrers", async () => {
    const { pageviewSource } = await import("../src/beacon.js");
    for (const referrer of ["https://example.com/a", "https://www.example.com/", "android-app://com.x/", "junk"]) {
      expect(pageviewSource("https://example.com/", referrer), referrer).toEqual({});
    }
  });
});

describe("trackPageview", () => {
  it("sends where the visitor came from on the first view only", async () => {
    const sent = page("https://blog.example.com/post?utm_source=cosmicglue", "https://cosmicglue.io/studio?x=1");
    const { trackPageview } = await import("../src/beacon.js");
    trackPageview({ siteKey: "pk_site", endpoint: "https://jamwidgets.test" });
    trackPageview({ siteKey: "pk_site", endpoint: "https://jamwidgets.test", path: "/next" });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.url).toBe("https://jamwidgets.test/api/v1/e");
    const { sessionId, ...first } = sent[0]?.body ?? {};
    expect(typeof sessionId).toBe("string");
    expect(first).toEqual({ path: "/post", source: "cosmicglue", referrer: "cosmicglue.io" });
    // A later single-page navigation is just a view, as old clients send.
    expect(Object.keys(sent[1]?.body ?? {}).sort()).toEqual(["path", "sessionId"]);
  });

  it("sends only path and session when nothing brought the visitor", async () => {
    const sent = page("https://blog.example.com/post", "");
    const { trackPageview } = await import("../src/beacon.js");
    trackPageview({ siteKey: "pk_site", endpoint: "https://jamwidgets.test" });
    expect(Object.keys(sent[0]?.body ?? {}).sort()).toEqual(["path", "sessionId"]);
  });
});
