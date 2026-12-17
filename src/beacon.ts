import { API_PATH, DEFAULT_ENDPOINT, getConfigFromMeta, type JamwidgetsConfig } from "./index.js";
import { getSessionId } from "./attribution.js";

export interface TrackPageviewOptions extends Partial<JamwidgetsConfig> {
  /** Path to record. Defaults to `location.pathname`. */
  path?: string;
}

/** Where a page load came from, as the page-view beacon sends it. */
export interface PageviewSource {
  source?: string;
  medium?: string;
  campaign?: string;
  referrer?: string;
}

/**
 * Where a page load came from: the link's tags (utm_source, else ref;
 * utm_medium; utm_campaign) and the host of a referrer on another site.
 * Never the referrer's path or query, which can carry private values. The
 * API decides which values it keeps; long ones are cut short here only so a
 * stray parameter can't get the view refused.
 */
export function pageviewSource(href: string, referrer: string): PageviewSource {
  const result: PageviewSource = {};
  let here: URL;
  try {
    here = new URL(href);
  } catch {
    return result;
  }
  const tag = (name: string) => here.searchParams.get(name)?.trim().slice(0, 256) || undefined;
  const source = tag("utm_source") ?? tag("ref");
  if (source) result.source = source;
  const medium = tag("utm_medium");
  if (medium) result.medium = medium;
  const campaign = tag("utm_campaign");
  if (campaign) result.campaign = campaign;
  try {
    const from = new URL(referrer);
    const host = from.hostname.toLowerCase();
    const self = here.hostname.toLowerCase();
    const sameSite = host === self || host.endsWith(`.${self}`) || self.endsWith(`.${host}`);
    if ((from.protocol === "https:" || from.protocol === "http:") && host && !sameSite) result.referrer = host;
  } catch {
    // No referrer, or not a URL.
  }
  return result;
}

// Only a document's first page view says where the visitor came from: a
// single-page app's later views share its referrer and landing link.
let sourceSent = false;

export function trackPageview(options: TrackPageviewOptions = {}): void {
  if (typeof window === "undefined") return;

  const meta = getConfigFromMeta();
  const siteKey = options.siteKey || meta?.siteKey;
  if (!siteKey) return;

  const endpoint = options.endpoint || meta?.endpoint || DEFAULT_ENDPOINT;
  const url = `${endpoint.replace(/\/+$/, "")}${API_PATH}/e`;
  const path = options.path ?? window.location.pathname;
  const source = sourceSent ? {} : pageviewSource(window.location.href, document.referrer);
  sourceSent = true;

  try {
    void fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-jamwidgets-key": siteKey },
      body: JSON.stringify({ path, sessionId: getSessionId(), ...source }),
      keepalive: true,
      mode: "cors",
      credentials: "omit",
    }).catch(() => {});
  } catch {
    // Analytics must not break its host page if fetch throws synchronously.
  }
}

let started = false;

export function initAnalytics(options: TrackPageviewOptions = {}): void {
  if (started || typeof window === "undefined") return;
  started = true;

  let lastPath = "";
  const fire = () => {
    const path = options.path ?? window.location.pathname;
    if (path === lastPath) return;
    lastPath = path;
    trackPageview({ ...options, path });
  };

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", fire, { once: true });
  } else {
    fire();
  }

  const patch = (name: "pushState" | "replaceState") => {
    const original = history[name];
    history[name] = function (this: History, ...args: Parameters<History["pushState"]>) {
      const result = original.apply(this, args);
      fire();
      return result;
    };
  };
  patch("pushState");
  patch("replaceState");
  window.addEventListener("popstate", fire);
}
