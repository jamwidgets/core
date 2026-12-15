import { fetchPosts, type JamwidgetsConfig, type JamwidgetsPost, type ServerReadOptions } from "./index.js";

/**
 * Thrown by a post feed when no posts have loaded yet and Jamwidgets did not
 * answer in time. Show it as a temporary outage (a 503 with Retry-After),
 * never as an empty blog.
 */
export class PostsUnavailableError extends Error {
  constructor(message = "Jamwidgets posts are unavailable") {
    super(message);
    this.name = "PostsUnavailableError";
  }
}

export interface PostFeedOptions extends JamwidgetsConfig, ServerReadOptions {
  /** How long fetched posts are served before a refresh starts (default: 60000 ms) */
  freshMs?: number;
  /** Longest a request waits for a fetch: the first load, or a refetch after a miss (default: 2000 ms) */
  waitMs?: number;
  /** Pause after a failed fetch before another is tried (default: 15000 ms) */
  retryMs?: number;
  /** Time limit for one fetch from Jamwidgets (default: 10000 ms) */
  timeoutMs?: number;
  /** Least time between fetches started by misses, so requests for slugs that don't exist cannot flood Jamwidgets (default: 10000 ms) */
  missGapMs?: number;
  /** Called when a fetch fails; the feed keeps serving the posts it has (default: console.warn) */
  onError?: (error: unknown) => void;
}

export interface PostFeedReadOptions {
  /**
   * Keeps a refresh that outlives the request running on serverless and edge
   * hosts: pass Next.js's `after`, or `ctx.waitUntil` on Cloudflare. A
   * long-running Node server doesn't need it.
   */
  waitUntil?: (promise: Promise<unknown>) => void;
}

/** A cached, self-refreshing copy of a site's published posts. */
export interface PostFeed {
  /**
   * Every published post, newest first. Once posts have loaded this never
   * waits: stale posts are served while one refresh runs in the background,
   * and stay served while Jamwidgets is unreachable. Before the first load it
   * waits up to `waitMs`, then throws `PostsUnavailableError`.
   * The array is shared; don't modify it.
   */
  posts(read?: PostFeedReadOptions): Promise<JamwidgetsPost[]>;
  /**
   * One post by slug, or null. A slug that isn't cached, such as a post
   * published since the last fetch, triggers a refetch (see `refetch`).
   */
  post(slug: string, read?: PostFeedReadOptions): Promise<JamwidgetsPost | null>;
  /**
   * For a lookup that missed the cached posts. Unless a fetch started within
   * `missGapMs`, fetches now and waits up to `waitMs` for the result. Returns
   * the freshest posts it has, which may still be the cached ones.
   */
  refetch(read?: PostFeedReadOptions): Promise<JamwidgetsPost[]>;
  /** Starts the first fetch without waiting for it, for example at server start. */
  warm(read?: PostFeedReadOptions): void;
}

/** The API's own cap on one page of posts. */
const MAX_POSTS = 500;

/**
 * Create a feed of a site's published posts for a server-rendered site
 * (Astro on demand, Next.js, any Node or edge server). Create it once, at
 * module scope, and read it in every request: new posts show within a
 * minute, a just-published post's own page shows at once, and a Jamwidgets
 * outage never empties the blog.
 *
 * @example
 * const feed = createPostFeed({ siteKey: "sk-your-site-key" });
 * const posts = await feed.posts();
 * const post = await feed.post("hello-world");
 */
export function createPostFeed(options: PostFeedOptions): PostFeed {
  const freshMs = options.freshMs ?? 60_000;
  const waitMs = options.waitMs ?? 2_000;
  const retryMs = options.retryMs ?? 15_000;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const missGapMs = options.missGapMs ?? 10_000;
  const onError =
    options.onError ??
    ((error: unknown) => {
      console.warn("[jamwidgets] posts fetch failed; serving the posts already loaded, if any.", error);
    });

  let posts: JamwidgetsPost[] = [];
  let loaded = false;
  let fetchedAt = 0;
  let failedAt: number | null = null;
  let startedAt = Number.NEGATIVE_INFINITY;
  // The start time of the fetch whose posts are served; an older fetch that
  // finishes late never replaces them.
  let servedFrom = Number.NEGATIVE_INFINITY;
  let inflight: Promise<void> | null = null;

  // A host that freezes work after the response (serverless, edge) can leave
  // a fetch that never settles; past its time limit it no longer counts.
  function pending(): Promise<void> | null {
    if (inflight && Date.now() - startedAt > timeoutMs + waitMs) inflight = null;
    return inflight;
  }

  function start(read?: PostFeedReadOptions): Promise<void> {
    const began = Date.now();
    startedAt = began;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    // Set before the fetch can settle, so the finally below compares against it.
    let run: Promise<void> | null = null;
    run = (async () => {
      try {
        const fetched = await fetchPosts({ ...options, limit: MAX_POSTS, signal: controller.signal });
        const prepared = prepare(fetched);
        if (began >= servedFrom) {
          posts = prepared;
          servedFrom = began;
          loaded = true;
          fetchedAt = Date.now();
          failedAt = null;
        }
      } catch (error) {
        failedAt = Date.now();
        onError(error);
      } finally {
        clearTimeout(timer);
        if (inflight === run) inflight = null;
      }
    })();
    inflight = run;
    read?.waitUntil?.(run);
    return run;
  }

  const feed: PostFeed = {
    async posts(read) {
      const now = Date.now();
      const retrying = failedAt !== null && now - failedAt < retryMs;
      if (loaded) {
        if (now - fetchedAt >= freshMs && !pending() && !retrying) start(read);
        return posts;
      }
      let running = pending();
      if (!running) {
        if (retrying) throw new PostsUnavailableError();
        running = start(read);
      }
      await within(running, waitMs);
      if (!loaded) throw new PostsUnavailableError();
      return posts;
    },

    async post(slug, read) {
      const found = (await feed.posts(read)).find((post) => post.slug === slug);
      if (found) return found;
      return (await feed.refetch(read)).find((post) => post.slug === slug) ?? null;
    },

    async refetch(read) {
      if (!loaded) return feed.posts(read);
      let running = pending();
      if (!running && Date.now() - startedAt >= missGapMs) running = start(read);
      if (running) await within(running, waitMs);
      return posts;
    },

    warm(read) {
      if (!pending()) start(read);
    },
  };
  return feed;
}

/** Resolves when `promise` settles or after `ms`, whichever is first. */
async function within(promise: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([promise, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks the response and sorts newest first. One malformed post fails the
 * whole fetch, so the previous good set stays served.
 */
function prepare(fetched: unknown): JamwidgetsPost[] {
  if (!Array.isArray(fetched)) throw new Error("Jamwidgets returned no list of posts");
  const prepared = fetched.map((value: unknown, index) => {
    const post = value as Partial<JamwidgetsPost> | null;
    if (!post || typeof post.slug !== "string" || typeof post.title !== "string") {
      throw new Error(`Jamwidgets returned a malformed post at index ${index}`);
    }
    return { ...post, tags: Array.isArray(post.tags) ? post.tags : [] } as JamwidgetsPost;
  });
  // Array.prototype.sort is stable; an unparseable date sorts last.
  const time = (post: JamwidgetsPost) => Date.parse(post.publishedAt) || 0;
  return prepared.sort((a, b) => time(b) - time(a));
}
