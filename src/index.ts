/**
 * @jamwidgets/core
 *
 * Framework-agnostic API client, types, and controllers for Jamwidgets.
 * Use this package directly or through framework-specific wrappers like @jamwidgets/astro.
 */

// =============================================================================
// Constants
// =============================================================================

export const DEFAULT_ENDPOINT = "https://jamwidgets.com";
export const API_PATH = "/api/v1";
export const VISITOR_STORAGE_KEY = "jamwidgets_visitor_id";

export { getAttributionHeaders, getSessionId } from "./attribution.js";
import { getAttributionHeaders } from "./attribution.js";
import { generateUUID } from "./uuid.js";
export { generateUUID } from "./uuid.js";

// =============================================================================
// Types
// =============================================================================

export interface JamwidgetsConfig {
  /** Your site key (required) */
  siteKey: string;
  /** Base URL of your Jamwidgets instance (default: 'https://jamwidgets.com') */
  endpoint?: string;
}

/** @deprecated Use JamwidgetsConfig instead */
export type SeriphConfig = JamwidgetsConfig;

export interface Comment {
  id: string;
  pageId: string;
  parentId?: string;
  authorName: string;
  content: string;
  createdAt: string;
  replies: Comment[];
}

export interface ReactionCounts {
  pageId: string;
  counts: Record<string, number>;
}

export interface FormSubmitResponse {
  success: boolean;
  message: string;
}

export interface SubscribeResponse {
  success: boolean;
  message: string;
}

export interface JamwidgetsPost {
  id: string;
  title: string;
  slug: string;
  /** Post content as Markdown */
  content: string;
  /** Raw TipTap/ProseMirror JSON content (for custom rendering) */
  contentJson?: string;
  excerpt?: string;
  coverImage?: string;
  metaTitle?: string;
  metaDescription?: string;
  tags: string[];
  publishedAt: string;
}

export interface GalleryPhotoVariant {
  width: number;
  height: number;
  url: string;
  fileSize: number;
}

export interface GalleryPhoto {
  id: string;
  filename: string;
  width?: number;
  height?: number;
  variants: GalleryPhotoVariant[];
  altText?: string;
  decorative: boolean;
  caption?: string;
  tags: string[];
}

export interface JamwidgetsGallery {
  id: string;
  title: string;
  slug: string;
  description?: string;
  decorative: boolean;
  sortOrder: "manual" | "newest" | "oldest";
  coverPhotoId?: string;
  photos: GalleryPhoto[];
  publishedAt?: string;
}

export interface GallerySummary {
  id: string;
  title: string;
  slug: string;
  description?: string;
  decorative: boolean;
  cover?: GalleryPhoto;
  photoCount: number;
  publishedAt: string;
}

/** @deprecated Use JamwidgetsPost instead */
export type SeriphPost = JamwidgetsPost;

// =============================================================================
// Helpers
// =============================================================================

const RETRY_AFTER_CAP_MS = 2000;

/**
 * fetch, but a write that never reached the server fails with words a visitor
 * can read. Reads keep the original error, which is for the developer: they
 * also run in builds and on servers.
 */
async function send(input: string | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (cause) {
    if ((init?.method ?? "GET") === "GET") throw cause;
    throw new Error("Couldn't send that. Check your connection and try again.", { cause });
  }
}

/**
 * fetch for widget requests: a 429 is retried once after the server's
 * Retry-After delay (capped at 2s, 1s if unstated). The server refuses a
 * rate-limited request before doing any work, so retrying a write is safe.
 */
export async function widgetFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  const response = await send(input, init);
  if (response.status !== 429) return response;
  const seconds = Number(response.headers.get("Retry-After"));
  const delay = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, RETRY_AFTER_CAP_MS) : 1000;
  await new Promise((resolve) => setTimeout(resolve, delay));
  return send(input, init);
}

/** Build full API URL from endpoint and path */
export function buildUrl(endpoint: string | undefined, path: string): string {
  const base = (endpoint || DEFAULT_ENDPOINT).replace(/\/+$/, "");
  return `${base}${API_PATH}${path}`;
}

/**
 * Read Jamwidgets config from meta tags in the document head.
 * Looks for:
 * - <meta name="jamwidgets-site-key" content="sk-xxx" />
 * - <meta name="jamwidgets-endpoint" content="https://..." /> (optional)
 *
 * Also supports legacy meta tag names (seriph-site-key, seriph-endpoint) for backward compatibility.
 *
 * @example
 * // In your HTML head:
 * <meta name="jamwidgets-site-key" content="sk-xxx" />
 *
 * // In your JS:
 * const config = getConfigFromMeta();
 * if (config) {
 *   const poll = createPoll({ ...config, slug: "my-poll" });
 * }
 */
export function getConfigFromMeta(): { siteKey: string; endpoint?: string } | null {
  if (typeof document === "undefined") {
    return null;
  }

  // Try new meta tag names first, fall back to legacy names
  const siteKeyMeta = document.querySelector('meta[name="jamwidgets-site-key"]') || document.querySelector('meta[name="seriph-site-key"]');
  const siteKey = siteKeyMeta?.getAttribute("content");

  if (!siteKey) {
    return null;
  }

  const endpointMeta = document.querySelector('meta[name="jamwidgets-endpoint"]') || document.querySelector('meta[name="seriph-endpoint"]');
  const endpoint = endpointMeta?.getAttribute("content") || undefined;

  return { siteKey, endpoint };
}

/** Get site key from config, with fallback to meta tag */
export function getSiteKey(config: JamwidgetsConfig): string {
  if (config.siteKey) {
    return config.siteKey;
  }

  // Try reading from meta tag
  const metaConfig = getConfigFromMeta();
  if (metaConfig?.siteKey) {
    return metaConfig.siteKey;
  }

  throw new Error(
    'siteKey is required. Either pass it as a prop or add <meta name="jamwidgets-site-key" content="your-key" /> to your document head.',
  );
}

