import { showToast } from "./toast.js";
import { SYNC_TAG } from "./swStrategies.js";

const IDB_NAME = "ai-newshub-offline-sync-db";
const IDB_STORE = "actionQueue";

let deferredInstallPrompt = null;

function openSyncDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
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

/**
 * Queue an offline write action (bookmark, reaction, comment, feedback) in IndexedDB
 * and register a Background Sync event with the Service Worker.
 */
export async function queueOfflineAction({ type, url, method = "POST", body }) {
  const item = {
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: String(type || "action"),
    url,
    method,
    body,
    queuedAt: new Date().toISOString()
  };

  try {
    const db = await openSyncDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Fallback to localStorage if IndexedDB is blocked
    try {
      const prev = JSON.parse(localStorage.getItem(IDB_STORE) || "[]");
      prev.push(item);
      localStorage.setItem(IDB_STORE, JSON.stringify(prev.slice(-50)));
    } catch {
      // Ignore storage error
    }
  }

  if ("serviceWorker" in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      if ("sync" in reg) {
        await reg.sync.register(SYNC_TAG);
      }
    } catch {
      // Online event listener will flush fallback queue
    }
  }

  showToast(`Queued ${item.type} offline — will auto-sync when online`, "info");
  return item;
}

/**
 * Flush queued offline actions directly when connectivity returns (fallback for browsers without Background Sync).
 */
export async function flushOfflineActionQueue() {
  if (!navigator.onLine) return 0;
  let flushed = 0;

  try {
    const db = await openSyncDb();
    const items = await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    for (const item of items) {
      try {
        const res = await fetch(item.url, {
          method: item.method || "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: item.body !== undefined ? JSON.stringify(item.body) : undefined
        });
        if (res.ok || (res.status >= 400 && res.status < 500)) {
          await new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, "readwrite");
            tx.objectStore(IDB_STORE).delete(item.id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
          flushed += 1;
        }
      } catch {
        // Keep in queue for next retry
      }
    }
  } catch {
    // Ignore IDB failure
  }

  if (flushed > 0) {
    showToast(`Synced ${flushed} queued offline action(s)`, "success");
  }
  return flushed;
}

/**
 * Initialize PWA Install Prompt component and Service Worker sync message listener.
 */
export function initPwaInstallPrompt({ onSynced } = {}) {
  const banner = document.getElementById("pwaInstallBanner");
  const installBtn = document.getElementById("pwaInstallBtn");
  const dismissBtn = document.getElementById("pwaInstallDismissBtn");

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (banner) banner.hidden = false;
  });

  installBtn?.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice.catch(() => ({ outcome: "dismissed" }));
    deferredInstallPrompt = null;
    if (banner) banner.hidden = true;
    if (choice.outcome === "accepted") {
      showToast("AI NewsHub installed to your device!", "success");
    }
  });

  dismissBtn?.addEventListener("click", () => {
    if (banner) banner.hidden = true;
  });

  window.addEventListener("appinstalled", () => {
    if (banner) banner.hidden = true;
    deferredInstallPrompt = null;
  });

  window.addEventListener("online", async () => {
    const count = await flushOfflineActionQueue();
    if (count > 0) onSynced?.();
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", event => {
      if (event.data?.type === "BG_SYNC_COMPLETE" && event.data.count > 0) {
        showToast(`Background sync completed (${event.data.count} action(s))`, "success");
        onSynced?.();
      }
    });
  }
}
