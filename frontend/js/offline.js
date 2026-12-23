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

  window.addEventListener("online", updateOnlineStatus);
  window.addEventListener("offline", updateOnlineStatus);
  updateOnlineStatus();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", { type: "module" }).catch(() => {
      // SW optional in restricted contexts
    });
  }
}