/** Resolve full config, merging props with meta tag fallbacks */
export function resolveConfig(config: Partial<JamwidgetsConfig>): JamwidgetsConfig {
  const metaConfig = getConfigFromMeta();

  const siteKey = config.siteKey || metaConfig?.siteKey;
  if (!siteKey) {
    throw new Error(
      'siteKey is required. Either pass it as a prop or add <meta name="jamwidgets-site-key" content="your-key" /> to your document head.',
    );
  }

  return {
    siteKey,
    endpoint: config.endpoint || metaConfig?.endpoint,
  };
}

// =============================================================================
// Visitor Token Management
// =============================================================================

/** Custom visitor ID set by the site (e.g., authenticated user ID) */
let customVisitorId: string | null = null;
let fallbackVisitorId: string | null = null;

/**
 * Set a custom visitor ID (e.g., authenticated user ID).
 * Useful for non-static sites where you have user sessions.
 * Set to null to revert to localStorage-based ID.
 */
export function setVisitorId(id: string | null): void {
  customVisitorId = id;
}

/**
 * Get the current visitor ID.
 * Priority: custom ID > localStorage > generated UUID (SSR fallback)
 */
export function getVisitorId(): string {
  // Use custom ID if set (for authenticated users)
  if (customVisitorId) {
    return customVisitorId;
  }

  if (typeof window === "undefined") return generateUUID();
  let visitorId = "";
  let storageBlocked = false;
  try {
    visitorId = localStorage.getItem(VISITOR_STORAGE_KEY) || "";
  } catch {
    storageBlocked = true;
  }
  if (visitorId) return visitorId;
  visitorId = fallbackVisitorId ?? generateUUID();
  try {
    localStorage.setItem(VISITOR_STORAGE_KEY, visitorId);
  } catch {
    storageBlocked = true;
  }
  fallbackVisitorId = storageBlocked ? visitorId : null;
  return visitorId;
}

/**
 * Error thrown when the Jamwidgets API answers with a non-2xx status.
 * `message` is the server's own explanation when it sent one.
 */
export class JamwidgetsApiError extends Error {
  readonly status: number;
  /** Server error code, e.g. "validation" or "notFound", when available */
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "JamwidgetsApiError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Build an error from a failed API response. Reads the server's
 * `{ message, code }` body; falls back to `context` and the status code,
 * since `statusText` is empty over HTTP/2.
 */
export async function apiError(response: Response, context: string): Promise<JamwidgetsApiError> {
  let message = "";
  let code: string | undefined;
  try {
    const body = (await response.json()) as { message?: unknown; code?: unknown };
    if (typeof body?.message === "string") message = body.message.trim();
    if (typeof body?.code === "string") code = body.code;
  } catch {
    // Not JSON (a proxy page, an empty body): use the fallback below.
  }
  return new JamwidgetsApiError(message || `${context} (HTTP ${response.status})`, response.status, code);
}

/** True when the API said the requested content (poll, gallery, post…) does not exist. */
export function isNotFound(error: unknown): boolean {
  return error instanceof JamwidgetsApiError && error.status === 404;
}

const warnedMissing = new Set<string>();

/**
 * Tell the site owner, once per page, that a widget's content is missing.
 * Widgets render nothing in that case, so visitors never see an error for a
 * typo'd slug or content that is not published yet.
 */
export function warnMissingContent(widget: string, slug: string): void {
  const key = `${widget}:${slug}`;
  if (warnedMissing.has(key)) return;
  warnedMissing.add(key);
  console.warn(`[jamwidgets] ${widget} "${slug}" was not found, so it is hidden. Create or publish it in the Jamwidgets dashboard.`);
}

/** Get common headers for API requests */
function getHeaders(siteKey: string, path?: string): Record<string, string> {
  let visitorId: string;
  try {
    visitorId = getVisitorId();
  } catch {
    // Fallback if localStorage access fails (e.g., private browsing, SSR)
    visitorId = generateUUID();
  }
  return {
    ...getAttributionHeaders(path),
    "X-Jamwidgets-Key": siteKey,
    "X-Jamwidgets-Visitor": visitorId,
    // Legacy headers for backward compatibility with older server versions
    "X-Seriph-Key": siteKey,
    "X-Seriph-Visitor": visitorId,
  };
}

// =============================================================================
// Site config + powered-by attribution
// =============================================================================

/** Per-site config exposed at `GET /api/v1/site` (plan-derived flags). */
export interface SiteConfig {
  name: string;
  slug: string;
  /** True on Free; render the "Powered by Jamwidgets" attribution. */
  showPoweredBy: boolean;
}

/** Where the powered-by footer links. */
export const POWERED_BY_URL = "https://jamwidgets.com/?utm_source=powered_by";
export const POWERED_BY_LABEL = "Powered by Jamwidgets";

const siteConfigCache = new Map<string, Promise<SiteConfig | null>>();

/**
 * Fetch (and cache, per endpoint+key) the site config. Returns null on failure.
 * Used by rendered widgets to decide whether to show the powered-by footer.
 */
export async function fetchSiteConfig(options: JamwidgetsConfig): Promise<SiteConfig | null> {
  const { endpoint } = options;
  const siteKey = getSiteKey(options);
  const cacheKey = `${endpoint ?? DEFAULT_ENDPOINT}::${siteKey}`;
  const existing = siteConfigCache.get(cacheKey);
  if (existing) return existing;

  const url = buildUrl(endpoint, "/site");
  const promise = widgetFetch(url, { headers: getHeaders(siteKey) })
    .then(async (response) => {
      if (!response.ok) return null;
      const data = await response.json();
      return (data.site_config ?? null) as SiteConfig | null;
    })
    .catch(() => null);

  siteConfigCache.set(cacheKey, promise);
  return promise;
}

// =============================================================================
// API Functions - Forms
// =============================================================================

export interface SubmitFormOptions extends JamwidgetsConfig {
  formSlug: string;
  data: Record<string, unknown>;
  /**
   * When the form was shown, in Unix seconds. The server holds submissions
   * sent within a few seconds of this for review, so pass the real load time
   * (FormController does) or leave it out; never the time of submission.
   */
  formLoadTime?: number;
  /**
   * Idempotency key. Reuse it when retrying the same submission so the
   * server stores it once; a new one is generated when omitted.
   */
  requestId?: string;
}

/**
 * A form's fields as `data` for `submitForm` or a form controller. Fields that
 * share a name, such as a group of ticked checkboxes, become a list; a field
 * on its own stays a string. A file is sent as its name only: Jamwidgets
 * forms don't take uploads.
 */
export function formValues(form: FormData): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const name of new Set(form.keys())) {
    const entries = form.getAll(name).map((entry) => (typeof entry === "string" ? entry : entry.name));
    values[name] = entries.length > 1 ? entries : entries[0];
  }
  return values;
}

