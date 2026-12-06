const VAULT_KEY = "ai_newshub_offline_vault";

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
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // SW optional in restricted contexts
    });
  }
}
