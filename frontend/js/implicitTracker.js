import { api } from "./api.js";
import { appState } from "./state.js";

const pendingQueue = [];
let flushTimer = null;
let activeArticleSession = null;

function enqueueEvent(evt) {
  if (!appState.currentUserId || !evt?.newsId) return;
  pendingQueue.push({
    ...evt,
    timestamp: new Date().toISOString()
  });
  if (pendingQueue.length >= 8) {
    flushImplicitEvents();
  }
}

/**
 * Flush queued implicit engagement signals (dwell, scroll, TTS listens, shares) in a single batch.
 */
export async function flushImplicitEvents() {
  if (!appState.currentUserId || pendingQueue.length === 0) return;
  const batch = pendingQueue.splice(0, 30);
  try {
    await api.recordImplicitSignals({
      userId: appState.currentUserId,
      events: batch
    });
  } catch {
    // Re-queue once if offline; cap buffer size to prevent memory growth
    if (pendingQueue.length < 40) {
      pendingQueue.unshift(...batch.slice(0, 10));
    }
  }
}

export function trackArticleOpen(newsId) {
  if (!newsId) return;
  if (activeArticleSession && activeArticleSession.newsId !== newsId) {
    trackArticleClose();
  }
  activeArticleSession = {
    newsId,
    openedAt: Date.now(),
    maxScrollDepth: 15
  };
}

export function trackArticleScroll(modalEl) {
  if (!activeArticleSession || !modalEl) return;
  const scrollable = Math.max(1, modalEl.scrollHeight - modalEl.clientHeight);
  const depth = Math.min(100, Math.max(15, Math.round((modalEl.scrollTop / scrollable) * 100)));
  if (depth > activeArticleSession.maxScrollDepth) {
    activeArticleSession.maxScrollDepth = depth;
  }
}

export function trackArticleClose() {
  if (!activeArticleSession) return;
  const { newsId, openedAt, maxScrollDepth } = activeArticleSession;
  activeArticleSession = null;
  const durationSeconds = Math.max(1, Math.round((Date.now() - openedAt) / 1000));

  enqueueEvent({
    newsId,
    type: "dwell",
    durationSeconds,
    scrollDepth: maxScrollDepth
  });
  if (maxScrollDepth >= 40) {
    enqueueEvent({
      newsId,
      type: "scroll",
      scrollDepth: maxScrollDepth
    });
  }
  flushImplicitEvents();
}

export function trackTtsListen(newsId, ttsSeconds = 30) {
  if (!newsId) return;
  enqueueEvent({
    newsId,
    type: "tts_listen",
    ttsSeconds: Math.max(5, Math.round(Number(ttsSeconds) || 30))
  });
}

export function trackShareSignal(newsId) {
  if (!newsId) return;
  enqueueEvent({
    newsId,
    type: "share",
    durationSeconds: 10
  });
  flushImplicitEvents();
}

export function initImplicitTracker() {
  const articleModal = document.getElementById("articleModal");
  if (articleModal) {
    articleModal.addEventListener("scroll", () => trackArticleScroll(articleModal), { passive: true });
    articleModal.addEventListener("close", () => trackArticleClose());
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      trackArticleClose();
      flushImplicitEvents();
    }
  });

  if (!flushTimer) {
    flushTimer = setInterval(() => {
      if (pendingQueue.length > 0) flushImplicitEvents();
    }, 15000);
  }
}
