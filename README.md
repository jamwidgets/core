# @jamwidgets/core

> **Note:** This repo is a read-only mirror. Source lives in a private monorepo.
> For issues/PRs, please open them here and we'll sync changes back.

Framework-agnostic API client, types, and headless controllers for [Jamwidgets](https://jamwidgets.com) widgets.

## Installation

```bash
npm install @jamwidgets/core
```

This is the base package used by `@jamwidgets/astro`, `@jamwidgets/react`, and `@jamwidgets/solid`. Use it directly when building custom integrations or with any JavaScript framework.

## Gallery elements

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@jamwidgets/core@0.13.0/dist/gallery-elements.js"></script>
<jamwidgets-gallery-index site-key="your-key" deep-link></jamwidgets-gallery-index>
<jamwidgets-gallery site-key="your-key" slug="field-notes" tag="portraits"></jamwidgets-gallery>
<jamwidgets-random-photo site-key="your-key" slug="field-notes" seed="homepage"></jamwidgets-random-photo>
```

A gallery or random photo whose slug doesn't exist, isn't published or has no matching photo renders nothing and logs a `console.warn` naming the slug. Other failures still show a message.

## Missing content

Widgets tied to a piece of content (a poll, a gallery) hide themselves when the API answers 404 for it, so a typo'd slug or unpublished content never shows visitors an error. Each logs one `console.warn` with the widget and slug. Controllers report it as status `"notFound"` with no error, and `PollController.fetch()` resolves `null`. `isNotFound(error)` checks a caught `JamwidgetsApiError` the same way.

## API Functions

### Comments

```ts
import { fetchComments, postComment } from "@jamwidgets/core";

// Fetch comments for a page
const comments = await fetchComments({
  siteKey: "your-key",
  pageId: "my-page",
});

// Post a new comment
await postComment({
  siteKey: "your-key",
  pageId: "my-page",
  authorName: "John",
  content: "Great post!",
  authorEmail: "john@example.com", // optional
  parentId: comment.id, // optional, for replies: the ID of the comment being answered
});
```

### Reactions

```ts
import { fetchReactions, addReaction, removeReaction } from "@jamwidgets/core";

// Fetch reactions for a page
const { counts, userReactions } = await fetchReactions({
  siteKey: "your-key",
  pageId: "my-page",
});

// Add a reaction
await addReaction({
  siteKey: "your-key",
  pageId: "my-page",
  reactionType: "like", // or 'clap', 'heart', etc.
});

// Remove a reaction
await removeReaction({
  siteKey: "your-key",
  pageId: "my-page",
  reactionType: "like",
});
```

### Forms

```ts
import { submitForm } from "@jamwidgets/core";

// When the form was shown, in Unix seconds. Submissions sent within a few
// seconds of this are held for review, so record it on render, not on submit.
const formLoadTime = Math.floor(Date.now() / 1000);

await submitForm({
  siteKey: "your-key",
  formSlug: "contact",
  data: {
    name: "John",
    email: "john@example.com",
    message: "Hello!",
  },
  formLoadTime,
});
```

Each call sends a new idempotency key. To retry the same submission without
storing it twice, pass the same `requestId` again, or use `FormController`,
which keeps the load time and retry key for you.

In a page, `formValues(new FormData(form))` turns the form's fields into
`data`. Ticked checkboxes that share a name become a list.

### Errors

A failed request throws a `JamwidgetsApiError` whose `message` is the
server's explanation (for example "Email is invalid"), with `status` and
`code` (such as `"validation"`) for branching:

```ts
import { JamwidgetsApiError, subscribe } from "@jamwidgets/core";

try {
  await subscribe({ siteKey: "your-key", email });
} catch (error) {
  if (error instanceof JamwidgetsApiError && error.code === "validation") {
    showFieldError(error.message);
  }
}
```

### Subscriptions

```ts
import { subscribe } from "@jamwidgets/core";

await subscribe({
  siteKey: "your-key",
  email: "user@example.com",
});
```

### Waitlist

```ts
import { joinWaitlist } from "@jamwidgets/core";

await joinWaitlist({
  siteKey: "your-key",
  email: "user@example.com",
  name: "John", // optional
  source: "homepage", // optional
});
```

### Feedback

```ts
import { submitFeedback } from "@jamwidgets/core";

await submitFeedback({
  siteKey: "your-key",
  type: "bug", // 'bug' | 'feature' | 'general'
  content: "Found an issue...",
  email: "user@example.com", // optional
  pageUrl: "/about", // optional
});
```

### Polls

```ts
import { fetchPoll, votePoll } from "@jamwidgets/core";

// Fetch poll data
const poll = await fetchPoll({
  siteKey: "your-key",
  slug: "favorite-framework",
});

// Vote on a poll
await votePoll({
  siteKey: "your-key",
  slug: "favorite-framework",
  selectedOptions: ["option-1", "option-2"],
});
```

### Views

```ts
import { getViewCounts, recordView } from "@jamwidgets/core";

// Get view counts
const { views, uniqueVisitors } = await getViewCounts({
  siteKey: "your-key",
  pageId: "my-page",
});

// Record a view
await recordView({
  siteKey: "your-key",
  pageId: "my-page",
});
```

### Announcements

```ts
import { fetchAnnouncements, dismissAnnouncement } from "@jamwidgets/core";

// Fetch active announcements
const announcements = await fetchAnnouncements({
  siteKey: "your-key",
});

// Dismiss an announcement
await dismissAnnouncement({
  siteKey: "your-key",
  announcementId: 123,
});
```

### Posts

```ts
import { fetchPosts, fetchPost } from "@jamwidgets/core";

// Fetch all published posts
const posts = await fetchPosts({
  siteKey: "your-key",
  tag: "tutorials", // optional filter
  limit: 10, // optional
});

// Fetch a single post
const post = await fetchPost({
  siteKey: "your-key",
  slug: "my-post",
});
```

### Posts on a server-rendered site

On a site that renders pages on request (Astro on demand, Next.js, any Node or
edge server), keep one `createPostFeed` at module scope and read it in every
request. New posts show within a minute, without a rebuild:

```ts
import { createPostFeed } from "@jamwidgets/core";

export const feed = createPostFeed({ siteKey: "your-key" });

// Every published post, newest first.
const posts = await feed.posts();

// One post, or null. A slug that isn't cached yet (a post published seconds
// ago) is fetched again at once.
const post = await feed.post("my-post");
```

- Posts are served from memory and refreshed in the background once they are
  a minute old, so requests never wait on Jamwidgets after the first load.
- If Jamwidgets can't be reached, the feed keeps serving the posts it has.
  Before anything has loaded it waits up to 2 seconds, then throws
  `PostsUnavailableError`: answer with a 503 and `Retry-After`, not an empty
  page.
- On serverless and edge hosts, pass the host's `waitUntil` so a background
  refresh can finish after the response: `feed.posts({ waitUntil: after })` in
  Next.js, `ctx.waitUntil.bind(ctx)` on Cloudflare.
- Timings are options: `freshMs`, `waitMs`, `retryMs`, `timeoutMs`,
  `missGapMs`, plus `onError` for failed fetches.

Guide: https://jamwidgets.com/guides/server/

## Headless Controllers

Controllers manage state without any DOM dependencies. Use them to build custom UI or integrate with any framework.

```ts
import {
  SubscribeController,
  FormController,
  ReactionsController,
  CommentsController,
  WaitlistController,
  FeedbackController,
  PollController,
  AnnouncementsController,
  ViewCountsController,
} from "@jamwidgets/core";

// Example: Subscribe controller
const controller = new SubscribeController({ siteKey: "your-key" });

// Subscribe to state changes
controller.subscribe((state) => {
  console.log(state.status); // 'idle' | 'loading' | 'success' | 'error'
  console.log(state.message);
  console.log(state.error);
});

// Submit
await controller.submit("user@example.com");

// Reset
controller.reset();
```

### Available Controllers

| Controller | Purpose |
|------------|---------|
| `SubscribeController` | Email subscriptions |
| `FormController` | Form submissions |
| `ReactionsController` | Page reactions |
| `CommentsController` | Threaded comments |
| `WaitlistController` | Waitlist signups |
| `FeedbackController` | Feedback forms |
| `PollController` | Polls and voting |
| `AnnouncementsController` | Site announcements |
| `ViewCountsController` | Page view tracking |

## Visitor Management

Reactions and views track visitors using localStorage. For authenticated users, you can set a custom visitor ID:

```ts
import { setVisitorId, getVisitorId } from "@jamwidgets/core";

// Set custom visitor ID (e.g., for logged-in users)
setVisitorId("user-123");

// Get current visitor ID
const visitorId = getVisitorId();

// Revert to localStorage-based ID
setVisitorId(null);
```

## Types

All types are exported for TypeScript users:

```ts
import type {
  JamwidgetsConfig,
  Comment,
  ReactionCounts,
  JamwidgetsPost,
  Poll,
  Announcement,
  FeedbackType,
  ControllerStatus,
} from "@jamwidgets/core";
```

## License

MIT