export async function submitForm(options: SubmitFormOptions): Promise<FormSubmitResponse> {
  const { endpoint, formSlug, data, formLoadTime, requestId } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, `/forms/${formSlug}/submit`);

  const payload: Record<string, unknown> = { ...data, _seriph_id: requestId || generateUUID() };
  if (formLoadTime) payload._seriph_ts = formLoadTime;

  const response = await widgetFetch(url, {
    method: "POST",
    headers: {
      ...getHeaders(siteKey),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw await apiError(response, "Form submission failed");
  }

  return response.json();
}

// =============================================================================
// API Functions - Comments
// =============================================================================

export interface FetchCommentsOptions extends JamwidgetsConfig {
  pageId: string;
}

export async function fetchComments(options: FetchCommentsOptions): Promise<Comment[]> {
  const { endpoint, pageId } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, `/comments/${encodeURIComponent(pageId)}`);

  const response = await widgetFetch(url, {
    headers: getHeaders(siteKey),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to fetch comments");
  }

  const data = await response.json();
  return data.comment_threads || [];
}

export interface PostCommentOptions extends JamwidgetsConfig {
  pageId: string;
  authorName: string;
  authorEmail?: string;
  content: string;
  /** ID of the comment being replied to, as returned in `Comment.id` */
  parentId?: string | number;
  /** Honeypot field value; real visitors leave it empty */
  honeypot?: string;
  /** When the comment form was shown, in Unix seconds (never the submit time) */
  formLoadTime?: number;
}

/** Comment IDs arrive as strings; the API takes the parent as an integer. */
function commentParentId(parentId: string | number | undefined): number | undefined {
  if (parentId === undefined || parentId === "") return undefined;
  const text = String(parentId).trim();
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) {
    throw new Error(`Invalid parentId "${parentId}": expected a comment ID`);
  }
  return Number(text);
}

export async function postComment(options: PostCommentOptions): Promise<Comment> {
  const { endpoint, pageId, authorName, authorEmail, content, honeypot, formLoadTime } = options;
  const parentId = commentParentId(options.parentId);
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, `/comments/${encodeURIComponent(pageId)}`);

  const response = await widgetFetch(url, {
    method: "POST",
    headers: {
      ...getHeaders(siteKey, pageId),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      authorName,
      authorEmail,
      content,
      parentId,
      _gotcha: honeypot || undefined,
      _seriph_ts: formLoadTime || undefined,
    }),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to post comment");
  }

  const data = await response.json();
  return data.comment;
}

// =============================================================================
// API Functions - Reactions
// =============================================================================

export interface FetchReactionsOptions extends JamwidgetsConfig {
  pageId: string;
}

export interface FetchReactionsResponse extends ReactionCounts {
  /** Reaction types the current visitor has added (based on visitor token) */
  userReactions: string[];
}

export async function fetchReactions(options: FetchReactionsOptions): Promise<FetchReactionsResponse> {
  const { endpoint, pageId } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, `/reactions/${encodeURIComponent(pageId)}`);

  const response = await widgetFetch(url, {
    headers: getHeaders(siteKey),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to fetch reactions");
  }

  const data = await response.json();
  const result = data.reaction_counts_with_user;
  return {
    ...result,
    userReactions: result.userReactions || [],
  };
}

export interface AddReactionOptions extends JamwidgetsConfig {
  pageId: string;
  reactionType?: string;
}

export async function addReaction(options: AddReactionOptions): Promise<{ reactionType: string; count: number }> {
  const { endpoint, pageId, reactionType = "like" } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, `/reactions/${encodeURIComponent(pageId)}`);

  const response = await widgetFetch(url, {
    method: "POST",
    headers: {
      ...getHeaders(siteKey, pageId),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ reactionType }),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to add reaction");
  }

  const data = await response.json();
  return data.reaction;
}

export interface RemoveReactionOptions extends JamwidgetsConfig {
  pageId: string;
  reactionType?: string;
}

export async function removeReaction(options: RemoveReactionOptions): Promise<{ reactionType: string; count: number }> {
  const { endpoint, pageId, reactionType = "like" } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, `/reactions/${encodeURIComponent(pageId)}`);

  const response = await widgetFetch(url, {
    method: "DELETE",
    headers: {
      ...getHeaders(siteKey),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ reactionType }),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to remove reaction");
  }

  const data = await response.json();
  return data.reaction;
}

// =============================================================================
// API Functions - Subscriptions
// =============================================================================

export interface SubscribeOptions extends JamwidgetsConfig {
  email: string;
  /** Honeypot field value; real visitors leave it empty */
  honeypot?: string;
}

export async function subscribe(options: SubscribeOptions): Promise<SubscribeResponse> {
  const { endpoint, email, honeypot } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, "/subscribe");

  const response = await widgetFetch(url, {
    method: "POST",
    headers: {
      ...getHeaders(siteKey),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, _gotcha: honeypot || undefined }),
  });

  if (!response.ok) {
    throw await apiError(response, "Subscription failed");
  }

  return response.json();
}

// =============================================================================
// API Functions - Posts
// =============================================================================

/** Options for build-time (server-side) reads. */
export interface ServerReadOptions {
  /** Site origin sent by build-time loaders for allowed-origin validation. */
  origin?: string;
  /** User-Agent sent by build-time loaders. */
  userAgent?: string;
}

function serverReadHeaders(options: ServerReadOptions): Record<string, string> {
  return {
    ...(options.origin ? { Origin: options.origin } : {}),
    ...(options.userAgent ? { "User-Agent": options.userAgent } : {}),
  };
}

