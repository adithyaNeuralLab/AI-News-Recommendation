/**
 * Pure, unit-testable Service Worker caching & Background Sync strategy helpers.
 * Imported directly by frontend/sw.js and unit-tested with mocked caches/fetch in Node.
 */

export const CACHE_VERSION = "v3.11";
export const STATIC_CACHE = `ai-newshub-static-${CACHE_VERSION}`;
export const FEED_CACHE = `ai-newshub-feed-${CACHE_VERSION}`;
export const ACTIVE_CACHES = [STATIC_CACHE, FEED_CACHE];
export const SYNC_TAG = "ai-newshub-sync-actions";
export const TOMBSTONE_SYNC_TAG = "ai-newshub-tombstones";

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

/**
 * Sync takedown tombstones from the server and purge unpublished/deleted articles
 * from the Service Worker's cached feed responses.
 */
export async function syncTombstonesFromServer({
  caches,
  fetch: fetchImpl = fetch,
  feedCacheName = FEED_CACHE,
  since = ""
}) {
  const url = since
    ? `/api/v1/sync/tombstones?since=${encodeURIComponent(since)}`
    : "/api/v1/sync/tombstones";

  const res = await fetchImpl(url, { credentials: "same-origin" });
  if (!res || !res.ok) {
    return { purgedCacheEntries: 0, tombstones: [], serverTime: new Date().toISOString() };
  }

  const data = await res.json();
  const tombstones = Array.isArray(data?.tombstones) ? data.tombstones : [];
  const purgeIds = new Set(
    tombstones
      .filter(t => t && (t.action === "unpublished" || t.action === "deleted"))
      .map(t => String(t.newsId))
  );

  let purgedCacheEntries = 0;
  if (purgeIds.size > 0 && caches) {
    const cache = await caches.open(feedCacheName);
    const keys = typeof cache.keys === "function" ? await cache.keys() : [];

    for (const req of keys) {
      const reqUrl = typeof req === "string" ? req : req?.url || "";
      const directMatch = Array.from(purgeIds).some(id => reqUrl.includes(`/${id}`));
      if (directMatch) {
        await cache.delete(req);
        purgedCacheEntries += 1;
        continue;
      }

      const cachedRes = await cache.match(req);
      if (!cachedRes) continue;
      try {
        const payload = await cachedRes.clone().json();
        if (Array.isArray(payload)) {
          const filtered = payload.filter(item => !purgeIds.has(String(item?.newsId || "")));
          if (filtered.length !== payload.length) {
            await cache.put(
              req,
              new Response(JSON.stringify(filtered), {
                status: 200,
                headers: { "Content-Type": "application/json" }
              })
            );
            purgedCacheEntries += 1;
          }
        } else if (payload && typeof payload === "object") {
          let changed = false;
          const next = { ...payload };
          for (const field of ["recommendations", "results", "related", "items"]) {
            if (Array.isArray(next[field])) {
              const filtered = next[field].filter(item => !purgeIds.has(String(item?.newsId || "")));
              if (filtered.length !== next[field].length) {
                next[field] = filtered;
                changed = true;
              }
            }
          }
          if (changed) {
            await cache.put(
              req,
              new Response(JSON.stringify(next), {
                status: 200,
                headers: { "Content-Type": "application/json" }
              })
            );
            purgedCacheEntries += 1;
          }
        }
      } catch {
        // Skip non-JSON cached entries
      }
    }
  }

  return {
    purgedCacheEntries,
    tombstones,
    serverTime: data?.serverTime || new Date().toISOString()
  };
}
