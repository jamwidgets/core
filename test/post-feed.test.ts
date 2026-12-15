import { afterEach, describe, expect, it, vi } from "vitest";

import { createPostFeed, type PostFeed, PostsUnavailableError } from "../src/index.js";

// The same rules as the Go feed behind cosmicglue.io's blog
// (internal/platform/jamwidgets): fresh for a minute, stale while a refresh
// runs, an outage instead of an empty blog, and a rate-limited refetch on a
// miss. Date is faked to step the clock; timers stay real, as in the Go tests.

const ENDPOINT = "https://jamwidgets.test";

const twoPosts = {
  posts: [
    { id: "1", title: "Older", slug: "older", content: "old", tags: null, publishedAt: "2026-01-02T00:00:00Z" },
    { id: "2", title: "Newer", slug: "newer", content: "# Hi", tags: ["jamwidgets"], publishedAt: "2026-03-04T00:00:00Z" },
  ],
  total: 2,
};

const justOut = { id: "3", title: "Just out", slug: "just-out", content: "x", tags: [], publishedAt: "2026-11-18T00:00:00Z" };

/** A fake Jamwidgets that serves a settable response, like the Go tests' httptest server. */
function upstream() {
  const state = { status: 200, body: JSON.stringify(twoPosts) as string, delay: 0, calls: 0, headers: new Headers() };
  const fetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
    state.calls++;
    state.headers = new Headers(init?.headers);
    const url = new URL(String(input));
    if (url.pathname !== "/api/v1/posts" || url.searchParams.get("limit") !== "500") {
      return new Response("not found", { status: 404 });
    }
    const { status, body, delay } = state;
    if (delay > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delay);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    }
    return new Response(body, { status, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetch);
  return {
    state,
    set(status: number, body: unknown, delay = 0) {
      state.status = status;
      state.body = typeof body === "string" ? body : JSON.stringify(body);
      state.delay = delay;
    },
  };
}

function newFeed(options: Partial<Parameters<typeof createPostFeed>[0]> = {}): PostFeed {
  return createPostFeed({ siteKey: "sk-test", endpoint: ENDPOINT, waitMs: 1000, onError: () => {}, ...options });
}

function advance(ms: number) {
  vi.setSystemTime(Date.now() + ms);
}

async function waitFor(ok: () => boolean | Promise<boolean>) {
  const deadline = performance.now() + 3000;
  while (!(await ok())) {
    if (performance.now() > deadline) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("createPostFeed", () => {
  it("sends the site key and origin, sorts newest first and never leaves tags null", async () => {
    const server = upstream();
    const feed = newFeed({ origin: "https://example.com" });
    const posts = await feed.posts();
    expect(posts.map((post) => post.slug)).toEqual(["newer", "older"]);
    expect(posts[1].tags).toEqual([]);
    expect(server.state.headers.get("X-Jamwidgets-Key")).toBe("sk-test");
    expect(server.state.headers.get("Origin")).toBe("https://example.com");
  });

  it("serves stale posts while Jamwidgets is down, and refreshes after the retry pause", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const server = upstream();
    const feed = newFeed();
    await feed.posts();
    server.set(500, "boom");
    advance(2 * 60_000);

    // Stale posts come back at once, while a refresh fails in the background.
    expect(await feed.posts()).toHaveLength(2);
    await waitFor(() => server.state.calls === 2);
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Within the retry pause no new fetch is started.
    expect(await feed.posts()).toHaveLength(2);
    expect(server.state.calls).toBe(2);

    // After it, the next read refreshes in the background and picks up new posts.
    server.set(200, { posts: [{ id: "3", title: "Only", slug: "only", content: "x", tags: ["a"], publishedAt: "2026-05-05T00:00:00Z" }] });
    advance(60_000);
    expect(await feed.posts()).toHaveLength(2);
    await waitFor(async () => {
      const posts = await feed.posts();
      return posts.length === 1 && posts[0].slug === "only";
    });
  });

  it("keeps fresh posts without fetching again for a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const server = upstream();
    const feed = newFeed();
    await feed.posts();
    advance(59_000);
    await feed.posts();
    expect(server.state.calls).toBe(1);
  });

  it("never waits long on a slow Jamwidgets", async () => {
    const server = upstream();
    server.set(200, twoPosts, 5000);
    const feed = newFeed({ waitMs: 50, timeoutMs: 200 });
    const started = performance.now();
    await expect(feed.posts()).rejects.toBeInstanceOf(PostsUnavailableError);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("reports an outage before the first load, and recovers", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const server = upstream();
    server.set(502, "down");
    const feed = newFeed();
    await expect(feed.posts()).rejects.toBeInstanceOf(PostsUnavailableError);

    // During the retry pause a read fails fast without calling Jamwidgets.
    await expect(feed.posts()).rejects.toBeInstanceOf(PostsUnavailableError);
    expect(server.state.calls).toBe(1);

    // Malformed JSON is an outage too, not an empty blog.
    server.set(200, "{not json");
    advance(60_000);
    await expect(feed.posts()).rejects.toBeInstanceOf(PostsUnavailableError);

    // So is a body without a posts list.
    server.set(200, { total: 0 });
    advance(60_000);
    await expect(feed.posts()).rejects.toBeInstanceOf(PostsUnavailableError);

    server.set(200, twoPosts);
    advance(60_000);
    expect(await feed.posts()).toHaveLength(2);
  });

  it("refetches for a new post but limits misses", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const server = upstream();
    const feed = newFeed();
    await feed.posts();
    server.set(200, { posts: [justOut, ...twoPosts.posts] });

    // Within a fresh cache, a miss still fetches once enough time has passed.
    advance(10_000);
    const post = await feed.post("just-out");
    expect(post?.title).toBe("Just out");
    expect(server.state.calls).toBe(2);
    expect((await feed.posts())[0].slug).toBe("just-out");

    // Misses inside the gap are answered from the cache without a fetch.
    for (let i = 0; i < 5; i++) {
      expect(await feed.post("no-such-post")).toBeNull();
    }
    expect(server.state.calls).toBe(2);

    // A miss while Jamwidgets is down keeps serving what it has.
    server.set(500, "boom");
    advance(10_000);
    expect(await feed.refetch()).toHaveLength(3);
    expect(server.state.calls).toBe(3);
  });

  it("hands a background refresh to waitUntil", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    upstream();
    const feed = newFeed();
    const waitUntil = vi.fn();
    await feed.posts({ waitUntil });
    expect(waitUntil).toHaveBeenCalledTimes(1);
    advance(60_000);
    await feed.posts({ waitUntil });
    expect(waitUntil).toHaveBeenCalledTimes(2);
    await waitUntil.mock.calls[1][0];
  });

  it("warm starts the first fetch without waiting", async () => {
    const server = upstream();
    const feed = newFeed();
    feed.warm();
    expect(server.state.calls).toBe(1);
    expect(await feed.posts()).toHaveLength(2);
    expect(server.state.calls).toBe(1);
  });
});
