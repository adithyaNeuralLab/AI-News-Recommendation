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

  if (!actions.length && !categories.length) {
    container.innerHTML = `<p class="muted">No activity for this reader yet. Read, like, or save an article to build their profile.</p>`;
    return;
  }

  container.innerHTML = `
    <table class="data-table">
      <caption>Interaction breakdown for the active reader</caption>
      <thead>
        <tr>
          <th scope="col">Signal</th>
          <th scope="col">Count</th>
        </tr>
      </thead>
      <tbody>
        ${actions
          .map(
            a => `
            <tr>
              <td>${escapeHtml(a._id)}</td>
              <td><strong>${escapeHtml(a.count)}</strong></td>
            </tr>
          `
          )
          .join("")}
        ${categories
          .map(
            c => `
            <tr>
              <td>Topic: ${escapeHtml(c._id)}</td>
              <td><strong>${escapeHtml(c.count)}</strong></td>
            </tr>
          `
          )
          .join("")}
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
