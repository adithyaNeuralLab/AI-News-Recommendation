import { announceToScreenReader } from "./keyboard.js";

/**
 * Render accessible skeleton placeholder cards while feeds are loading or paginating.
 */
export function renderSkeletonCards(container, count = 4) {
  if (!container) return;
  container.setAttribute("aria-busy", "true");
  const cards = [];
  for (let i = 0; i < count; i++) {
    cards.push(`
      <article class="news-card skeleton-card" aria-hidden="true">
        <div class="skeleton-line skeleton-badge"></div>
        <div class="skeleton-line skeleton-title"></div>
        <div class="skeleton-line skeleton-text"></div>
        <div class="skeleton-line skeleton-text skeleton-short"></div>
      </article>
    `);
  }
  container.innerHTML = cards.join("");
}

/**
 * Touch swipe gestures on article cards:
 *   Swipe Right (>= 75px) => Bookmark / Save
 *   Swipe Left  (<= -75px) => Not Interested
 */
export function initCardSwipeGestures({ onBookmark, onNotInterested } = {}) {
  let startX = 0;
  let startY = 0;
  let activeCard = null;
  const THRESHOLD = 75;

  document.addEventListener(
    "touchstart",
    e => {
      const card = e.target?.closest?.(".news-card[data-news-id]");
      if (!card || e.touches.length !== 1) return;
      activeCard = card;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    },
    { passive: true }
  );

  document.addEventListener(
    "touchmove",
    e => {
      if (!activeCard || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (Math.abs(dy) > Math.abs(dx) * 1.1) {
        activeCard.classList.remove("is-swiping-right", "is-swiping-left");
        return;
      }
      activeCard.classList.toggle("is-swiping-right", dx >= 35);
      activeCard.classList.toggle("is-swiping-left", dx <= -35);
    },
    { passive: true }
  );

  document.addEventListener(
    "touchend",
    e => {
      if (!activeCard) return;
      const card = activeCard;
      activeCard = null;
      card.classList.remove("is-swiping-right", "is-swiping-left");

      const touch = e.changedTouches?.[0];
      if (!touch) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (Math.abs(dy) > Math.abs(dx)) return;

      const newsId = card.dataset.newsId;
      if (!newsId) return;

      if (dx >= THRESHOLD) {
        announceToScreenReader("Bookmarked article via right swipe");
        onBookmark?.(newsId);
      } else if (dx <= -THRESHOLD) {
        announceToScreenReader("Marked article as not interested via left swipe");
        onNotInterested?.(newsId);
      }
    },
    { passive: true }
  );
}

/**
 * Pull-to-refresh gesture at the top of the viewport.
 */
export function initPullToRefresh({ onRefresh } = {}) {
  const indicator = document.getElementById("pullRefreshIndicator");
  let startY = 0;
  let pulling = false;
  const TRIGGER_PX = 80;

  window.addEventListener(
    "touchstart",
    e => {
      if (window.scrollY === 0 && e.touches.length === 1 && !document.querySelector("dialog[open]")) {
        startY = e.touches[0].clientY;
        pulling = true;
      }
    },
    { passive: true }
  );

  window.addEventListener(
    "touchmove",
    e => {
      if (!pulling || e.touches.length !== 1) return;
      const dy = e.touches[0].clientY - startY;
      if (dy > 20 && window.scrollY === 0) {
        if (indicator) {
          indicator.hidden = false;
          indicator.textContent = dy >= TRIGGER_PX ? "Release to refresh feed..." : "Pull down to refresh...";
        }
      } else if (indicator && dy <= 0) {
        indicator.hidden = true;
      }
    },
    { passive: true }
  );

  window.addEventListener(
    "touchend",
    async e => {
      if (!pulling) return;
      pulling = false;
      const dy = (e.changedTouches?.[0]?.clientY || 0) - startY;
      if (dy >= TRIGGER_PX && window.scrollY === 0) {
        if (indicator) {
          indicator.hidden = false;
          indicator.textContent = "Refreshing feed...";
        }
        try {
          await onRefresh?.();
        } finally {
          if (indicator) indicator.hidden = true;
        }
      } else if (indicator) {
        indicator.hidden = true;
      }
    },
    { passive: true }
  );
}

/**
 * IntersectionObserver infinite scroll helper for progressive card pagination.
 */
export function initInfiniteScroll({ sentinelId = "exploreScrollSentinel", onLoadMore } = {}) {
  const sentinel = document.getElementById(sentinelId);
  if (!sentinel || typeof IntersectionObserver === "undefined") return null;

  const observer = new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          onLoadMore?.();
        }
      }
    },
    { rootMargin: "220px" }
  );
  observer.observe(sentinel);
  return observer;
}
