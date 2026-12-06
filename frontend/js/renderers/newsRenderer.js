import { escapeHtml, formatDate, sanitizeHttpUrl } from "../sanitize.js";
import { getUserActionSet } from "../state.js";

function renderArticleCard(article, { showScore = false, allowDelete = false } = {}) {
  const safeUrl = sanitizeHttpUrl(article.url);
  const actions = article.userState
    ? {
        read: article.userState.isRead,
        like: article.userState.isLiked,
        bookmark: article.userState.isBookmarked,
        share: article.userState.isShared
      }
    : (() => {
        const set = getUserActionSet(article.newsId);
        return {
          read: set.has("read"),
          like: set.has("like"),
          bookmark: set.has("bookmark"),
          share: set.has("share")
        };
      })();

  const keywordsHtml = (article.keywords || [])
    .map(k => `<span class="tag">${escapeHtml(k)}</span>`)
    .join("");

  const reasonsHtml = showScore && Array.isArray(article.reasons) && article.reasons.length
    ? `
      <div class="score-row">
        <span>AI Match Score</span>
        <span class="score-value">${escapeHtml(article.score)}</span>
      </div>
      <ul class="reason-list">
        ${article.reasons.slice(0, 2).map(r => `<li>${escapeHtml(r)}</li>`).join("")}
      </ul>
    `
    : "";

  const readingTime = article.readingTimeMinutes || 1;
  const sentiment = article.sentiment || "Neutral";

  return `
    <article class="news-card" data-news-id="${escapeHtml(article.newsId)}">
      <div class="news-card-header">
        <span class="category-badge">${escapeHtml(article.category || "General")}</span>
        <span class="sentiment-badge">${escapeHtml(sentiment)} &bull; ${escapeHtml(readingTime)} min read</span>
      </div>

      <h3>${escapeHtml(article.title)}</h3>
      <p class="news-description">${escapeHtml(article.description || "No summary available.")}</p>

      <div class="news-meta">
        ${escapeHtml(article.source || "Unknown")} &bull; ${escapeHtml(formatDate(article.publishedAt))}
      </div>

      <div class="chip-row">${keywordsHtml}</div>

      ${reasonsHtml}

      <div class="card-actions">
        <button type="button" class="btn btn-sm btn-secondary" data-action="preview" data-news-id="${escapeHtml(article.newsId)}">
          Quick Read
        </button>
        <button type="button" class="btn btn-sm ${actions.read ? "btn-active" : "btn-ghost"}" data-action="interact" data-interaction="read" data-news-id="${escapeHtml(article.newsId)}" aria-pressed="${actions.read}">
          ${actions.read ? "Read" : "Mark Read"}
        </button>
        <button type="button" class="btn btn-sm ${actions.like ? "btn-active" : "btn-ghost"}" data-action="interact" data-interaction="like" data-toggle="true" data-news-id="${escapeHtml(article.newsId)}" aria-pressed="${actions.like}">
          ${actions.like ? "Liked" : "Like"}
        </button>
        <button type="button" class="btn btn-sm ${actions.bookmark ? "btn-active" : "btn-ghost"}" data-action="interact" data-interaction="bookmark" data-toggle="true" data-news-id="${escapeHtml(article.newsId)}" aria-pressed="${actions.bookmark}">
          ${actions.bookmark ? "Saved" : "Save"}
        </button>
        <button type="button" class="btn btn-sm btn-ghost" data-action="share" data-news-id="${escapeHtml(article.newsId)}">
          Share
        </button>
        ${safeUrl !== "#"
          ? `<a class="btn btn-sm btn-ghost" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Source</a>`
          : ""}
        ${allowDelete
          ? `<button type="button" class="btn btn-sm btn-danger" data-action="delete" data-news-id="${escapeHtml(article.newsId)}">Delete</button>`
          : ""}
      </div>
    </article>
  `;
}

export function renderNewsGrid(container, articles, options = {}) {
  if (!container) return;
  if (!articles || articles.length === 0) {
    const emptyMsg = options.emptyMessage || "No matching articles found.";
    container.innerHTML = `<div class="empty-state"><p>${escapeHtml(emptyMsg)}</p></div>`;
    return;
  }

  container.innerHTML = articles.map(item => renderArticleCard(item, options)).join("");
}
