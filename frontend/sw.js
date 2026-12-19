const CACHE_NAME = "ai-newshub-v3-multilingual-shell";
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
