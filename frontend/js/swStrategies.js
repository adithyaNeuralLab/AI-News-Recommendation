/**
 * Pure, unit-testable Service Worker caching & Background Sync strategy helpers.
 * Imported directly by frontend/sw.js and unit-tested with mocked caches/fetch in Node.
 */

export const CACHE_VERSION = "v3.10";
export const STATIC_CACHE = `ai-newshub-static-${CACHE_VERSION}`;
export const FEED_CACHE = `ai-newshub-feed-${CACHE_VERSION}`;
export const ACTIVE_CACHES = [STATIC_CACHE, FEED_CACHE];
export const SYNC_TAG = "ai-newshub-sync-actions";

const FEED_API_PREFIXES = [
  "/api/v1/news",
  "/api/v1/recommendations",
  "/api/v1/trending",
  "/api/v1/publishers",
  "/api/v1/assistant/digest",
  "/api/v1/entities"
];

const STATIC_EXT_RX = /\.(?:css|js|mjs|json|webmanifest|svg|png|jpg|jpeg|webp|ico|woff2?)$/i;

/**
 * Classify an HTTP request into a caching strategy.
 */
export function classifyRequest(urlInput, method = "GET", acceptHeader = "") {
  if (String(method || "GET").toUpperCase() !== "GET") {
    return "bypass";
  }

  let parsed;
  try {
    parsed = typeof urlInput === "string" ? new URL(urlInput, "http://localhost") : urlInput;
  } catch {
    return "bypass";
  }

  const pathname = parsed.pathname || "/";
  if (pathname.startsWith("/api/v1/events/stream") || pathname.startsWith("/api/events/stream")) {
    return "bypass";
  }

  if (FEED_API_PREFIXES.some(prefix => pathname.startsWith(prefix))) {
    return "feed";
  }

  if (pathname.startsWith("/api/")) {
    return "bypass";
  }

  if (STATIC_EXT_RX.test(pathname)) {
    return "static";
  }

  if (String(acceptHeader || "").includes("text/html") || pathname === "/" || !pathname.includes(".")) {
    return "navigate";
  }

  return "static";
}

/**
 * Cache-First strategy for static assets (CSS, JS, icons, locale JSON, manifest).
 */
export async function cacheFirst(request, { caches, fetch, cacheName = STATIC_CACHE }) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }

  const networkResponse = await fetch(request);
  if (networkResponse && networkResponse.ok) {
    await cache.put(request, networkResponse.clone());
  }
  return networkResponse;
}

/**
 * Stale-While-Revalidate strategy for news feeds & recommendations APIs.
 * Serves cached response immediately when available while refreshing in background.
 */
export async function staleWhileRevalidate(request, { caches, fetch, cacheName = FEED_CACHE }) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const networkPromise = Promise.resolve()
    .then(() => fetch(request))
    .then(async res => {
      if (res && res.ok) {
        await cache.put(request, res.clone());
      }
      return res;
    })
    .catch(() => null);

  if (cached) {
    return { response: cached, revalidationPromise: networkPromise };
  }

  const networkRes = await networkPromise;
  if (networkRes) {
    return { response: networkRes, revalidationPromise: Promise.resolve(networkRes) };
  }

  return {
    response: new Response(JSON.stringify({ offline: true, message: "Offline and no cached feed available" }), {
      status: 503,
      headers: { "Content-Type": "application/json" }
    }),
    revalidationPromise: Promise.resolve(null)
  };
}

/**
 * Network-First strategy for HTML document navigations with `/offline.html` fallback.
 */
export async function networkFirstNavigate(
  request,
  { caches, fetch, cacheName = STATIC_CACHE, offlineFallbackUrl = "/offline.html" }
) {
  const cache = await caches.open(cacheName);
  try {
    const networkRes = await fetch(request);
    if (networkRes && networkRes.ok) {
      await cache.put(request, networkRes.clone());
    }
    return networkRes;
  } catch {
    const cachedPage = await cache.match(request);
    if (cachedPage) return cachedPage;
    const offlinePage = await cache.match(offlineFallbackUrl);
    if (offlinePage) return offlinePage;
    return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

/**
 * Delete stale cache versions during Service Worker activation.
 */
export async function cleanupOldCaches(caches, activeNames = ACTIVE_CACHES) {
  const keys = await caches.keys();
  const keepSet = new Set(activeNames);
  const deleted = [];
  for (const key of keys) {
    if (!keepSet.has(key)) {
      await caches.delete(key);
      deleted.push(key);
    }
  }
  return deleted;
}

/**
 * Replay queued offline actions (bookmarks, reactions, comments, feedback) during Background Sync.
 */
export async function replayQueuedActions(queueItems = [], fetchImpl = fetch) {
  const succeededIds = [];
  const failedItems = [];

  for (const item of queueItems) {
    if (!item || !item.url) continue;
    try {
      const res = await fetchImpl(item.url, {
        method: item.method || "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: item.body !== undefined ? JSON.stringify(item.body) : undefined
      });
      if (res && (res.ok || (res.status >= 400 && res.status < 500))) {
        succeededIds.push(item.id);
      } else {
        failedItems.push(item);
      }
    } catch {
      failedItems.push(item);
    }
  }

  return { succeededIds, failedItems };
}
