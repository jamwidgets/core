import { afterEach, describe, expect, it, vi } from "vitest";

import { CommentsController, type CommentsState } from "../src/index.js";

const CONFIG = { siteKey: "sk-acme", endpoint: "https://jw.example" };
const saved = { id: "7", authorName: "Ada", content: "Hello" };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => vi.unstubAllGlobals());

/** Posts always work; the list answers with each of `lists` in turn. */
function server(...lists: (() => Response | Promise<Response>)[]) {
  let posts = 0;
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts += 1;
      return json(200, { comment: saved });
    }
    return (lists.shift() ?? (() => json(503, {})))();
  });
  return () => posts;
}

describe("posting a comment", () => {
  for (const [name, reload] of [
    ["answers an error", () => json(503, { message: "Down" })],
    ["never connects", () => Promise.reject(new TypeError("Failed to fetch"))],
  ] as const) {
    it(`is a success when the reload after it ${name}`, async () => {
      const posts = server(() => json(200, { comment_threads: [{ id: "1", content: "First", replies: [] }] }), reload);
      const comments = new CommentsController(CONFIG, "post");
      await comments.fetch();
      const seen: CommentsState[] = [];
      comments.subscribe((state) => seen.push(state));

      await expect(comments.post("Ada", "Hello")).resolves.toMatchObject({ id: "7" });
      expect(posts()).toBe(1);
      expect(seen.map((state) => state.error)).toEqual(seen.map(() => null));
      expect(seen.map((state) => state.status)).toEqual(["success", "loading", "success"]);
      expect(comments.getState()).toMatchObject({ status: "success", error: null, comments: [{ id: "1" }] });
    });
  }

  it("shows no error from a list that never loaded", async () => {
    server();
    const comments = new CommentsController(CONFIG, "post");
    await expect(comments.fetch()).rejects.toThrow();
    await expect(comments.post("Ada", "Hello")).resolves.toMatchObject({ id: "7" });
    expect(comments.getState()).toMatchObject({ status: "idle", error: null });
  });

  it("doesn't leave a list loading that was loading when it was sent", async () => {
    let finish = (_: Response) => {};
    server(() => new Promise<Response>((resolve) => (finish = resolve)));
    const comments = new CommentsController(CONFIG, "post");
    const first = comments.fetch();
    await comments.post("Ada", "Hello");
    expect(comments.getState()).toMatchObject({ status: "idle", error: null });

    finish(json(200, { comment_threads: [{ id: "1", content: "First", replies: [] }] }));
    await first;
    expect(comments.getState()).toMatchObject({ status: "success", comments: [{ id: "1" }] });
  });

  it("keeps a list that came while its own reload was failing", async () => {
    let finish = (_: Response) => {};
    const comments = new CommentsController(CONFIG, "post");
    server(
      () => new Promise<Response>((resolve) => (finish = resolve)),
      async () => {
        finish(json(200, { comment_threads: [{ id: "1", content: "First", replies: [] }] }));
        await first;
        return json(503, {});
      },
    );
    const first = comments.fetch();
    await comments.post("Ada", "Hello");
    expect(comments.getState()).toMatchObject({ status: "success", error: null, comments: [{ id: "1" }] });
  });

  it("keeps the list loaded after it when an older one answers last", async () => {
    let finish = (_: Response) => {};
    server(
      () => new Promise<Response>((resolve) => (finish = resolve)),
      () => json(200, { comment_threads: [{ ...saved, replies: [] }] }),
    );
    const comments = new CommentsController(CONFIG, "post");
    const first = comments.fetch();
    await comments.post("Ada", "Hello");
    finish(json(200, { comment_threads: [] }));
    await first;
    expect(comments.getState()).toMatchObject({ status: "success", comments: [{ id: "7" }] });
  });

  it("keeps the list loaded after it when an older one fails last", async () => {
    let fail = (_: Error) => {};
    server(
      () => new Promise<Response>((_, reject) => (fail = reject)),
      () => json(200, { comment_threads: [{ ...saved, replies: [] }] }),
    );
    const comments = new CommentsController(CONFIG, "post");
    const first = comments.fetch();
    await comments.post("Ada", "Hello");
    fail(new TypeError("Failed to fetch"));
    await first;
    expect(comments.getState()).toMatchObject({ status: "success", error: null, comments: [{ id: "7" }] });
  });

  it("still fails when the comment itself is refused", async () => {
    vi.stubGlobal("fetch", async () => json(400, { message: "Too long" }));
    const comments = new CommentsController(CONFIG, "post");
    await expect(comments.post("Ada", "Hello")).rejects.toThrow("Too long");
    expect(comments.getState().error?.message).toBe("Too long");
  });
});
