import { escapeHtml, formatDate, sanitizeHttpUrl } from "../sanitize.js";

export function renderCategoryBars(container, categories = []) {
  if (!container) return;
  if (!categories.length) {
    container.innerHTML = `<p class="muted">No category data available.</p>`;
    return;
  }

  const maxCount = Math.max(...categories.map(c => c.totalNews || 0), 1);

  container.innerHTML = categories
    .map(item => {
      const pct = Math.round(((item.totalNews || 0) / maxCount) * 100);
      return `
        <div class="bar-row">
          <span>${escapeHtml(item._id)}</span>
          <progress class="category-progress" value="${pct}" max="100" aria-label="${escapeHtml(item._id)}: ${escapeHtml(item.totalNews)} articles"></progress>
          <strong>${escapeHtml(item.totalNews)}</strong>
        </div>
      `;
    })
    .join("");
}

export function renderPopularTable(container, popular = []) {
  if (!container) return;
  if (!popular.length) {
    container.innerHTML = `<p class="muted">No engagement data recorded yet.</p>`;
    return;
  }

  container.innerHTML = `
    <table class="data-table">
      <caption>Most engaged articles across all readers</caption>
      <thead>
        <tr>
          <th scope="col">Article</th>
          <th scope="col">Category</th>
          <th scope="col">Hits</th>
        </tr>
      </thead>
      <tbody>
        ${popular
          .map(
            item => `
            <tr>
              <td>${escapeHtml(item.title || item._id)}</td>
              <td>${escapeHtml(item.category || "General")}</td>
              <td><strong>${escapeHtml(item.interactions)}</strong></td>
            </tr>
          `
          )
          .join("")}
      </tbody>
    </table>
  `;
}

export function renderPublisherStatsTable(container, publisherStats = []) {
  if (!container) return;
  if (!publisherStats.length) {
    container.innerHTML = `<p class="muted">No publisher metrics available.</p>`;
    return;
  }

  container.innerHTML = `
    <table class="data-table">
      <caption>Publisher volume and average credibility</caption>
      <thead>
        <tr>
          <th scope="col">Publisher</th>
          <th scope="col">Articles</th>
          <th scope="col">Avg Credibility</th>
        </tr>
      </thead>
      <tbody>
        ${publisherStats
          .map(
            p => `
            <tr>
              <td>${escapeHtml(p._id)}</td>
              <td>${escapeHtml(p.articles)}</td>
              <td><strong>${escapeHtml(p.avgCredibility)}/100</strong></td>
            </tr>
          `
          )
          .join("")}
      </tbody>
    </table>
  `;
}

export function renderKeywordsCloud(container, keywords = []) {
  if (!container) return;
  if (!keywords.length) {
    container.innerHTML = `<p class="muted">No extracted keywords yet.</p>`;
    return;
  }

  container.innerHTML = keywords
    .map(
      item =>
        `<span class="chip">${escapeHtml(item._id)} <strong>(${escapeHtml(item.count)})</strong></span>`
    )
    .join("");
}

export function renderUserActivity(container, analytics = { byAction: [], byCategory: [] }) {
  if (!container) return;
  const actions = analytics.byAction || [];
  const categories = analytics.byCategory || [];
  const ab = analytics.abTesting || {};
  const minutes = Math.round((analytics.totalDurationSeconds || 0) / 60);

  container.innerHTML = `
    <p class="muted">Tracked Reading Time: <strong>${escapeHtml(minutes)} min</strong></p>
    <table class="data-table">
      <caption>Reader engagement &amp; A/B experiment CTR</caption>
      <thead>
        <tr>
          <th scope="col">Metric</th>
          <th scope="col">Value</th>
        </tr>
      </thead>
      <tbody>
        ${actions.map(a => `<tr><td>Action: ${escapeHtml(a._id)}</td><td><strong>${escapeHtml(a.count)}</strong></td></tr>`).join("")}
        ${categories.map(c => `<tr><td>Topic: ${escapeHtml(c._id)}</td><td><strong>${escapeHtml(c.count)}</strong></td></tr>`).join("")}
        ${ab.A_contentBased
          ? `<tr><td>Model A (Content-Based)</td><td><strong>${escapeHtml(ab.A_contentBased.ctrPercent)}% CTR</strong> (${escapeHtml(ab.A_contentBased.engagements)}/${escapeHtml(ab.A_contentBased.impressions)}) &bull; Avg dwell ${escapeHtml(ab.A_contentBased.avgDwellSeconds ?? 0)}s</td></tr>`
          : ""}
        ${ab.B_hybrid
          ? `<tr><td>Model B (Hybrid)</td><td><strong>${escapeHtml(ab.B_hybrid.ctrPercent)}% CTR</strong> (${escapeHtml(ab.B_hybrid.engagements)}/${escapeHtml(ab.B_hybrid.impressions)}) &bull; Avg dwell ${escapeHtml(ab.B_hybrid.avgDwellSeconds ?? 0)}s</td></tr>`
          : ""}
        ${ab.C_embeddingMmr
          ? `<tr><td>Model C (Embedding + MMR)</td><td><strong>${escapeHtml(ab.C_embeddingMmr.ctrPercent)}% CTR</strong> (${escapeHtml(ab.C_embeddingMmr.engagements)}/${escapeHtml(ab.C_embeddingMmr.impressions)}) &bull; Avg dwell ${escapeHtml(ab.C_embeddingMmr.avgDwellSeconds ?? 0)}s</td></tr>`
          : ""}
        ${ab.lift
          ? `<tr><td>Model C Lift vs Model A</td><td>CTR: <strong>${escapeHtml(ab.lift.C_vs_A_ctrLiftPct)}%</strong> &bull; Dwell: <strong>${escapeHtml(ab.lift.C_vs_A_dwellLiftPct)}%</strong></td></tr>`
          : ""}
      </tbody>
    </table>
  `;
}

export function renderHistoryTimeline(container, interactions = []) {
  if (!container) return;
  if (!interactions.length) {
    container.innerHTML = `<p class="muted">No reading history yet for this profile.</p>`;
    return;
  }

  container.innerHTML = `
    <ul class="history-list">
      ${interactions
        .map(item => {
          const safeUrl = sanitizeHttpUrl(item.articleUrl);
          const title = item.articleTitle || item.newsId;
          return `
            <li class="history-item">
              <div>
                <strong>${escapeHtml(title)}</strong>
                <div class="news-meta">
                  ${escapeHtml(item.articleCategory || "General")} &bull;
                  Action: <strong>${escapeHtml(item.action)}</strong> &bull;
                  ${escapeHtml(formatDate(item.timestamp))}
                </div>
              </div>
              <div class="card-actions">
                <button type="button" class="btn btn-sm btn-secondary" data-action="preview" data-news-id="${escapeHtml(item.newsId)}">
                  Inspect
                </button>
                ${safeUrl !== "#"
                  ? `<a class="btn btn-sm btn-ghost" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Source</a>`
                  : ""}
              </div>
            </li>
          `;
        })
        .join("")}
    </ul>
  `;
}
