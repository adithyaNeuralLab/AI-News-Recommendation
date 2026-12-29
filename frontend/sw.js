import {
  ACTIVE_CACHES,
  FEED_CACHE,
  STATIC_CACHE,
  SYNC_TAG,
  TOMBSTONE_SYNC_TAG,
  cacheFirst,
  classifyRequest,
  cleanupOldCaches,
  networkFirstNavigate,
  replayQueuedActions,
  staleWhileRevalidate,
  syncTombstonesFromServer
} from "/js/swStrategies.js";

const IDB_NAME = "ai-newshub-offline-sync-db";
const IDB_STORE = "actionQueue";

const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/offline.html",
  "/manifest.webmanifest",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/css/tokens.css",
  "/css/base.css",
  "/css/layout.css",
  "/css/components.css",
  "/js/theme-init.js",
  "/js/main.js",
  "/js/api.js",
  "/js/state.js",
  "/js/sanitize.js",
  "/js/theme.js",
  "/js/toast.js",
  "/js/tts.js",
  "/js/i18n.js",
  "/js/voice.js",
  "/js/pwa.js",
  "/js/swStrategies.js",
  "/js/keyboard.js",
  "/js/mobileUx.js",
  "/js/notifications.js",
  "/js/onboarding.js",
  "/js/implicitTracker.js",
  "/js/readerMode.js",
  "/js/collections.js",
  "/js/shareCard.js",
  "/js/i18n/en.json",
  "/js/i18n/kn.json",
  "/js/i18n/hi.json",
  "/js/i18n/ta.json",
  "/js/i18n/te.json",
  "/js/i18n/mr.json",
  "/js/i18n/bn.json",
  "/js/offline.js",
  "/js/realtime.js",
  "/js/modals.js",
  "/js/assistant.js",
  "/js/authModal.js",
  "/js/devPortal.js",
  "/js/featureFlags.js",
  "/js/audioPlayer.js",
  "/js/wrapped.js",
  "/js/renderers/newsRenderer.js",
  "/js/renderers/analyticsRenderer.js",
  "/js/renderers/ecosystemRenderer.js",
  "/js/renderers/adminSuiteRenderer.js"
];

function openSyncDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function processBackgroundSync() {
  const db = await openSyncDb();
  const queued = await new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readonly");
    const req = tx.objectStore(IDB_STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });

  if (!queued.length) return 0;

  const { succeededIds } = await replayQueuedActions(queued, fetch);
  if (succeededIds.length > 0) {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      for (const id of succeededIds) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of clients) {
      client.postMessage({ type: "BG_SYNC_COMPLETE", count: succeededIds.length });
    }
  }
  return succeededIds.length;
}

self.addEventListener("install", event => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then(cache => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    cleanupOldCaches(caches, ACTIVE_CACHES).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const { request } = event;
  const strategy = classifyRequest(
    request.url,
    request.method,
    request.headers.get("accept") || ""
  );

  if (strategy === "bypass") return;

  if (strategy === "feed") {
    event.respondWith(
      staleWhileRevalidate(request, { caches, fetch, cacheName: FEED_CACHE }).then(
        ({ response, revalidationPromise }) => {
          event.waitUntil(revalidationPromise);
          return response;
        }
      )
    );
    return;
  }

  if (strategy === "navigate") {
    event.respondWith(
      networkFirstNavigate(request, {
        caches,
        fetch,
        cacheName: STATIC_CACHE,
        offlineFallbackUrl: "/offline.html"
      })
    );
    return;
  }

  event.respondWith(cacheFirst(request, { caches, fetch, cacheName: STATIC_CACHE }));
});

async function processTombstoneSync(since = "") {
  const result = await syncTombstonesFromServer({
    caches,
    fetch,
    feedCacheName: FEED_CACHE,
    since
  });
  if (result.tombstones.length > 0) {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of clients) {
      client.postMessage({
        type: "TOMBSTONES_SYNCED",
        tombstones: result.tombstones,
        purgedCacheEntries: result.purgedCacheEntries
      });
    }
  }
  return result;
}

// Background Sync for queued offline actions & content takedown tombstones
self.addEventListener("sync", event => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(
      Promise.all([
        processBackgroundSync().catch(() => 0),
        processTombstoneSync().catch(() => null)
      ])
    );
  } else if (event.tag === TOMBSTONE_SYNC_TAG) {
    event.waitUntil(processTombstoneSync().catch(() => null));
  }
});

self.addEventListener("message", event => {
  if (event.data?.type === "SYNC_TOMBSTONES") {
    event.waitUntil(processTombstoneSync(event.data?.since || "").catch(() => null));
  }
});

// Web Push event handler (VAPID)
self.addEventListener("push", event => {
  let payload = {
    title: "AI NewsHub Alert",
    body: "New breaking story available.",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: "ai-newshub-alert",
    data: { url: "/" }
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        ...payload,
        ...parsed,
        data: { ...(payload.data || {}), ...(parsed.data || {}) }
      };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      badge: payload.badge,
      tag: payload.tag,
      renotify: Boolean(payload.renotify),
      data: payload.data
    })
  );
});

// Handle notification click: focus an open AI NewsHub tab or open the target story URL
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || "/";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if ("focus" in client) {
          client.focus();
          if (targetUrl && "navigate" in client) {
            client.navigate(targetUrl).catch(() => {});
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return null;
    })
  );
});
