const CACHE_NAME = "ai-newshub-v3-reading-shell";
const SHELL_ASSETS = [
  "/",
  "/index.html",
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
  "/js/renderers/newsRenderer.js",
  "/js/renderers/analyticsRenderer.js",
  "/js/renderers/ecosystemRenderer.js"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(event.request)
      .then(res => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});

// Web Push event handler (VAPID)
self.addEventListener("push", event => {
  let payload = {
    title: "AI NewsHub Alert",
    body: "New breaking story available.",
    icon: "/favicon.ico",
    badge: "/favicon.ico",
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
