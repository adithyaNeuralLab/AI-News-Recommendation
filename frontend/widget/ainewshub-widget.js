/**
 * AI NewsHub Embeddable Shadow DOM Widget
 * Usage:
 *   <div class="ainewshub-widget" data-mode="latest" data-theme="light" data-limit="5"></div>
 *   <script src="https://your-host/widget/ainewshub-widget.js" defer></script>
 */
(function initAINewsHubWidgets() {
  const scriptEl = document.currentScript;
  const defaultBase = scriptEl && scriptEl.src
    ? new URL(scriptEl.src).origin
    : window.location.origin;

  function esc(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function safeUrl(u, base) {
    try {
      const parsed = new URL(String(u || ""), base);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.toString();
    } catch {
      // fallback
    }
    return base;
  }

  function buildStyles(theme) {
    const dark = theme === "dark";
    return `
      :host { display: block; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
      .card { background: ${dark ? "#0f172a" : "#ffffff"}; color: ${dark ? "#f1f5f9" : "#0f172a"}; border: 1px solid ${dark ? "#334155" : "#cbd5e1"}; border-radius: 10px; padding: 14px; }
      .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
      .title { font-weight: 700; font-size: 14px; }
      .badge { font-size: 11px; padding: 2px 7px; border-radius: 999px; background: ${dark ? "#1e3a8a" : "#dbeafe"}; color: ${dark ? "#bfdbfe" : "#1d4ed8"}; font-weight: 600; }
      ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
      li { padding-bottom: 8px; border-bottom: 1px solid ${dark ? "#1e293b" : "#e2e8f0"}; }
      li:last-child { border-bottom: none; padding-bottom: 0; }
      a { color: ${dark ? "#93c5fd" : "#1d4ed8"}; text-decoration: none; font-weight: 600; font-size: 13px; }
      a:hover { text-decoration: underline; }
      .meta { font-size: 11px; color: ${dark ? "#94a3b8" : "#475569"}; margin-top: 2px; }
    `;
  }

  async function mountWidget(host) {
    if (host.dataset.ainewshubMounted === "true") return;
    host.dataset.ainewshubMounted = "true";

    const mode = (host.dataset.mode || "latest").toLowerCase();
    const theme = (host.dataset.theme || "light").toLowerCase();
    const limit = Math.max(1, Math.min(15, Number.parseInt(host.dataset.limit || "5", 10) || 5));
    const topic = (host.dataset.topic || "").trim();
    const apiBase = (host.dataset.apiBase || defaultBase).replace(/\/$/, "");

    const shadow = host.attachShadow({ mode: "open" });
    const styleEl = document.createElement("style");
    styleEl.textContent = buildStyles(theme);
    const wrap = document.createElement("div");
    wrap.className = "card";
    wrap.textContent = "Loading AI NewsHub...";
    shadow.append(styleEl, wrap);

    try {
      let itemsHtml = "";
      let heading = mode === "trending" ? "Trending Now" : topic ? `Latest: ${topic}` : "Latest News";

      if (mode === "trending") {
        const res = await fetch(`${apiBase}/api/v1/trending?window=24h&limit=${limit}`);
        const data = await res.json();
        const topics = (data.trendingTopics || []).slice(0, limit);
        itemsHtml = topics
          .map(
            t => `<li><a href="${esc(apiBase)}/?tab=explore" target="_blank" rel="noopener noreferrer">${esc(t.topic)}</a><div class="meta">${esc(t.mentions)} mentions &bull; ${esc(t.trend)}</div></li>`
          )
          .join("");
      } else {
        const qs = new URLSearchParams({ limit: String(limit) });
        if (topic) qs.set("topic", topic);
        const res = await fetch(`${apiBase}/api/v1/news?${qs.toString()}`);
        const list = await res.json();
        itemsHtml = (Array.isArray(list) ? list : [])
          .slice(0, limit)
          .map(
            a => `<li><a href="${esc(safeUrl(a.url, apiBase))}" target="_blank" rel="noopener noreferrer">${esc(a.title)}</a><div class="meta">${esc(a.source || "AI NewsHub")} &bull; ${esc(a.credibility?.label || "Verified")}</div></li>`
          )
          .join("");
      }

      wrap.innerHTML = `
        <div class="head">
          <span class="title">${esc(heading)}</span>
          <span class="badge">AI NewsHub</span>
        </div>
        <ul>${itemsHtml || "<li><span class='meta'>No stories available.</span></li>"}</ul>
      `;
    } catch {
      wrap.innerHTML = `<div class="head"><span class="title">AI NewsHub</span></div><div class="meta">Unable to load feed.</div>`;
    }
  }

  function scanAndMount() {
    document.querySelectorAll(".ainewshub-widget, [data-ainewshub-widget]").forEach(mountWidget);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scanAndMount);
  } else {
    scanAndMount();
  }
})();
