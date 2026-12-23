import { showToast } from "./toast.js";
import { announceToScreenReader } from "./keyboard.js";

let eventSource = null;

export function initRealtimeAlerts({ onBreakingNews }) {
  if (!("EventSource" in window)) return;
  if (eventSource) eventSource.close();

  const banner = document.getElementById("breakingBanner");
  const titleEl = document.getElementById("breakingTitle");
  const msgEl = document.getElementById("breakingMessage");
  const inspectBtn = document.getElementById("breakingInspectBtn");
  const dismissBtn = document.getElementById("breakingDismissBtn");

  let activeBreakingNewsId = "";

  dismissBtn?.addEventListener("click", () => {
    if (banner) banner.hidden = true;
  });

  inspectBtn?.addEventListener("click", () => {
    if (activeBreakingNewsId && typeof onBreakingNews === "function") {
      onBreakingNews(activeBreakingNewsId, true);
    }
  });

  eventSource = new EventSource("/api/v1/events/stream");

  eventSource.addEventListener("breaking_news", event => {
    try {
      const payload = JSON.parse(event.data);
      activeBreakingNewsId = payload.newsId || "";
      if (banner && titleEl && msgEl) {
        titleEl.textContent = payload.title || "Breaking Story";
        msgEl.textContent = payload.message || "";
        banner.hidden = false;
      }
      announceToScreenReader(`Breaking news alert: ${payload.title || "Breaking Story"}. ${payload.message || ""}`);
      showToast(payload.title || "Breaking news update", "info");
      if (typeof onBreakingNews === "function") {
        onBreakingNews(activeBreakingNewsId, false);
      }
    } catch {
      // Ignore malformed SSE payload
    }
  });
}