export interface FetchPostsOptions extends JamwidgetsConfig, ServerReadOptions {
  /** Filter posts by tag */
  tag?: string;
  /** Maximum number of posts to fetch (default: 500) */
  limit?: number;
  /**
   * Pass false for a list of titles: each post comes with an empty `content`
   * and no `contentJson`, which makes the response far smaller (default: true)
   */
  content?: boolean;
  /** Aborts the request, for example after a timeout */
  signal?: AbortSignal;
}

export async function fetchPosts(options: FetchPostsOptions): Promise<JamwidgetsPost[]> {
  const { endpoint, tag, limit = 500 } = options;
  const siteKey = getSiteKey(options);
  const baseUrl = (endpoint || DEFAULT_ENDPOINT).replace(/\/+$/, "") + API_PATH;

  const url = new URL(`${baseUrl}/posts`);
  url.searchParams.set("limit", String(limit));
  if (tag) {
    url.searchParams.set("tag", tag);
  }
  if (options.content === false) {
    url.searchParams.set("content", "false");
  }

  const response = await widgetFetch(url.toString(), {
    headers: { ...getHeaders(siteKey), ...serverReadHeaders(options) },
    signal: options.signal,
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to fetch posts");
  }

  const data = await response.json();
  return data.posts;
}

export interface FetchPostOptions extends JamwidgetsConfig, ServerReadOptions {
  /** The post slug to fetch */
  slug: string;
}

export async function fetchPost(options: FetchPostOptions): Promise<JamwidgetsPost | null> {
  const { endpoint, slug } = options;
  const siteKey = getSiteKey(options);
  const baseUrl = (endpoint || DEFAULT_ENDPOINT).replace(/\/+$/, "") + API_PATH;

  const response = await widgetFetch(`${baseUrl}/posts/${encodeURIComponent(slug)}`, {
    headers: { ...getHeaders(siteKey), ...serverReadHeaders(options) },
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw await apiError(response, "Failed to fetch post");
  }

  const data = await response.json();
  return data.public_post || data;
}

// =============================================================================
// API Functions - Galleries
// =============================================================================

export interface FetchGalleriesOptions extends JamwidgetsConfig {
  after?: string;
  limit?: number;
  /** Site origin sent by build-time loaders for allowed-origin validation. */
  origin?: string;
}

export interface GalleryPage {
  galleries: GallerySummary[];
  nextCursor?: string;
}

export async function fetchGalleries(options: FetchGalleriesOptions): Promise<GalleryPage> {
  const siteKey = getSiteKey(options);
  const url = new URL(buildUrl(options.endpoint, "/galleries"));
  url.searchParams.set("limit", String(options.limit ?? 100));
  if (options.after) url.searchParams.set("after", options.after);
  const response = await widgetFetch(url, {
    headers: {
      ...getHeaders(siteKey),
      ...(options.origin ? { Origin: options.origin } : {}),
    },
  });
  if (!response.ok) throw await apiError(response, "Failed to fetch galleries");
  return response.json();
}

export interface FetchGalleryOptions extends JamwidgetsConfig {
  slug: string;
  tag?: string;
  /** Site origin sent by build-time loaders for allowed-origin validation. */
  origin?: string;
}

export async function fetchGallery(options: FetchGalleryOptions): Promise<JamwidgetsGallery | null> {
  const siteKey = getSiteKey(options);
  const url = new URL(buildUrl(options.endpoint, `/galleries/${encodeURIComponent(options.slug)}`));
  if (options.tag) url.searchParams.set("tag", options.tag);
  const response = await widgetFetch(url, {
    headers: {
      ...getHeaders(siteKey),
      ...(options.origin ? { Origin: options.origin } : {}),
    },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw await apiError(response, "Failed to fetch gallery");
  const data = await response.json();
  return data.gallery ?? data;
}

export interface FetchRandomPhotoOptions extends FetchGalleryOptions {
  seed?: string;
}

export async function fetchRandomPhoto(options: FetchRandomPhotoOptions): Promise<GalleryPhoto | null> {
  const siteKey = getSiteKey(options);
  const url = new URL(buildUrl(options.endpoint, `/galleries/${encodeURIComponent(options.slug)}/random`));
  if (options.tag) url.searchParams.set("tag", options.tag);
  if (options.seed) url.searchParams.set("seed", options.seed);
  const response = await widgetFetch(url, {
    headers: {
      ...getHeaders(siteKey),
      ...(options.origin ? { Origin: options.origin } : {}),
    },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw await apiError(response, "Failed to fetch random photo");
  const data = await response.json();
  return data.gallery_photo ?? data.galleryPhoto ?? data;
}

// =============================================================================
// API Functions - Waitlist
// =============================================================================

export interface JoinWaitlistOptions extends JamwidgetsConfig {
  email: string;
  name?: string;
  /** Where the signup came from (e.g., "homepage", "blog") */
  source?: string;
}

export interface JoinWaitlistResponse {
  success: boolean;
  message: string;
  /** Position in waitlist (if site chooses to show it) */
  position?: number;
}

export async function joinWaitlist(options: JoinWaitlistOptions): Promise<JoinWaitlistResponse> {
  const { endpoint, email, name, source } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, "/waitlist");

  const response = await widgetFetch(url, {
    method: "POST",
    headers: {
      ...getHeaders(siteKey),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, name, source }),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to join waitlist");
  }

  return response.json();
}

// =============================================================================
// API Functions - Views
// =============================================================================

export interface ViewCountsOptions extends JamwidgetsConfig {
  pageId: string;
}

export interface ViewCounts {
  pageId: string;
  views: number;
  uniqueVisitors: number;
}

export interface RecordViewResponse extends ViewCounts {
  isNewVisitor: boolean;
}

export async function getViewCounts(options: ViewCountsOptions): Promise<ViewCounts> {
  const { endpoint, pageId } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, `/views/${encodeURIComponent(pageId)}`);

  const response = await widgetFetch(url, {
    headers: getHeaders(siteKey),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to get view counts");
  }

  const data = await response.json();
  return data.page_view_counts;
}

export async function recordView(options: ViewCountsOptions): Promise<RecordViewResponse> {
  const { endpoint, pageId } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, `/views/${encodeURIComponent(pageId)}`);

  const response = await widgetFetch(url, {
    method: "POST",
    headers: getHeaders(siteKey),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to record view");
  }

  const data = await response.json();
  return data.record_view_response;
}

// =============================================================================
// API Functions - Feedback
// =============================================================================

export type FeedbackType = "bug" | "feature" | "general";

export interface SubmitFeedbackOptions extends JamwidgetsConfig {
  type: FeedbackType;
  content: string;
  email?: string;
  /** Page URL where feedback was submitted */
  pageUrl?: string;
}

export interface SubmitFeedbackResponse {
  success: boolean;
  message: string;
}

export async function submitFeedback(options: SubmitFeedbackOptions): Promise<SubmitFeedbackResponse> {
  const { endpoint, type, content, email, pageUrl } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, "/feedback");

  const response = await widgetFetch(url, {
    method: "POST",
    headers: {
      ...getHeaders(siteKey),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      feedback_type: type,
      content,
      email,
      page_url: pageUrl,
    }),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to submit feedback");
  }

  return response.json();
}

// =============================================================================
// API Functions - Polls
// =============================================================================

export type ShowResultsMode = "always" | "afterVote" | "afterEnd" | "never";

export interface PollOption {
  id: string;
  text: string;
}

export interface PollSettings {
  multiSelect: boolean;
  showResults: ShowResultsMode;
}

export interface Poll {
  id: string;
  slug: string;
  question: string;
  options: PollOption[];
  settings: PollSettings;
  endsAt: string | null;
  isActive: boolean;
}

export interface PollWithResults extends Poll {
  /** Votes per option ID; empty when the poll's settings hide results */
  results: Record<string, number>;
  totalVotes: number;
  /** Options the current visitor has voted for; null before they vote */
  userVotes: string[] | null;
}

/** What a poll widget should show the current visitor. */
export interface PollView {
  hasVoted: boolean;
  isEnded: boolean;
  /** The visitor may still vote */
  canVote: boolean;
  /** Counts are visible; the server sends none when settings hide them */
  showResults: boolean;
  /** Footer status */
  status: "" | "Ended" | "Closed" | "Voted";
}

export function describePoll(poll: PollWithResults, now: Date = new Date()): PollView {
  const hasVoted = !!poll.userVotes && poll.userVotes.length > 0;
  const isEnded = poll.endsAt ? new Date(poll.endsAt) < now : false;
  return {
    hasVoted,
    isEnded,
    canVote: poll.isActive && !isEnded && !hasVoted,
    showResults: Object.keys(poll.results).length > 0,
    status: isEnded ? "Ended" : !poll.isActive ? "Closed" : hasVoted ? "Voted" : "",
  };
}

/**
 * Whether a visitor who just voted may see counts. Mirrors the server, so an
 * older server that returns counts with every vote cannot reveal hidden ones.
 */
function resultsVisibleAfterVote(poll: Poll, now: Date = new Date()): boolean {
  switch (poll.settings.showResults) {
    case "always":
    case "afterVote":
      return true;
    case "afterEnd":
      return !!poll.endsAt && new Date(poll.endsAt) < now;
    default:
      return false;
  }
}

export interface FetchPollOptions extends JamwidgetsConfig {
  slug: string;
}

export async function fetchPoll(options: FetchPollOptions): Promise<PollWithResults> {
  const { endpoint, slug } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, `/polls/${encodeURIComponent(slug)}`);

  const response = await widgetFetch(url, {
    headers: getHeaders(siteKey),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to fetch poll");
  }

  const data = await response.json();
  return data.poll_with_results;
}

export interface VotePollOptions extends JamwidgetsConfig {
  slug: string;
  selectedOptions: string[];
}

export interface VotePollResponse {
  success: boolean;
  results: Record<string, number>;
  totalVotes: number;
}

export async function votePoll(options: VotePollOptions): Promise<VotePollResponse> {
  const { endpoint, slug, selectedOptions } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, `/polls/${encodeURIComponent(slug)}/vote`);

  const response = await widgetFetch(url, {
    method: "POST",
    headers: {
      ...getHeaders(siteKey),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ selectedOptions }),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to vote");
  }

  const data = await response.json();
  return data.vote_response;
}

// =============================================================================
// API Functions - Announcements
// =============================================================================

export type AnnouncementType = "info" | "warning" | "success" | "error";

export interface Announcement {
  id: string;
  content: string;
  announcementType: AnnouncementType;
  linkUrl?: string;
  linkText?: string;
  isDismissible: boolean;
}

export interface FetchAnnouncementsOptions extends JamwidgetsConfig {}

export async function fetchAnnouncements(options: FetchAnnouncementsOptions): Promise<Announcement[]> {
  const { endpoint } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, "/announcements");

  const response = await widgetFetch(url, {
    headers: getHeaders(siteKey),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to fetch announcements");
  }

  const data = await response.json();
  return data.announcements || [];
}

export interface DismissAnnouncementOptions extends JamwidgetsConfig {
  /** The announcement's `id`; the API sends it as a string */
  announcementId: string | number;
}

export async function dismissAnnouncement(options: DismissAnnouncementOptions): Promise<void> {
  const { endpoint, announcementId } = options;
  const siteKey = getSiteKey(options);
  const url = buildUrl(endpoint, `/announcements/${encodeURIComponent(String(announcementId))}/dismiss`);

  const response = await widgetFetch(url, {
    method: "POST",
    headers: getHeaders(siteKey),
  });

  if (!response.ok) {
    throw await apiError(response, "Failed to dismiss announcement");
  }
}

// =============================================================================
// Controllers - Headless state management
// =============================================================================

/**
 * Lifecycle of a widget controller. `notFound` means the configured content
 * (a poll slug, for example) does not exist or is not published: render
 * nothing rather than an error.
 */
export type ControllerStatus = "idle" | "loading" | "success" | "error" | "notFound";

/** State for subscribe controllers */
export interface SubscribeState {
  status: ControllerStatus;
  message: string | null;
  error: Error | null;
}

/** State for form controllers */
export interface FormState {
  status: ControllerStatus;
  message: string | null;
  error: Error | null;
}

/** State for reactions controllers */
export interface ReactionsState {
  counts: Record<string, number>;
  userReactions: string[];
  status: ControllerStatus;
  error: Error | null;
}

/** State for comments controllers */
export interface CommentsState {
  comments: Comment[];
  status: ControllerStatus;
  error: Error | null;
}

/** State for waitlist controllers */
export interface WaitlistState {
  status: ControllerStatus;
  message: string | null;
  position: number | null;
  error: Error | null;
}

export type ControllerListener<T> = (state: T) => void;

/**
 * Headless controller for subscribe forms.
 * Manages state without any DOM/framework dependencies.
 *
 * @example
 * const controller = new SubscribeController({ siteKey: 'xxx' });
 * controller.subscribe((state) => {
 *   console.log(state.status, state.message, state.error);
 * });
 * await controller.submit('user@example.com');
 */
export class SubscribeController {
  private config: JamwidgetsConfig;
  private listeners: Set<ControllerListener<SubscribeState>> = new Set();
  private _state: SubscribeState = { status: "idle", message: null, error: null };

  constructor(config: JamwidgetsConfig) {
    this.config = config;
  }

  /** Get current state */
  getState(): SubscribeState {
    return { ...this._state };
  }

  /** Subscribe to state changes */
  subscribe(listener: ControllerListener<SubscribeState>): () => void {
    this.listeners.add(listener);
    // Immediately call with current state
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  /** Submit email for subscription */
  async submit(email: string): Promise<SubscribeResponse> {
    this._state = { status: "loading", message: null, error: null };
    this.notify();

    try {
      const result = await subscribe({ ...this.config, email });
      this._state = { status: "success", message: result.message, error: null };
      this.notify();
      return result;
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { status: "error", message: error.message, error };
      this.notify();
      throw error;
    }
  }

  /** Reset to idle state */
  reset(): void {
    this._state = { status: "idle", message: null, error: null };
    this.notify();
  }
}

/**
 * Headless controller for waitlist forms.
 * Manages state without any DOM/framework dependencies.
 *
 * @example
 * const controller = new WaitlistController({ siteKey: 'xxx' });
 * controller.subscribe((state) => {
 *   console.log(state.status, state.message, state.position);
 * });
 * await controller.join('user@example.com', { name: 'John', source: 'homepage' });
 */
export class WaitlistController {
  private config: JamwidgetsConfig;
  private listeners: Set<ControllerListener<WaitlistState>> = new Set();
  private _state: WaitlistState = { status: "idle", message: null, position: null, error: null };

  constructor(config: JamwidgetsConfig) {
    this.config = config;
  }

  getState(): WaitlistState {
    return { ...this._state };
  }

  subscribe(listener: ControllerListener<WaitlistState>): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  /** Join the waitlist */
  async join(email: string, options?: { name?: string; source?: string }): Promise<JoinWaitlistResponse> {
    this._state = { status: "loading", message: null, position: null, error: null };
    this.notify();

    try {
      const result = await joinWaitlist({
        ...this.config,
        email,
        name: options?.name,
        source: options?.source,
      });
      this._state = {
        status: "success",
        message: result.message,
        position: result.position ?? null,
        error: null,
      };
      this.notify();
      return result;
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { status: "error", message: error.message, position: null, error };
      this.notify();
      throw error;
    }
  }

  reset(): void {
    this._state = { status: "idle", message: null, position: null, error: null };
    this.notify();
  }
}

/**
 * Headless controller for forms.
 * Manages state without any DOM/framework dependencies.
 */
export class FormController {
  private config: JamwidgetsConfig;
  private formSlug: string;
  private listeners: Set<ControllerListener<FormState>> = new Set();
  private loadTime: number;
  /** Idempotency key reused while the same data is retried */
  private pending: { body: string; requestId: string } | null = null;
  private _state: FormState = { status: "idle", message: null, error: null };

  constructor(config: JamwidgetsConfig, formSlug: string) {
    this.config = config;
    this.formSlug = formSlug;
    this.loadTime = Math.floor(Date.now() / 1000);
  }

  getState(): FormState {
    return { ...this._state };
  }

  subscribe(listener: ControllerListener<FormState>): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  async submit(data: Record<string, unknown>): Promise<FormSubmitResponse> {
    this._state = { status: "loading", message: null, error: null };
    this.notify();

    try {
      const body = JSON.stringify(data);
      if (this.pending?.body !== body) {
        this.pending = { body, requestId: generateUUID() };
      }
      const attempt = this.pending;
      const result = await submitForm({
        ...this.config,
        formSlug: this.formSlug,
        data,
        formLoadTime: this.loadTime,
        requestId: attempt.requestId,
      });
      // An overlapping submit with other data may own the key by now.
      if (this.pending === attempt) this.pending = null;
      this._state = { status: "success", message: result.message, error: null };
      this.notify();
      return result;
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { status: "error", message: error.message, error };
      this.notify();
      throw error;
    }
  }

  reset(): void {
    this._state = { status: "idle", message: null, error: null };
    this.loadTime = Math.floor(Date.now() / 1000);
    this.pending = null;
    this.notify();
  }
}

/**
 * Headless controller for reactions.
 * Manages state and counts without any DOM/framework dependencies.
 */
export class ReactionsController {
  private config: JamwidgetsConfig;
  private pageId: string;
  private listeners: Set<ControllerListener<ReactionsState>> = new Set();
  private _state: ReactionsState = { counts: {}, userReactions: [], status: "idle", error: null };
  /** Every type added or removed here, in order: counts asked for before one don't know about it */
  private changed: string[] = [];
  private loads = 0;
  /** The load whose counts are shown: one asked for earlier that answers or fails later changes nothing */
  private shown = 0;

  constructor(config: JamwidgetsConfig, pageId: string) {
    this.config = config;
    this.pageId = pageId;
  }

  getState(): ReactionsState {
    return { ...this._state, counts: { ...this._state.counts }, userReactions: [...this._state.userReactions] };
  }

  subscribe(listener: ControllerListener<ReactionsState>): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  /** Fetch reactions from the server */
  async fetch(): Promise<ReactionsState> {
    this._state = { ...this._state, status: "loading", error: null };
    this.notify();
    const before = this.changed.length;
    const load = ++this.loads;

    try {
      const result = await fetchReactions({ ...this.config, pageId: this.pageId });
      if (load < this.shown) return this.getState();
      this.shown = load;
      const since = this.changed.slice(before);
      const { counts, userReactions } = this._state;
      this._state = {
        ...this._state,
        counts: { ...result.counts, ...Object.fromEntries(since.map((type) => [type, counts[type]])) },
        userReactions: [
          ...result.userReactions.filter((type) => !since.includes(type)),
          ...userReactions.filter((type) => since.includes(type)),
        ],
        status: "success",
        error: null,
      };
      this.notify();
      return this.getState();
    } catch (e) {
      if (load < this.shown) return this.getState();
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { ...this._state, status: "error", error };
      this.notify();
      throw error;
    }
  }

  private count(reactionType: string, count: number, userReactions: string[]) {
    this.changed.push(reactionType);
    this._state = { ...this._state, counts: { ...this._state.counts, [reactionType]: count }, userReactions, error: null };
    this.notify();
  }

  async add(reactionType: string = "like"): Promise<void> {
    try {
      const result = await addReaction({ ...this.config, pageId: this.pageId, reactionType });
      this.count(reactionType, result.count, [...this._state.userReactions.filter((r) => r !== reactionType), reactionType]);
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { ...this._state, error };
      this.notify();
      throw error;
    }
  }

  async remove(reactionType: string = "like"): Promise<void> {
    try {
      const result = await removeReaction({ ...this.config, pageId: this.pageId, reactionType });
      this.count(
        reactionType,
        result.count,
        this._state.userReactions.filter((r) => r !== reactionType),
      );
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { ...this._state, error };
      this.notify();
      throw error;
    }
  }
}

/**
 * Headless controller for comments.
 * Manages state and comment list without any DOM/framework dependencies.
 */
export class CommentsController {
  private config: JamwidgetsConfig;
  private pageId: string;
  private listeners: Set<ControllerListener<CommentsState>> = new Set();
  private _state: CommentsState = { comments: [], status: "idle", error: null };
  private loads = 0;
  /** The load whose list is shown: one asked for earlier that answers or fails later never replaces it */
  private shown = 0;

  constructor(config: JamwidgetsConfig, pageId: string) {
    this.config = config;
    this.pageId = pageId;
  }

  getState(): CommentsState {
    return { ...this._state, comments: [...this._state.comments] };
  }

  subscribe(listener: ControllerListener<CommentsState>): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  private async load(): Promise<Comment[]> {
    this._state = { ...this._state, status: "loading", error: null };
    this.notify();
    const load = ++this.loads;
    const comments = await fetchComments({ ...this.config, pageId: this.pageId }).catch((e) => {
      if (load > this.shown) throw e;
      return this._state.comments;
    });
    if (load < this.shown) return this._state.comments;
    this.shown = load;
    this._state = { comments, status: "success", error: null };
    this.notify();
    return comments;
  }

  /** Fetch comments from the server */
  async fetch(): Promise<Comment[]> {
    try {
      return await this.load();
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { ...this._state, status: "error", error };
      this.notify();
      throw error;
    }
  }

  async post(authorName: string, content: string, options?: { authorEmail?: string; parentId?: string | number }): Promise<Comment> {
    let comment: Comment;
    try {
      comment = await postComment({
        ...this.config,
        pageId: this.pageId,
        authorName,
        content,
        authorEmail: options?.authorEmail,
        parentId: options?.parentId,
      });
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { ...this._state, error };
      this.notify();
      throw error;
    }
    const loaded = this._state.status === "success";
    try {
      // Reload to get updated tree structure
      await this.load();
    } catch {
      // The comment is saved. An error here would have the visitor send it
      // again, so the list stays as it was. Another load may have finished
      // while this one ran: then its answer stands.
      if (this._state.status === "loading") {
        this._state = { ...this._state, status: loaded ? "success" : "idle", error: null };
        this.notify();
      }
    }
    return comment;
  }
}

/** State for feedback controllers */
export interface FeedbackState {
  status: ControllerStatus;
  message: string | null;
  error: Error | null;
}

/**
 * Headless controller for feedback forms.
 * Manages state without any DOM/framework dependencies.
 */
export class FeedbackController {
  private config: JamwidgetsConfig;
  private listeners: Set<ControllerListener<FeedbackState>> = new Set();
  private _state: FeedbackState = { status: "idle", message: null, error: null };

  constructor(config: JamwidgetsConfig) {
    this.config = config;
  }

  getState(): FeedbackState {
    return { ...this._state };
  }

  subscribe(listener: ControllerListener<FeedbackState>): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  async submit(type: FeedbackType, content: string, options?: { email?: string; pageUrl?: string }): Promise<SubmitFeedbackResponse> {
    this._state = { status: "loading", message: null, error: null };
    this.notify();

    try {
      const result = await submitFeedback({
        ...this.config,
        type,
        content,
        email: options?.email,
        pageUrl: options?.pageUrl,
      });
      this._state = { status: "success", message: result.message, error: null };
      this.notify();
      return result;
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { status: "error", message: error.message, error };
      this.notify();
      throw error;
    }
  }

  reset(): void {
    this._state = { status: "idle", message: null, error: null };
    this.notify();
  }
}

/** State for poll controllers */
export interface PollState {
  poll: PollWithResults | null;
  status: ControllerStatus;
  error: Error | null;
}

/**
 * Headless controller for polls.
 * Manages poll state, voting, and results.
 */
export class PollController {
  private config: JamwidgetsConfig;
  private slug: string;
  private widget: string;
  private listeners: Set<ControllerListener<PollState>> = new Set();
  private _state: PollState = { poll: null, status: "idle", error: null };

  /** `widget` names the widget in the console warning for a missing poll. */
  constructor(config: JamwidgetsConfig, slug: string, widget = "Poll") {
    this.config = config;
    this.slug = slug;
    this.widget = widget;
  }

  getState(): PollState {
    return { ...this._state };
  }

  subscribe(listener: ControllerListener<PollState>): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  /**
   * Fetch poll data from the server. Resolves `null` (status `notFound`)
   * when the poll does not exist or is not published.
   */
  async fetch(): Promise<PollWithResults | null> {
    this._state = { ...this._state, status: "loading", error: null };
    this.notify();

    try {
      const poll = await fetchPoll({ ...this.config, slug: this.slug });
      this._state = { poll, status: "success", error: null };
      this.notify();
      return poll;
    } catch (e) {
      if (isNotFound(e)) {
        warnMissingContent(this.widget, this.slug);
        this._state = { poll: null, status: "notFound", error: null };
        this.notify();
        return null;
      }
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { ...this._state, status: "error", error };
      this.notify();
      throw error;
    }
  }

  /** Vote on the poll */
  async vote(selectedOptions: string[]): Promise<VotePollResponse> {
    try {
      const result = await votePoll({
        ...this.config,
        slug: this.slug,
        selectedOptions,
      });
      const poll = this._state.poll;
      if (poll) {
        const visible = resultsVisibleAfterVote(poll);
        this._state = {
          ...this._state,
          error: null,
          poll: {
            ...poll,
            results: visible ? result.results : {},
            totalVotes: visible ? result.totalVotes : 0,
            userVotes: selectedOptions,
          },
        };
      }
      this.notify();
      return result;
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { ...this._state, error };
      this.notify();
      throw error;
    }
  }

  /** Check if user has voted */
  hasVoted(): boolean {
    return !!this._state.poll?.userVotes && this._state.poll.userVotes.length > 0;
  }
}

/** State for announcements controllers */
export interface AnnouncementsState {
  announcements: Announcement[];
  dismissed: Set<string>;
  status: ControllerStatus;
  error: Error | null;
}

/**
 * Headless controller for announcements.
 * Manages announcement list and dismissals.
 */
export class AnnouncementsController {
  private config: JamwidgetsConfig;
  private listeners: Set<ControllerListener<AnnouncementsState>> = new Set();
  private _state: AnnouncementsState = {
    announcements: [],
    dismissed: new Set(),
    status: "idle",
    error: null,
  };

  constructor(config: JamwidgetsConfig) {
    this.config = config;
  }

  getState(): AnnouncementsState {
    return {
      ...this._state,
      announcements: [...this._state.announcements],
      dismissed: new Set(this._state.dismissed),
    };
  }

  /** Get visible (non-dismissed) announcements */
  getVisibleAnnouncements(): Announcement[] {
    return this._state.announcements.filter((a) => !this._state.dismissed.has(a.id));
  }

  subscribe(listener: ControllerListener<AnnouncementsState>): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  /** Fetch announcements from the server */
  async fetch(): Promise<Announcement[]> {
    this._state = { ...this._state, status: "loading", error: null };
    this.notify();

    try {
      const announcements = await fetchAnnouncements(this.config);
      this._state = { ...this._state, announcements, status: "success", error: null };
      this.notify();
      return announcements;
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { ...this._state, status: "error", error };
      this.notify();
      throw error;
    }
  }

  /** Dismiss an announcement */
  async dismiss(announcementId: string): Promise<void> {
    try {
      await dismissAnnouncement({ ...this.config, announcementId });
      this._state.dismissed.add(announcementId);
      this._state = { ...this._state, error: null };
      this.notify();
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { ...this._state, error };
      this.notify();
      throw error;
    }
  }
}

/** State for view counts controllers */
export interface ViewCountsState {
  pageId: string;
  views: number;
  uniqueVisitors: number;
  status: ControllerStatus;
  error: Error | null;
}

/**
 * Headless controller for view counts.
 * Tracks page views and unique visitors.
 */
export class ViewCountsController {
  private config: JamwidgetsConfig;
  private pageId: string;
  private listeners: Set<ControllerListener<ViewCountsState>> = new Set();
  private _state: ViewCountsState;

  constructor(config: JamwidgetsConfig, pageId: string) {
    this.config = config;
    this.pageId = pageId;
    this._state = { pageId, views: 0, uniqueVisitors: 0, status: "idle", error: null };
  }

  getState(): ViewCountsState {
    return { ...this._state };
  }

  subscribe(listener: ControllerListener<ViewCountsState>): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  /** Fetch view counts from the server */
  async fetch(): Promise<ViewCounts> {
    this._state = { ...this._state, status: "loading", error: null };
    this.notify();

    try {
      const counts = await getViewCounts({ ...this.config, pageId: this.pageId });
      this._state = {
        ...this._state,
        views: counts.views,
        uniqueVisitors: counts.uniqueVisitors,
        status: "success",
        error: null,
      };
      this.notify();
      return counts;
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { ...this._state, status: "error", error };
      this.notify();
      throw error;
    }
  }

  /** Record a view (automatically tracks unique visitors via visitor token) */
  async record(): Promise<RecordViewResponse> {
    this._state = { ...this._state, status: "loading", error: null };
    this.notify();

    try {
      const result = await recordView({ ...this.config, pageId: this.pageId });
      this._state = {
        ...this._state,
        views: result.views,
        uniqueVisitors: result.uniqueVisitors,
        status: "success",
        error: null,
      };
      this.notify();
      return result;
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this._state = { ...this._state, status: "error", error };
      this.notify();
      throw error;
    }
  }
}

export {
  trackPageview,
  initAnalytics,
  type TrackPageviewOptions,
} from "./beacon.js";

export {
  createPostFeed,
  PostsUnavailableError,
  type PostFeed,
  type PostFeedOptions,
  type PostFeedReadOptions,
} from "./post-feed.js";
