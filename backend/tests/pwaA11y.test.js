import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ACTIVE_CACHES,
  FEED_CACHE,
  STATIC_CACHE,
  cacheFirst,
  classifyRequest,
  cleanupOldCaches,
  networkFirstNavigate,
  replayQueuedActions,
  staleWhileRevalidate
} from "../../frontend/js/swStrategies.js";
import {
  KEY_SHORTCUTS,
  handleKeyboardShortcut,
  isEditableTarget
} from "../../frontend/js/keyboard.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");

/**
 * In-memory mock of the Browser CacheStorage API for Service Worker unit tests.
 */
function createMockCaches(initial = {}) {
  const stores = new Map();
  for (const [name, entries] of Object.entries(initial)) {
    stores.set(name, new Map(Object.entries(entries)));
  }

  return {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const bucket = stores.get(name);
      return {
        async match(req) {
          const key = typeof req === "string" ? req : req.url;
          return bucket.get(key) || undefined;
        },
        async put(req, res) {
          const key = typeof req === "string" ? req : req.url;
          bucket.set(key, res);
        }
      };
    },
    async keys() {
      return Array.from(stores.keys());
    },
    async delete(name) {
      return stores.delete(name);
    },
    _dump(name) {
      return stores.get(name);
    }
  };
}

// ---------------------------------------------------------------------------
// Service Worker Cache Strategy & Background Sync Unit Tests
// ---------------------------------------------------------------------------

test("classifyRequest routes static assets, feed APIs, document navigations, and bypasses accurately", () => {
  assert.equal(classifyRequest("http://localhost:5000/css/tokens.css", "GET"), "static");
  assert.equal(classifyRequest("http://localhost:5000/js/main.js", "GET"), "static");
  assert.equal(classifyRequest("http://localhost:5000/manifest.webmanifest", "GET"), "static");
  assert.equal(classifyRequest("http://localhost:5000/icons/icon-192.png", "GET"), "static");

  assert.equal(classifyRequest("http://localhost:5000/api/v1/news?limit=20", "GET"), "feed");
  assert.equal(classifyRequest("http://localhost:5000/api/v1/recommendations/U101", "GET"), "feed");
  assert.equal(classifyRequest("http://localhost:5000/api/v1/trending?window=24h", "GET"), "feed");

  assert.equal(classifyRequest("http://localhost:5000/", "GET", "text/html"), "navigate");
  assert.equal(classifyRequest("http://localhost:5000/api/v1/events/stream", "GET"), "bypass");
  assert.equal(classifyRequest("http://localhost:5000/api/v1/interactions", "POST"), "bypass");
});

test("cacheFirst returns cached static asset immediately and caches network response on miss", async () => {
  const cachedResp = new Response("body{color:black}", { status: 200 });
  const caches = createMockCaches({
    [STATIC_CACHE]: { "http://localhost:5000/css/base.css": cachedResp }
  });

  let fetchCalls = 0;
  const mockFetch = async () => {
    fetchCalls += 1;
    return new Response("console.log('fresh')", { status: 200 });
  };

  // Hit: no network request made
  const hit = await cacheFirst({ url: "http://localhost:5000/css/base.css" }, { caches, fetch: mockFetch });
  assert.equal(await hit.text(), "body{color:black}");
  assert.equal(fetchCalls, 0);

  // Miss: fetches and stores in static cache
  const miss = await cacheFirst({ url: "http://localhost:5000/js/theme.js" }, { caches, fetch: mockFetch });
  assert.equal(await miss.text(), "console.log('fresh')");
  assert.equal(fetchCalls, 1);
  assert.ok(caches._dump(STATIC_CACHE).has("http://localhost:5000/js/theme.js"));
});

test("staleWhileRevalidate serves stale feed immediately while refreshing cache in background", async () => {
  const url = "http://localhost:5000/api/v1/news?limit=10";
  const caches = createMockCaches({
    [FEED_CACHE]: { [url]: new Response(JSON.stringify({ version: "stale" }), { status: 200 }) }
  });

  const mockFetch = async () =>
    new Response(JSON.stringify({ version: "fresh" }), { status: 200 });

  const { response, revalidationPromise } = await staleWhileRevalidate({ url }, { caches, fetch: mockFetch });
  assert.deepEqual(await response.json(), { version: "stale" }, "Should return stale cached response immediately");

  await revalidationPromise;
  const updatedCached = await (await caches.open(FEED_CACHE)).match({ url });
  assert.deepEqual(await updatedCached.json(), { version: "fresh" }, "Background revalidation must update feed cache");

  // Offline uncached request returns graceful 503 JSON
  const offlineRes = await staleWhileRevalidate(
    { url: "http://localhost:5000/api/v1/news?limit=99" },
    {
      caches,
      fetch: async () => {
        throw new Error("Network offline");
      }
    }
  );
  assert.equal(offlineRes.response.status, 503);
});

test("networkFirstNavigate serves offline.html fallback when network and page cache miss", async () => {
  const caches = createMockCaches({
    [STATIC_CACHE]: {
      "/offline.html": new Response("<h1>You are currently offline</h1>", { status: 200 })
    }
  });

  const res = await networkFirstNavigate(
    { url: "http://localhost:5000/uncached-route" },
    {
      caches,
      fetch: async () => {
        throw new Error("Offline");
      }
    }
  );

  assert.equal(res.status, 200);
  assert.ok((await res.text()).includes("currently offline"));
});

