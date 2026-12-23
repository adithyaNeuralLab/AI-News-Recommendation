import { escapeHtml, formatDate, sanitizeHttpUrl } from "../sanitize.js";
import { getUserActionSet } from "../state.js";
import { isSavedOffline } from "../offline.js";

function renderArticleCard(article, { showScore = false, allowDelete = false, allowFeedback = true } = {}) {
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

  const offlineSaved = isSavedOffline(article.newsId);
  const cred = article.credibility || { score: 80, label: "Corroborated" };
  const bias = article.bias || { label: "Factual / Neutral" };
  const emotion = article.emotion || "Neutral";
  const readingTime = article.readingTimeMinutes || 1;
  const sentiment = article.sentiment || "Neutral";
  const summaryText = article.summaries?.short || article.description || "No summary available.";

  const keywordsHtml = (article.topics?.length ? article.topics : (article.keywords || []))
    .slice(0, 5)
    .map(k => `<span class="tag">${escapeHtml(k)}</span>`)
    .join("");

  const entityChipsHtml = Array.isArray(article.entities) && article.entities.length
    ? `
      <div class="chip-row entity-chip-row" aria-label="Mentioned entities">
        ${article.entities
          .slice(0, 5)
          .map(ent => {
            const typeShort =
              ent.type === "PERSON" ? "PER"
                : ent.type === "LOCATION" ? "LOC"
                : ent.type === "EVENT" ? "EVT"
                : "ORG";
            return `<button type="button" class="chip entity-chip" data-entity-type="${escapeHtml(ent.type)}" data-action="open-entity" data-entity-name="${escapeHtml(ent.name)}">${escapeHtml(ent.name)} <span class="entity-type-tag">${escapeHtml(typeShort)}</span></button>`;
          })
          .join("")}
      </div>
    `
    : "";

  const geoLabel = [article.geo?.city, article.geo?.state].filter(Boolean).join(", ") || article.geo?.country || "";
  const geoBadgeHtml = geoLabel
    ? `<span class="geo-badge" title="Article location">${escapeHtml(geoLabel)}</span>`
    : "";
  const langCode = String(article.language || "en").toUpperCase();
  const langBadgeHtml = `<span class="lang-badge" title="Article language">${escapeHtml(langCode)}</span>`;
  const rawThumb = article.fullText?.leadImage || article.imageUrl || "";
  const safeThumb = sanitizeHttpUrl(rawThumb);
  const thumbHtml = safeThumb !== "#"
    ? `<img class="news-card-thumb" src="${escapeHtml(safeThumb)}" alt="${escapeHtml(article.title)}" loading="lazy" decoding="async" sizes="(max-width: 900px) 100vw, 48vw" width="640" height="360">`
    : "";

  const reasonsHtml = showScore && Array.isArray(article.reasons) && article.reasons.length
    ? `
      <div class="score-row">
        <span>${escapeHtml(article.algorithm || "AI Match Score")}</span>
        <span class="score-value">${escapeHtml(article.score)}</span>
      </div>
      <ul class="reason-list">
        ${article.reasons.slice(0, 2).map(r => `<li>${escapeHtml(r)}</li>`).join("")}
      </ul>
    `
    : "";

  let semanticMatchHtml = "";
  if (typeof article.similarityScore === "number") {
    const pct = Math.round(article.similarityScore * 100);
    const methodLabel = article.similarityMethod === "embedding" ? "Embedding" : "Jaccard";
    semanticMatchHtml = `
      <div class="score-row semantic-match-row">
        <span>Similar Article (${escapeHtml(methodLabel)})</span>
        <span class="score-value">${escapeHtml(pct)}% match</span>
      </div>
    `;
  } else if (typeof article.hybridScore === "number") {
    const hybPct = Math.round(article.hybridScore * 100);
    const semPct = Math.round((article.semanticScore || 0) * 100);
    const kwPct = Math.round((article.keywordScore || 0) * 100);
    semanticMatchHtml = `
      <div class="score-row semantic-match-row">
        <span>Hybrid Match (Semantic ${escapeHtml(semPct)}% &bull; Keyword ${escapeHtml(kwPct)}%)</span>
        <span class="score-value">${escapeHtml(hybPct)}%</span>
      </div>
    `;
  } else if (typeof article.semanticScore === "number") {
    const semPct = Math.round(article.semanticScore * 100);
    semanticMatchHtml = `
      <div class="score-row semantic-match-row">
        <span>Semantic Similarity</span>
        <span class="score-value">${escapeHtml(semPct)}% match</span>
      </div>
    `;
  }

  const feedbackHtml = allowFeedback
    ? `
      <div class="feedback-row">
        <button type="button" class="btn btn-sm btn-ghost" data-action="feedback" data-feedback="relevant" data-news-id="${escapeHtml(article.newsId)}">Relevant</button>
        <button type="button" class="btn btn-sm btn-ghost" data-action="feedback" data-feedback="fewer_like_this" data-news-id="${escapeHtml(article.newsId)}">Fewer Like This</button>
        <button type="button" class="btn btn-sm btn-ghost" data-action="feedback" data-feedback="block_publisher" data-news-id="${escapeHtml(article.newsId)}">Block ${escapeHtml(article.source || "Source")}</button>
      </div>
    `
    : "";

  return `
    <article class="news-card" data-news-id="${escapeHtml(article.newsId)}">
      <div class="news-card-header">
        <span class="category-badge">${escapeHtml(article.category || "General")}</span>
        ${langBadgeHtml}
        ${geoBadgeHtml}
        <span class="trust-badge" data-level="${escapeHtml(cred.label)}">${cred.editorOverride?.active ? "Pinned: " : ""}${escapeHtml(cred.label)} (${escapeHtml(cred.score)})</span>
        <span class="bias-badge">${escapeHtml(bias.label)}</span>
        <span class="sentiment-badge">${escapeHtml(sentiment)} / ${escapeHtml(emotion)} &bull; ${escapeHtml(readingTime)}m</span>
      </div>

      <h3>${article.isBreaking ? '<span class="breaking-tag">LIVE</span> ' : ""}${escapeHtml(article.title)}</h3>
      ${thumbHtml}
      <p class="news-description">${escapeHtml(summaryText)}</p>

      <div class="news-meta">
        ${escapeHtml(article.source || "Unknown")} &bull; ${escapeHtml(article.author || "Staff Reporter")} &bull; ${escapeHtml(formatDate(article.publishedAt))}
      </div>

      <div class="chip-row">${keywordsHtml}</div>
      ${entityChipsHtml}

      ${reasonsHtml}
      ${semanticMatchHtml}

      <div class="card-actions">
        <button type="button" class="btn btn-sm btn-secondary" data-action="preview" data-news-id="${escapeHtml(article.newsId)}">
          Read &amp; Translate
        </button>
        <button type="button" class="btn btn-sm btn-secondary" data-action="reader-mode" data-news-id="${escapeHtml(article.newsId)}">
          Reader Mode
        </button>
        <button type="button" class="btn btn-sm btn-ghost" data-action="share-card" data-news-id="${escapeHtml(article.newsId)}">
          Share Card
        </button>
        <button type="button" class="btn btn-sm btn-ghost" data-action="more-like-this" data-news-id="${escapeHtml(article.newsId)}">
          More like this
        </button>
        <button type="button" class="btn btn-sm btn-ghost" data-action="listen" data-news-id="${escapeHtml(article.newsId)}">
          Listen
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
        <button type="button" class="btn btn-sm ${offlineSaved ? "btn-active" : "btn-ghost"}" data-action="offline-toggle" data-news-id="${escapeHtml(article.newsId)}" aria-pressed="${offlineSaved}">
          ${offlineSaved ? "Offline Ready" : "Save Offline"}
        </button>
        ${article.clusterId
          ? `<button type="button" class="btn btn-sm btn-ghost" data-action="compare-cluster" data-cluster-id="${escapeHtml(article.clusterId)}">Compare</button>`
          : ""}
        ${safeUrl !== "#"
          ? `<a class="btn btn-sm btn-ghost" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Source</a>`
          : ""}
        ${allowDelete
          ? `<button type="button" class="btn btn-sm btn-danger" data-action="delete" data-news-id="${escapeHtml(article.newsId)}">Delete</button>`
          : ""}
      </div>

      ${feedbackHtml}
    </article>
  `;
}

export function renderNewsGrid(container, articles, options = {}) {
  if (!container) return;
  container.setAttribute("aria-busy", "false");
  if (!articles || articles.length === 0) {
    const emptyMsg = options.emptyMessage || "No matching articles found.";
    container.innerHTML = `<div class="empty-state"><p>${escapeHtml(emptyMsg)}</p></div>`;
    return;
  }

  container.innerHTML = articles.map(item => renderArticleCard(item, options)).join("");
}
