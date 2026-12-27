function esc(val) {
  return String(val ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function safeHref(url) {
  try {
    const parsed = new URL(String(url || ""), window.location.origin);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.toString();
  } catch {
    // ignore
  }
  return window.location.origin;
}

async function initEmbed() {
  const params = new URLSearchParams(window.location.search);
  const mode = (params.get("mode") || "latest").toLowerCase();
  const theme = (params.get("theme") || "light").toLowerCase();
  const topic = (params.get("topic") || "").trim();
  const limit = Math.max(1, Math.min(15, Number.parseInt(params.get("limit") || "5", 10) || 5));

  if (theme === "dark") document.body.classList.add("theme-dark");

  const root = document.getElementById("embedRoot");
  if (!root) return;

  try {
    let rowsHtml = "";
    const heading = mode === "trending" ? "Trending Now" : topic ? `Latest: ${topic}` : "Latest News";

    if (mode === "trending") {
      const res = await fetch(`/api/v1/trending?window=24h&limit=${limit}`);
      const data = await res.json();
      rowsHtml = (data.trendingTopics || [])
        .slice(0, limit)
        .map(
          t => `<li><a href="/?tab=explore" target="_blank" rel="noopener noreferrer">${esc(t.topic)}</a><div class="embed-meta">${esc(t.mentions)} mentions &bull; ${esc(t.trend)}</div></li>`
        )
        .join("");
    } else {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (topic) qs.set("topic", topic);
      const res = await fetch(`/api/v1/news?${qs.toString()}`);
      const list = await res.json();
      rowsHtml = (Array.isArray(list) ? list : [])
        .slice(0, limit)
        .map(
          a => `<li><a href="${esc(safeHref(a.url))}" target="_blank" rel="noopener noreferrer">${esc(a.title)}</a><div class="embed-meta">${esc(a.source || "AI NewsHub")} &bull; ${esc(a.credibility?.label || "Verified")}</div></li>`
        )
        .join("");
    }

    root.innerHTML = `
      <div class="embed-head">
        <span class="embed-title">${esc(heading)}</span>
        <span class="embed-badge">AI NewsHub</span>
      </div>
      <ul class="embed-list">${rowsHtml || `<li class="embed-meta">No stories found.</li>`}</ul>
    `;
  } catch {
    root.innerHTML = `<div class="embed-head"><span class="embed-title">AI NewsHub</span></div><div class="embed-meta">Feed temporarily unavailable.</div>`;
  }
}

initEmbed();
