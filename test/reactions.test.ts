import { afterEach, expect, it, vi } from "vitest";

import { AnnouncementsController, ReactionsController } from "../src/index.js";

const CONFIG = { siteKey: "sk-acme", endpoint: "https://jw.example" };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => vi.unstubAllGlobals());

it("a reaction added or removed while the counts load isn't undone by their answer", async () => {
  let finish = (_: Response) => {};
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const { reactionType } = JSON.parse(String(init?.body ?? "{}"));
    if (init?.method === "POST") return json(200, { reaction: { reactionType, count: 6 } });
    if (init?.method === "DELETE") return json(200, { reaction: { reactionType, count: 1 } });
    return new Promise<Response>((resolve) => (finish = resolve));
  });
  const reactions = new ReactionsController(CONFIG, "post");
  const loading = reactions.fetch();
  await reactions.add("like");
  await reactions.remove("love");
  finish(json(200, { reaction_counts_with_user: { counts: { like: 5, love: 2, wow: 3 }, userReactions: ["love", "wow"] } }));
  await loading;
  expect(reactions.getState()).toMatchObject({ counts: { like: 6, love: 1, wow: 3 }, status: "success" });
  expect(reactions.getState().userReactions.sort()).toEqual(["like", "wow"]);

  // Counts asked for after it do know.
  const again = reactions.fetch();
  finish(json(200, { reaction_counts_with_user: { counts: { like: 9 }, userReactions: [] } }));
  await again;
  expect(reactions.getState()).toMatchObject({ counts: { like: 9 }, userReactions: [] });
});

it("counts loaded since stay when an older load fails last", async () => {
  const loads: { answer: (_: Response) => void; fail: (_: Error) => void }[] = [];
  vi.stubGlobal("fetch", () => new Promise<Response>((answer, fail) => loads.push({ answer, fail })));
  const reactions = new ReactionsController(CONFIG, "post");
  const first = reactions.fetch();
  const second = reactions.fetch();
  await vi.waitFor(() => expect(loads).toHaveLength(2));
  loads[1]?.answer(json(200, { reaction_counts_with_user: { counts: { like: 3 }, userReactions: [] } }));
  await second;
  loads[0]?.fail(new TypeError("Failed to fetch"));
  await first;
  expect(reactions.getState()).toMatchObject({ counts: { like: 3 }, status: "success", error: null });
});

it("a second try that works takes back the error of the first", async () => {
  let down = true;
  vi.stubGlobal("fetch", async () =>
    down ? json(503, { message: "Down" }) : json(200, { success: true, reaction: { reactionType: "like", count: 1 } }),
  );
  const reactions = new ReactionsController(CONFIG, "post");
  const announcements = new AnnouncementsController(CONFIG);
  await expect(reactions.add("like")).rejects.toThrow("Down");
  await expect(announcements.dismiss("1")).rejects.toThrow("Down");
  down = false;
  await reactions.add("like");
  await announcements.dismiss("1");
  expect(reactions.getState()).toMatchObject({ error: null, userReactions: ["like"] });
  expect(announcements.getState().error).toBeNull();
});
