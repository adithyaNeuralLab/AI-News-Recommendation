const VAULT_KEY = "ai_newshub_offline_vault";
const ANNOTATIONS_KEY = "ai_newshub_offline_annotations";

export function getOfflineVault() {
  try {
    const raw = localStorage.getItem(VAULT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveArticleOffline(article) {
  if (!article?.newsId) return false;
  const vault = getOfflineVault();
  if (!vault.some(item => item.newsId === article.newsId)) {
    vault.unshift({
      ...article,
      savedOfflineAt: new Date().toISOString()
    });
    try {
      localStorage.setItem(VAULT_KEY, JSON.stringify(vault.slice(0, 50)));
    } catch {
      return false;
    }
  }
  return true;
}

export function removeArticleOffline(newsId) {
  const vault = getOfflineVault().filter(item => item.newsId !== newsId);
  try {
    localStorage.setItem(VAULT_KEY, JSON.stringify(vault));
  } catch {
    // Ignore storage restriction
  }
}

export function isSavedOffline(newsId) {
  return getOfflineVault().some(item => item.newsId === newsId);
}

/**
 * Apply content takedown tombstones to the local offline vault & annotations cache.
 * Removes unpublished/deleted articles immediately and marks flagged ones.
 */
export function applyTombstonesToOfflineVault(tombstones = []) {
  if (!Array.isArray(tombstones) || !tombstones.length) return { removed: 0, flagged: 0 };
  const byId = new Map(tombstones.filter(t => t?.newsId).map(t => [String(t.newsId), t]));
  const vault = getOfflineVault();
  const nextVault = [];
  let removed = 0;
  let flagged = 0;

  for (const item of vault) {
    const tomb = byId.get(String(item.newsId));
    if (!tomb) {
      nextVault.push(item);
      continue;
    }
    if (tomb.action === "unpublished" || tomb.action === "deleted") {
      removed += 1;
      continue;
    }
    if (tomb.action === "flagged") {
      flagged += 1;
      nextVault.push({
        ...item,
        takedown: {
          status: "flagged",
          reason: tomb.reason || "Flagged by editorial review"
        }
      });
    }
  }

  try {
    localStorage.setItem(VAULT_KEY, JSON.stringify(nextVault));
  } catch {
    // Ignore storage restriction
  }

  if (removed > 0) {
    const removedIds = new Set(
      tombstones
        .filter(t => t.action === "unpublished" || t.action === "deleted")
        .map(t => String(t.newsId))
    );
    const cleanedAnns = readAllOfflineAnnotations().filter(a => !removedIds.has(String(a.newsId)));
    writeAllOfflineAnnotations(cleanedAnns);
  }

  return { removed, flagged };
}

export async function syncTombstonesWithVault() {
  if (!navigator.onLine) return { removed: 0, flagged: 0 };
  try {
    const res = await fetch("/api/v1/sync/tombstones", { credentials: "same-origin" });
    if (!res.ok) return { removed: 0, flagged: 0 };
    const data = await res.json();
    const outcome = applyTombstonesToOfflineVault(data?.tombstones || []);
    navigator.serviceWorker?.controller?.postMessage({ type: "SYNC_TOMBSTONES" });
    return outcome;
  } catch {
    return { removed: 0, flagged: 0 };
  }
}

// Offline Highlights & Notes Cache (syncs across devices via /api/v1/sync/:userId)
function readAllOfflineAnnotations() {
  try {
    const raw = localStorage.getItem(ANNOTATIONS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAllOfflineAnnotations(list) {
  try {
    localStorage.setItem(ANNOTATIONS_KEY, JSON.stringify(list.slice(0, 200)));
  } catch {
    // Ignore storage restriction
  }
}

export function getOfflineAnnotations(userId = "", newsId = "") {
  return readAllOfflineAnnotations().filter(ann => {
    if (userId && ann.userId !== userId) return false;
    if (newsId && ann.newsId !== newsId) return false;
    return true;
  });
}

export function saveOfflineAnnotation(annotation) {
  if (!annotation?.annotationId) return;
  const list = readAllOfflineAnnotations().filter(a => a.annotationId !== annotation.annotationId);
  list.unshift(annotation);
  writeAllOfflineAnnotations(list);
}

export function removeOfflineAnnotation(annotationId) {
  const list = readAllOfflineAnnotations().filter(a => a.annotationId !== annotationId);
  writeAllOfflineAnnotations(list);
}

export function replaceOfflineAnnotations(userId, newsId, serverList = []) {
  const others = readAllOfflineAnnotations().filter(
    a => !(a.userId === userId && a.newsId === newsId)
  );
  writeAllOfflineAnnotations([...serverList, ...others]);
}

export function initOfflineSupport() {
  const statusEl = document.getElementById("offlineStatusText");

  function updateOnlineStatus() {
    if (!statusEl) return;
    statusEl.textContent = navigator.onLine
      ? `Online • ${getOfflineVault().length} cached offline`
      : `Offline Mode • Reading ${getOfflineVault().length} saved articles`;
  }

  window.addEventListener("online", () => {
    updateOnlineStatus();
    syncTombstonesWithVault().then(updateOnlineStatus).catch(() => {});
  });
  window.addEventListener("offline", updateOnlineStatus);
  updateOnlineStatus();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", { type: "module" }).catch(() => {
      // SW optional in restricted contexts
    });
    navigator.serviceWorker.addEventListener("message", event => {
      if (event.data?.type === "TOMBSTONES_SYNCED") {
        applyTombstonesToOfflineVault(event.data.tombstones || []);
        updateOnlineStatus();
      }
    });
  }
  syncTombstonesWithVault().then(updateOnlineStatus).catch(() => {});
}