test("cleanupOldCaches removes stale cache versions and keeps ACTIVE_CACHES", async () => {
  const caches = createMockCaches({
    "ai-newshub-v3-reading-shell": {},
    "ai-newshub-static-v3.8": {},
    [STATIC_CACHE]: {},
    [FEED_CACHE]: {}
  });

  const deleted = await cleanupOldCaches(caches, ACTIVE_CACHES);
  assert.deepEqual(deleted.sort(), ["ai-newshub-static-v3.8", "ai-newshub-v3-reading-shell"]);
  assert.deepEqual((await caches.keys()).sort(), [...ACTIVE_CACHES].sort());
});

test("replayQueuedActions replays offline bookmarks/comments/reactions and retains failed items", async () => {
  const queue = [
    { id: "q1", type: "bookmark", url: "/api/v1/interactions", method: "POST", body: { userId: "U101", newsId: "N101", action: "bookmark" } },
    { id: "q2", type: "comment", url: "/api/v1/social/comments/N101", method: "POST", body: { userId: "U101", body: "Offline comment" } },
    { id: "q3", type: "reaction", url: "/api/v1/social/comments/CMT1/react", method: "POST", body: { reaction: "insightful" } }
  ];

  const mockFetch = async url => {
    if (url.includes("CMT1")) {
      return { ok: false, status: 503 };
    }
    return { ok: true, status: 201 };
  };

  const result = await replayQueuedActions(queue, mockFetch);
  assert.deepEqual(result.succeededIds, ["q1", "q2"]);
  assert.equal(result.failedItems.length, 1);
  assert.equal(result.failedItems[0].id, "q3");
});

// ---------------------------------------------------------------------------
// Keyboard Shortcut Handler & WCAG 2.2 AA / PWA Manifest Tests
// ---------------------------------------------------------------------------

test("Keyboard shortcut handler dispatches j, k, s, o, /, and ? and ignores editable inputs or open modals", () => {
  assert.ok(KEY_SHORTCUTS.length >= 6);

  const calls = [];
  const handlers = {
    isModalOpen: () => false,
    onNextCard: () => calls.push("next"),
    onPrevCard: () => calls.push("prev"),
    onSaveActive: () => calls.push("save"),
    onOpenActive: () => calls.push("open"),
    onSearch: () => calls.push("search"),
    onHelp: () => calls.push("help")
  };

  const bodyTarget = { tagName: "BODY", isContentEditable: false };
  const makeEvt = (key, extra = {}) => ({
    key,
    target: bodyTarget,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
    ...extra
  });

  for (const key of ["j", "k", "s", "o", "/", "?"]) {
    const evt = makeEvt(key);
    const res = handleKeyboardShortcut(evt, handlers);
    assert.ok(res, `Expected key '${key}' to be handled`);
    assert.equal(evt.prevented, true, `Key '${key}' must call preventDefault`);
  }
  assert.deepEqual(calls, ["next", "prev", "save", "open", "search", "help"]);

  // Ignored inside editable controls
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
    assert.equal(isEditableTarget({ tagName }), true);
    const res = handleKeyboardShortcut(makeEvt("j", { target: { tagName } }), handlers);
    assert.equal(res, null);
  }

  // Ignored with modifier keys
  assert.equal(handleKeyboardShortcut(makeEvt("s", { ctrlKey: true }), handlers), null);
  assert.equal(handleKeyboardShortcut(makeEvt("k", { metaKey: true }), handlers), null);

  // Ignored while a modal dialog is open
  assert.equal(
    handleKeyboardShortcut(makeEvt("j"), { ...handlers, isModalOpen: () => true }),
    null
  );
});

test("PWA manifest, icons, offline.html, and index.html satisfy PWA & WCAG 2.2 AA structural requirements", () => {
  const manifestPath = path.join(frontendDir, "manifest.webmanifest");
  assert.ok(fs.existsSync(manifestPath));
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  assert.ok(manifest.name && manifest.short_name);
  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.theme_color && manifest.background_color);
  assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 4);
  assert.ok(manifest.icons.some(i => i.sizes === "192x192"));
  assert.ok(manifest.icons.some(i => i.sizes === "512x512"));
  assert.ok(manifest.icons.some(i => i.purpose === "maskable"));

  for (const icon of manifest.icons) {
    const iconFile = path.join(frontendDir, icon.src.replace(/^\//, ""));
    assert.ok(fs.existsSync(iconFile), `Missing manifest icon file: ${icon.src}`);
  }

  const offlineHtml = fs.readFileSync(path.join(frontendDir, "offline.html"), "utf8");
  assert.equal(/\son(click|load|error)=/i.test(offlineHtml), false);
  assert.equal(/\sstyle="/i.test(offlineHtml), false);

  const indexHtml = fs.readFileSync(path.join(frontendDir, "index.html"), "utf8");
  assert.ok(indexHtml.includes('rel="manifest" href="/manifest.webmanifest"'));
  assert.ok(indexHtml.includes('id="mobileBottomNav"'));
  assert.ok(indexHtml.includes('id="shortcutsHelpModal"'));
  assert.ok(indexHtml.includes('id="pwaInstallBanner"'));
  assert.ok(indexHtml.includes('aria-live="assertive"'));
  assert.ok(indexHtml.includes('id="highContrastToggleBtn"'));
  assert.ok(indexHtml.includes('id="dyslexiaFontToggleBtn"'));
});
