import { api } from "./api.js";
import { escapeHtml, formatDate, sanitizeHttpUrl } from "./sanitize.js";
import { appState, getUserActionSet } from "./state.js";
import { applyThemePreference, getStoredThemePreference } from "./theme.js";
import { showToast } from "./toast.js";
import { speakText } from "./tts.js";
import { trackArticleOpen, trackTtsListen } from "./implicitTracker.js";
import { queueOfflineAction } from "./pwa.js";
import { openAssistantModal, renderArticleComments } from "./assistant.js";
import { renderComparisonView } from "./renderers/ecosystemRenderer.js";

const articleModal = document.getElementById("articleModal");
const addArticleModal = document.getElementById("addArticleModal");
const profileModal = document.getElementById("profileModal");
const confirmDeleteModal = document.getElementById("confirmDeleteModal");
const compareModal = document.getElementById("compareModal");
const entityModal = document.getElementById("entityModal");
const notificationsModal = document.getElementById("notificationsModal");

let profileMode = "edit";
let pendingDeleteNewsId = null;
let currentModalArticle = null;
let currentSummaryLevel = "medium";
let currentTranslatedTitle = "";
let currentTranslatedBody = "";
let onDashboardRefresh = null;
const modalSummaryCache = new Map();

const FACTOR_LABELS = {
  clickbait: "Clickbait Check",
  sourceRep: "Source Reputation",
  corroboration: "Cross-Source Corroboration",
  sensationalLanguage: "Sensational Language",
  missingAttribution: "Attribution & URL Integrity",
  factCheckHits: "Fact-Check Matches"
};

function renderWhyThisScorePanel(container, article, cred) {
  if (!container) return;
  const bias = article.bias || { score: 15, label: "Factual / Neutral", indicators: [] };
  const breakdown = cred?.breakdown || null;
  const claims = Array.isArray(cred?.claims) ? cred.claims : [];
  const factChecks = Array.isArray(cred?.factChecks) ? cred.factChecks : [];
  const urlChecks = cred?.urlChecks || {};
  const override = cred?.editorOverride || {};
  const userRole = appState.currentUser?.role || "reader";
  const canOverride = userRole === "editor" || userRole === "admin";

  const barsHtml = breakdown
    ? Object.entries(FACTOR_LABELS)
        .filter(([key]) => breakdown[key])
        .map(([key, label]) => {
          const f = breakdown[key];
          const weightPct = Math.round((f.weight || 0) * 100);
          return `
            <div class="why-bar-row" data-status="${escapeHtml(f.status || "moderate")}">
              <div class="why-bar-head">
                <span>${escapeHtml(label)} <small class="muted">(${escapeHtml(weightPct)}% weight)</small></span>
                <strong>${escapeHtml(f.score)}/100</strong>
              </div>
              <progress class="why-progress" max="100" value="${escapeHtml(f.score)}"></progress>
              <div class="news-meta">${escapeHtml(f.detail || "")}</div>
            </div>
          `;
        })
        .join("")
    : `<p class="muted">Loading factor breakdown...</p>`;

  const claimsHtml = claims.length
    ? `
      <div class="why-subsection">
        <h4>Checkable Claims (${escapeHtml(claims.length)})</h4>
        <ul class="why-list">
          ${claims
            .slice(0, 4)
            .map(
              c => `
              <li>
                <span>${escapeHtml(c.text)}</span>
                <div class="news-meta">
                  Signals: ${escapeHtml((c.signals || []).join(", "))} &bull;
                  Corroborated by ${escapeHtml(c.corroboratingCount || 0)} other publisher(s)
                </div>
              </li>
            `
            )
            .join("")}
        </ul>
      </div>
    `
    : "";

  const factChecksHtml = factChecks.length
    ? `
      <div class="why-subsection">
        <h4>Published Fact-Check Matches (${escapeHtml(factChecks.length)})</h4>
        <ul class="why-list">
          ${factChecks
            .map(fc => {
              const safeFcUrl = sanitizeHttpUrl(fc.url || "#");
              return `
                <li>
                  <span class="trust-badge" data-level="${escapeHtml(fc.verdict === "False" || fc.verdict === "Misleading" ? "Low Credibility" : "Verified")}">${escapeHtml(fc.verdict)}</span>
                  <strong>${escapeHtml(fc.publisher)}</strong>: ${escapeHtml(fc.matchedClaim || fc.claimText)}
                  ${safeFcUrl !== "#" ? ` <a href="${escapeHtml(safeFcUrl)}" target="_blank" rel="noopener noreferrer">View check</a>` : ""}
                </li>
              `;
            })
            .join("")}
        </ul>
      </div>
    `
    : "";

  const urlFlags = Array.isArray(urlChecks.flags) ? urlChecks.flags : [];
  const urlChecksHtml = urlFlags.length
    ? `<div class="why-subsection"><h4>URL / Image / Date Checks</h4><div class="news-meta">${escapeHtml(urlFlags.join(" • "))}</div></div>`
    : "";

  const overrideBannerHtml = override.active
    ? `
      <div class="override-banner">
        <strong>Pinned Editorial Verdict: ${escapeHtml(override.verdict)} (${escapeHtml(override.score)}/100)</strong>
        <p>${escapeHtml(override.note)}</p>
        <div class="news-meta">
          Audited by ${escapeHtml(override.overriddenByName || override.overriddenBy)} (${escapeHtml(override.overriddenByRole || "editor")}) &bull; ${escapeHtml(formatDate(override.overriddenAt))}
        </div>
      </div>
    `
    : "";

  const overrideFormHtml = canOverride
    ? `
      <form id="editorOverrideForm" class="override-form" data-news-id="${escapeHtml(article.newsId)}">
        <h4>Editor / Admin Verdict Override</h4>
        <div class="form-row-2">
          <select id="overrideVerdictSelect" name="verdict" aria-label="Pin credibility verdict">
            <option value="Verified">Verified (94)</option>
            <option value="Corroborated">Corroborated (78)</option>
            <option value="Needs Review">Needs Review (55)</option>
            <option value="Low Credibility">Low Credibility (25)</option>
          </select>
          <input type="text" id="overrideNoteInput" name="note" minlength="3" maxlength="1000" required placeholder="Audit note explaining verdict...">
        </div>
        <div class="card-actions">
          <button type="submit" class="btn btn-sm btn-primary">Pin Verdict</button>
          ${override.active ? `<button type="button" id="clearOverrideBtn" class="btn btn-sm btn-ghost">Clear Override</button>` : ""}
        </div>
      </form>
    `
    : "";

  container.innerHTML = `
    <strong>Credibility &amp; Bias Audit</strong>
    <div class="news-meta">
      Reliability: ${escapeHtml((cred.flags || []).join("; ") || "Verified")} &bull;
      Neutrality: ${escapeHtml((bias.indicators || []).join("; ") || "Balanced reporting")}
    </div>
    ${overrideBannerHtml}
    <details class="why-score-panel">
      <summary class="why-score-summary">
        Why this score? (${escapeHtml(cred.score)}/100 &bull; ${escapeHtml(cred.label)})
      </summary>
      <div class="why-score-body">
        <div class="why-bars">${barsHtml}</div>
        ${urlChecksHtml}
        ${claimsHtml}
        ${factChecksHtml}
        ${overrideFormHtml}
      </div>
    </details>
  `;

  if (canOverride) {
    const form = container.querySelector("#editorOverrideForm");
    const verdictSel = container.querySelector("#overrideVerdictSelect");
    if (verdictSel && override.active && override.verdict) {
      verdictSel.value = override.verdict;
    }
    form?.addEventListener("submit", async e => {
      e.preventDefault();
      const verdict = verdictSel?.value || "Verified";
      const note = container.querySelector("#overrideNoteInput")?.value.trim() || "";
      if (note.length < 3) {
        showToast("Enter an audit note of at least 3 characters", "error");
        return;
      }
      try {
        const res = await api.pinFactCheckOverride(
          article.newsId,
          { verdict, note },
          appState.currentUserId
        );
        article.credibility = res.credibility;
        renderWhyThisScorePanel(container, article, res.credibility);
        showToast(`Pinned verdict: ${verdict}`, "success");
        await onDashboardRefresh?.();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    container.querySelector("#clearOverrideBtn")?.addEventListener("click", async () => {
      try {
        const res = await api.clearFactCheckOverride(article.newsId, appState.currentUserId);
        article.credibility = res.credibility;
        renderWhyThisScorePanel(container, article, res.credibility);
        showToast("Editorial override cleared", "info");
        await onDashboardRefresh?.();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }
}

async function hydrateArticleFactCheck(article, analysisEl) {
  const targetId = article.newsId;
  try {
    const res = await api.getArticleFactCheck(targetId);
    if (currentModalArticle?.newsId !== targetId) return;
    if (res?.credibility) {
      article.credibility = res.credibility;
      renderWhyThisScorePanel(analysisEl, article, res.credibility);
    }
  } catch {
    // Keep existing local credibility data when offline
  }
}

function setupLightDismissFallback() {
  if ("closedBy" in HTMLDialogElement.prototype) return;

  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", e => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener("pointerup", e => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

function resetReturnValueOnClose() {
  for (const dialog of document.querySelectorAll("dialog")) {
    if (dialog.id === "confirmDeleteModal") continue;
    dialog.addEventListener("close", () => {
      dialog.returnValue = "";
    });
  }
}

function bindCloseButtons() {
  const supportsInvoker = "commandForElement" in HTMLButtonElement.prototype;
  document.addEventListener("click", e => {
    const btn = e.target.closest("[data-close-modal]");
    if (!btn) return;
    if (supportsInvoker && btn.hasAttribute("command")) return;
    const modal = document.getElementById(btn.dataset.closeModal);
    if (modal && modal.open) modal.close();
  });
}

function renderSummaryText(article, level) {
  const s = article.summaries || {};
  if (level === "bullets") {
    if (Array.isArray(s.bullets) && s.bullets.length > 0) {
      return s.bullets.map(b => `- ${b}`).join("\n");
    }
    return `- ${s.short || article.description || article.title}`;
  }
  if (level === "eli12") {
    return s.eli12 || `In simple terms: ${s.short || article.description || article.title}`;
  }
  return s[level] || s.medium || article.description || article.title;
}

function displayModalSummaryContent({ text, bullets = null, metaLabel = "" }) {
  const bodyEl = document.getElementById("articleModalBody");
  const bulletsEl = document.getElementById("articleModalBullets");
  const badgeEl = document.getElementById("articleSummaryBadge");

  if (badgeEl) {
    badgeEl.textContent = metaLabel;
    badgeEl.hidden = !metaLabel;
  }

  if (Array.isArray(bullets) && bullets.length > 0 && bulletsEl) {
    bodyEl.hidden = true;
    bulletsEl.hidden = false;
    bulletsEl.innerHTML = bullets.map(b => `<li>${escapeHtml(b)}</li>`).join("");
  } else {
    bodyEl.hidden = false;
    bodyEl.textContent = text;
    if (bulletsEl) {
      bulletsEl.hidden = true;
      bulletsEl.innerHTML = "";
    }
  }
}

async function applyModalLanguage(langCode) {
  if (!currentModalArticle) return;
  const titleEl = document.getElementById("articleModalTitle");
  const activeNewsId = currentModalArticle.newsId;
  const activeLevel = currentSummaryLevel;

  if (langCode === "en") {
    currentTranslatedTitle = currentModalArticle.title;
    titleEl.textContent = currentTranslatedTitle;

    const cacheKey = `${activeNewsId}:${activeLevel}`;
    const cached = modalSummaryCache.get(cacheKey);
    if (cached) {
      currentTranslatedBody = cached.summary;
      displayModalSummaryContent({
        text: cached.summary,
        bullets: cached.bullets,
        metaLabel: cached.metaLabel
      });
      return;
    }

    // Show instant local preview while fetching abstractive summary from backend
    const localPreview = renderSummaryText(currentModalArticle, activeLevel);
    const localBullets =
      activeLevel === "bullets" && Array.isArray(currentModalArticle.summaries?.bullets)
        ? currentModalArticle.summaries.bullets
        : null;
    currentTranslatedBody = localPreview;
    displayModalSummaryContent({
      text: localPreview,
      bullets: localBullets,
      metaLabel: "Generating summary..."
    });

    try {
      const res = await api.summarizeArticle({
        newsId: activeNewsId,
        mode: activeLevel,
        userId: appState.currentUserId
      });
      if (currentModalArticle?.newsId !== activeNewsId || currentSummaryLevel !== activeLevel) {
        return;
      }
      const modeTag = res.fallback
        ? "Extractive"
        : `Abstractive (${res.provider}${res.cached ? ", cached" : ""})`;
      modalSummaryCache.set(cacheKey, {
        summary: res.summary,
        bullets: res.bullets || null,
        metaLabel: modeTag
      });
      currentTranslatedBody = res.summary;
      displayModalSummaryContent({
        text: res.summary,
        bullets: res.bullets || null,
        metaLabel: modeTag
      });
    } catch (err) {
      if (currentModalArticle?.newsId !== activeNewsId || currentSummaryLevel !== activeLevel) {
        return;
      }
      displayModalSummaryContent({
        text: localPreview,
        bullets: localBullets,
        metaLabel: "Extractive (offline)"
      });
      if (err.message && err.message.toLowerCase().includes("quota")) {
        showToast(err.message, "error");
      }
    }
    return;
  }

  try {
    const res = await api.translateArticle({
      newsId: currentModalArticle.newsId,
      targetLang: langCode,
      summaryLevel: ["short", "medium", "detailed"].includes(activeLevel) ? activeLevel : "medium"
    });
    currentTranslatedTitle = res.title;
    currentTranslatedBody = res.summary;
    titleEl.textContent = currentTranslatedTitle;
    const cacheTag = res.cached ? ", cached" : "";
    displayModalSummaryContent({
      text: currentTranslatedBody,
      bullets: null,
      metaLabel: `Translated (${langCode}${cacheTag})`
    });
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function loadRelatedArticlesInModal(newsId) {
  const container = document.getElementById("articleRelatedList");
  if (!container) return;
  container.innerHTML = `<p class="muted">Finding semantically related stories...</p>`;

  try {
    const res = await api.getRelatedNews(newsId, 4);
    if (currentModalArticle?.newsId !== newsId) return;

    const items = Array.isArray(res?.related) ? res.related : [];
    if (items.length === 0) {
      container.innerHTML = `<p class="muted">No closely related articles found yet.</p>`;
      return;
    }

    container.innerHTML = items
      .map(item => {
        const pct = Math.round((item.similarityScore || 0) * 100);
        return `
          <div class="related-item">
            <div class="related-item-copy">
              <strong>${escapeHtml(item.title)}</strong>
              <div class="news-meta">
                ${escapeHtml(item.category || "General")} &bull; ${escapeHtml(item.source || "Unknown")} &bull; ${escapeHtml(pct)}% similar (${escapeHtml(item.similarityMethod || "embedding")})
              </div>
            </div>
            <button type="button" class="btn btn-sm btn-secondary" data-action="preview" data-news-id="${escapeHtml(item.newsId)}">
              Open
            </button>
          </div>
        `;
      })
      .join("");
  } catch {
    if (currentModalArticle?.newsId !== newsId) return;
    container.innerHTML = `<p class="muted">Related articles unavailable offline.</p>`;
  }
}

export function openArticleModal(article) {
  if (!articleModal || !article) return;
  currentModalArticle = article;
  currentSummaryLevel = "medium";

  const badges = document.getElementById("articleModalBadges");
  const titleEl = document.getElementById("articleModalTitle");
  const metaEl = document.getElementById("articleModalMeta");
  const bodyEl = document.getElementById("articleModalBody");
  const keywordsEl = document.getElementById("articleModalKeywords");
  const analysisEl = document.getElementById("articleModalAnalysis");
  const breakdownEl = document.getElementById("articleModalBreakdown");
  const actionsEl = document.getElementById("articleModalActions");
  const externalLink = document.getElementById("articleModalExternalLink");
  const langSelect = document.getElementById("translateLangSelect");

  const cred = article.credibility || { score: 80, label: "Corroborated", flags: [] };
  const bias = article.bias || { score: 15, label: "Factual / Neutral", indicators: [] };

  badges.innerHTML = `
    <span class="category-badge">${escapeHtml(article.category || "General")}</span>
    <span class="trust-badge" data-level="${escapeHtml(cred.label)}">${escapeHtml(cred.label)} (${escapeHtml(cred.score)})</span>
    <span class="bias-badge">${escapeHtml(bias.label)}</span>
    <span class="sentiment-badge">${escapeHtml(article.sentiment || "Neutral")} / ${escapeHtml(article.emotion || "Neutral")} &bull; ${escapeHtml(article.readingTimeMinutes || 1)} min</span>
  `;

  currentTranslatedTitle = article.title;
  currentTranslatedBody = renderSummaryText(article, "medium");

  titleEl.textContent = currentTranslatedTitle;
  metaEl.textContent = `${article.source || "Unknown"} • ${article.author || "Staff Reporter"} • ${formatDate(article.publishedAt)}`;
  displayModalSummaryContent({ text: currentTranslatedBody, bullets: null, metaLabel: "" });

  for (const btn of document.querySelectorAll("[data-summary-level]")) {
    const isActive = btn.dataset.summaryLevel === "medium";
    btn.classList.toggle("btn-active", isActive);
    btn.classList.toggle("btn-secondary", !isActive);
  }

  const preferredLang = appState.currentUser?.preferences?.preferredLanguage || "en";
  if (langSelect) {
    langSelect.value = preferredLang;
    if (preferredLang !== "en") applyModalLanguage(preferredLang);
  }

  keywordsEl.innerHTML = (article.topics?.length ? article.topics : (article.keywords || []))
    .map(k => `<span class="tag">${escapeHtml(k)}</span>`)
    .join("");

  const entitiesEl = document.getElementById("articleModalEntities");
  if (entitiesEl) {
    entitiesEl.innerHTML = Array.isArray(article.entities) && article.entities.length
      ? article.entities
          .slice(0, 8)
          .map(ent => `<button type="button" class="chip entity-chip" data-entity-type="${escapeHtml(ent.type)}" data-action="open-entity" data-entity-name="${escapeHtml(ent.name)}">${escapeHtml(ent.name)} <span class="entity-type-tag">${escapeHtml(ent.type)}</span></button>`)
          .join("")
      : "";
  }

  // v4.0 Video / YouTube privacy-enhanced nocookie player + transcript summarization
  const videoSec = document.getElementById("articleVideoSection");
  if (videoSec) {
    const rawVideoId = String(article.media?.videoId || "").trim();
    const validVideoId = /^[A-Za-z0-9_-]{11}$/.test(rawVideoId) ? rawVideoId : "";
    if (validVideoId) {
      const embedUrl = `https://www.youtube-nocookie.com/embed/${validVideoId}?rel=0`;
      const transcript = article.media?.transcript || "";
      const transcriptSummary = article.media?.transcriptSummary || "";
      videoSec.hidden = false;
      videoSec.innerHTML = `
        <div class="video-embed-wrap">
          <iframe
            class="video-embed-frame"
            src="${escapeHtml(embedUrl)}"
            title="${escapeHtml(article.title || "Video news player")}"
            loading="lazy"
            referrerpolicy="strict-origin-when-cross-origin"
            allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowfullscreen
          ></iframe>
        </div>
        <div class="video-transcript-bar">
          <button type="button" id="summarizeVideoBtn" class="btn btn-sm btn-primary" data-news-id="${escapeHtml(article.newsId)}">
            Summarize Video Transcript
          </button>
          <span class="news-meta">Privacy-enhanced youtube-nocookie.com embed</span>
        </div>
        <div id="videoSummaryOutput" class="breakdown-box"${transcriptSummary ? "" : " hidden"}>
          ${transcriptSummary ? `<strong>Video Summary</strong><p>${escapeHtml(transcriptSummary)}</p>` : ""}
        </div>
        ${transcript
          ? `<details class="why-score-panel"><summary class="why-score-summary">View Video Transcript</summary><p class="modal-body-text">${escapeHtml(transcript)}</p></details>`
          : ""}
      `;

      videoSec.querySelector("#summarizeVideoBtn")?.addEventListener("click", async e => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const res = await api.summarizeVideo(article.newsId, { userId: appState.currentUserId });
          const out = videoSec.querySelector("#videoSummaryOutput");
          if (out) {
            out.hidden = false;
            out.innerHTML = `<strong>Video Summary (${escapeHtml(res.provider || "local")})</strong><p>${escapeHtml(res.summary)}</p>`;
          }
          showToast("Video transcript summarized", "success");
        } catch (err) {
          showToast(err.message, "error");
        } finally {
          btn.disabled = false;
        }
      });
    } else {
      videoSec.hidden = true;
      videoSec.innerHTML = "";
    }
  }

  renderWhyThisScorePanel(analysisEl, article, cred);
  if (!cred.breakdown) {
    hydrateArticleFactCheck(article, analysisEl);
  }

  if (article.breakdown) {
    breakdownEl.hidden = false;
    breakdownEl.innerHTML = `
      <strong>${escapeHtml(article.algorithm || "AI Score Breakdown")} (Total: ${escapeHtml(article.score)})</strong>
      <div class="news-meta">
        Interests: +${escapeHtml(article.breakdown.interestMatch)} &bull;
        Keywords: +${escapeHtml(article.breakdown.keywordMatch)} &bull;
        History: +${escapeHtml(article.breakdown.behaviorScore)} &bull;
        Hybrid Peer: +${escapeHtml(article.breakdown.collaborativeBoost || 0)} &bull;
        Local Geo: +${escapeHtml(article.breakdown.geoBoost || 0)} &bull;
        Recency: +${escapeHtml(article.breakdown.recencyScore)}
      </div>
    `;
  } else {
    breakdownEl.hidden = true;
    breakdownEl.innerHTML = "";
  }

  const actionSet = getUserActionSet(article.newsId);
  const isRead = article.userState?.isRead ?? actionSet.has("read");
  const isLiked = article.userState?.isLiked ?? actionSet.has("like");
  const isBookmarked = article.userState?.isBookmarked ?? actionSet.has("bookmark");

  actionsEl.innerHTML = `
    <button type="button" class="btn btn-sm ${isRead ? "btn-active" : "btn-secondary"}" data-action="interact" data-interaction="read" data-news-id="${escapeHtml(article.newsId)}" aria-pressed="${isRead}">${isRead ? "Read" : "Mark Read"}</button>
    <button type="button" class="btn btn-sm ${isLiked ? "btn-active" : "btn-secondary"}" data-action="interact" data-interaction="like" data-toggle="true" data-news-id="${escapeHtml(article.newsId)}" aria-pressed="${isLiked}">${isLiked ? "Liked" : "Like"}</button>
    <button type="button" class="btn btn-sm ${isBookmarked ? "btn-active" : "btn-secondary"}" data-action="interact" data-interaction="bookmark" data-toggle="true" data-news-id="${escapeHtml(article.newsId)}" aria-pressed="${isBookmarked}">${isBookmarked ? "Saved" : "Bookmark"}</button>
  `;

  const safeUrl = sanitizeHttpUrl(article.url);
  if (safeUrl === "#") {
    externalLink.hidden = true;
  } else {
    externalLink.hidden = false;
    externalLink.href = safeUrl;
  }

  loadRelatedArticlesInModal(article.newsId);
  renderArticleComments(article.newsId);
  trackArticleOpen(article.newsId);

  if (!articleModal.open) {
    articleModal.showModal();
  }
}

function initReaderControls() {
  document.querySelectorAll("[data-summary-level]").forEach(btn => {
    btn.addEventListener("click", () => {
      if (!currentModalArticle) return;
      currentSummaryLevel = btn.dataset.summaryLevel;
      for (const b of document.querySelectorAll("[data-summary-level]")) {
        const active = b === btn;
        b.classList.toggle("btn-active", active);
        b.classList.toggle("btn-secondary", !active);
      }
      const lang = document.getElementById("translateLangSelect")?.value || "en";
      applyModalLanguage(lang);
    });
  });

  document.getElementById("translateLangSelect")?.addEventListener("change", e => {
    applyModalLanguage(e.target.value);
  });

  document.getElementById("listenArticleBtn")?.addEventListener("click", () => {
    if (!currentModalArticle) return;
    const lang = document.getElementById("translateLangSelect")?.value || "en";
    speakText(currentTranslatedTitle, currentTranslatedBody, lang);
    trackTtsListen(currentModalArticle.newsId, (currentModalArticle.readingTimeMinutes || 1) * 40);
  });

  document.getElementById("askAboutArticleBtn")?.addEventListener("click", () => {
    if (!currentModalArticle) return;
    openAssistantModal(currentModalArticle.newsId, "Summarize the key facts and credibility of this article.");
  });

  document.getElementById("commentForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!currentModalArticle || !appState.currentUserId) return;
    const input = document.getElementById("commentInput");
    const body = input.value.trim();
    if (body.length < 2) return;
    try {
      await api.createComment(currentModalArticle.newsId, {
        userId: appState.currentUserId,
        body
      });
      input.value = "";
      showToast("Comment posted", "success");
      await renderArticleComments(currentModalArticle.newsId);
    } catch (err) {
      if (!navigator.onLine) {
        await queueOfflineAction({
          type: "comment",
          url: `/api/v1/social/comments/${encodeURIComponent(currentModalArticle.newsId)}`,
          method: "POST",
          body: { userId: appState.currentUserId, body }
        });
        input.value = "";
      } else {
        showToast(err.message, "error");
      }
    }
  });
}

function renderExplainerPanelHtml(explainer) {
  if (!explainer) return "";
  const playersHtml = (explainer.keyPlayers || [])
    .map(p => `<li><strong>${escapeHtml(p.name)}</strong> <span class="tag">${escapeHtml(p.type || "ORG")}</span> — ${escapeHtml(p.role || "")}</li>`)
    .join("");
  const timelineHtml = (explainer.timeline || [])
    .map(t => `<li><strong>${escapeHtml(formatDate(t.date))}</strong> (${escapeHtml(t.source)}): ${escapeHtml(t.headline)}</li>`)
    .join("");
  const watchHtml = (explainer.whatToWatchNext || [])
    .map(item => `<li>${escapeHtml(item)}</li>`)
    .join("");

  return `
    <section class="explainer-panel" aria-label="Story Explainer">
      <div class="toolbar">
        <div>
          <h3>Story Explainer: ${escapeHtml(explainer.title || explainer.clusterId)}</h3>
          <div class="news-meta">
            ${escapeHtml(explainer.articleCount || 0)} article(s) &bull;
            ${explainer.cached ? "Cached" : explainer.regenerated ? "Auto-regenerated (cluster grew)" : "Freshly generated"} &bull;
            ${escapeHtml(explainer.provider || "local")}
          </div>
        </div>
        <button type="button" class="btn btn-sm btn-secondary" id="refreshExplainerBtn" data-cluster-id="${escapeHtml(explainer.clusterId)}">
          Regenerate Explainer
        </button>
      </div>
      <div class="explainer-grid">
        <div class="explainer-block">
          <h4>Background</h4>
          <p>${escapeHtml(explainer.background || "")}</p>
        </div>
        <div class="explainer-block">
          <h4>Key Players</h4>
          <ul class="why-list">${playersHtml}</ul>
        </div>
        <div class="explainer-block">
          <h4>Timeline</h4>
          <ul class="why-list">${timelineHtml}</ul>
        </div>
        <div class="explainer-block">
          <h4>What to Watch Next</h4>
          <ul class="why-list">${watchHtml}</ul>
        </div>
      </div>
    </section>
  `;
}

export async function openCompareModal(clusterId = "") {
  if (!compareModal) return;
  const content = document.getElementById("compareContent");
  content.innerHTML = `<p class="muted">Analyzing coverage &amp; building Story Explainer...</p>`;
  if (!compareModal.open) compareModal.showModal();

  try {
    const [data, explainer] = await Promise.all([
      api.compareCluster(clusterId),
      clusterId ? api.getClusterExplainer(clusterId).catch(() => null) : Promise.resolve(null)
    ]);

    const resolvedClusterId = data?.clusterId || clusterId;
    const finalExplainer = explainer || (resolvedClusterId
      ? await api.getClusterExplainer(resolvedClusterId).catch(() => null)
      : null);

    content.innerHTML = `
      <div id="compareExplainerSlot">${renderExplainerPanelHtml(finalExplainer)}</div>
      <div id="compareSourcesSlot"></div>
    `;
    renderComparisonView(content.querySelector("#compareSourcesSlot"), data);

    content.querySelector("#refreshExplainerBtn")?.addEventListener("click", async e => {
      const cid = e.currentTarget.dataset.clusterId;
      e.currentTarget.disabled = true;
      try {
        const refreshed = await api.getClusterExplainer(cid, true);
        const slot = content.querySelector("#compareExplainerSlot");
        if (slot) slot.innerHTML = renderExplainerPanelHtml(refreshed);
        showToast("Story Explainer regenerated", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  } catch (err) {
    content.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}

export async function openEntityModal(entityName) {
  if (!entityModal || !entityName) return;
  if (articleModal?.open) articleModal.close();

  const titleEl = document.getElementById("entityModalTitle");
  const badgesEl = document.getElementById("entityModalBadges");
  const contentEl = document.getElementById("entityModalContent");

  titleEl.textContent = entityName;
  badgesEl.innerHTML = `<span class="category-badge">Entity Intelligence</span>`;
  contentEl.innerHTML = `<p class="muted">Loading entity profile, sentiment trend, and related articles...</p>`;

  if (!entityModal.open) entityModal.showModal();

  try {
    const data = await api.getEntityProfile(entityName, 12);
    const p = data.profile;
    titleEl.textContent = p.name;

    const geoLabel = [p.geo?.city, p.geo?.state, p.geo?.country].filter(Boolean).join(", ");
    badgesEl.innerHTML = `
      <span class="category-badge">${escapeHtml(p.type)}</span>
      <span class="status-pill">${escapeHtml(p.articleCount)} article(s)</span>
      <span class="status-pill">${escapeHtml(p.totalMentions)} mention(s)</span>
      ${geoLabel ? `<span class="geo-badge">${escapeHtml(geoLabel)}</span>` : ""}
    `;

    const sb = p.sentimentBreakdown || {};
    const trendRows = (data.sentimentTrend || [])
      .map(
        row => `
        <tr>
          <td>${escapeHtml(row.date)}</td>
          <td>${escapeHtml(row.count)}</td>
          <td>+${escapeHtml(row.positive)} / ~${escapeHtml(row.analytical + row.neutral)} / -${escapeHtml(row.negative)}</td>
          <td><strong>${escapeHtml(row.avgScore)}</strong></td>
        </tr>
      `
      )
      .join("");

    const coChips = (data.coOccurringEntities || [])
      .map(
        co => `
        <button type="button" class="chip entity-chip" data-entity-type="${escapeHtml(co.type)}" data-action="open-entity" data-entity-name="${escapeHtml(co.name)}">
          ${escapeHtml(co.name)} (${escapeHtml(co.coOccurrences)})
        </button>
      `
      )
      .join("");

    const articleItems = (data.articles || [])
      .map(
        art => `
        <li class="timeline-item">
          <div>
            <strong>${escapeHtml(art.title)}</strong>
            <div class="news-meta">${escapeHtml(art.source)} &bull; ${escapeHtml(art.category)} &bull; ${escapeHtml(art.sentiment || "Neutral")} &bull; ${escapeHtml(formatDate(art.publishedAt))}</div>
          </div>
          <button type="button" class="btn btn-sm btn-secondary" data-action="preview" data-news-id="${escapeHtml(art.newsId)}">
            Open
          </button>
        </li>
      `
      )
      .join("");

    contentEl.innerHTML = `
      <div class="breakdown-box">
        <strong>Sentiment Overview</strong>
        <div class="news-meta">
          Positive: ${escapeHtml(sb.Positive || 0)} &bull;
          Analytical: ${escapeHtml(sb.Analytical || 0)} &bull;
          Neutral: ${escapeHtml(sb.Neutral || 0)} &bull;
          Negative: ${escapeHtml(sb.Negative || 0)} &bull;
          Sources: ${escapeHtml(p.sourcesCount || 0)}
        </div>
        ${p.geo?.lat != null && p.geo?.lng != null
          ? `<div class="news-meta">Coordinates: ${escapeHtml(p.geo.lat)}, ${escapeHtml(p.geo.lng)}</div>`
          : ""}
      </div>

      ${(p.topTopics || []).length
        ? `<section class="related-section"><h3>Top Associated Topics</h3><div class="chip-row">${p.topTopics
            .map(t => `<button type="button" class="chip" data-action="filter-topic" data-topic-name="${escapeHtml(t.topic)}">${escapeHtml(t.topic)} (${escapeHtml(t.count)})</button>`)
            .join("")}</div></section>`
        : ""}

      ${coChips
        ? `<section class="related-section"><h3>Co-occurring Entities</h3><div class="chip-row">${coChips}</div></section>`
        : ""}

      ${trendRows
        ? `<section class="related-section"><h3>Sentiment Trend Over Time</h3>
            <div class="table-wrapper">
              <table class="data-table">
                <thead><tr><th scope="col">Date</th><th scope="col">Articles</th><th scope="col">+ / ~ / -</th><th scope="col">Avg Score</th></tr></thead>
                <tbody>${trendRows}</tbody>
              </table>
            </div>
          </section>`
        : ""}

      <section class="related-section">
        <h3>Related Articles (${escapeHtml((data.articles || []).length)})</h3>
        <ul class="timeline-list">${articleItems || '<li class="muted">No articles found.</li>'}</ul>
      </section>
    `;
  } catch (err) {
    contentEl.innerHTML = `<p class="muted">${escapeHtml(err.message)}</p>`;
  }
}

export async function openNotificationsModal({ onInspectNews }) {
  if (!notificationsModal || !appState.currentUserId) return;
  const listEl = document.getElementById("notificationsList");
  const notifs = await api.getNotifications(appState.currentUserId).catch(() => []);
  appState.notifications = notifs;

  listEl.innerHTML = notifs.length
    ? `<ul class="timeline-list">${notifs
        .map(
          n => `
          <li class="timeline-item">
            <div>
              <strong>${escapeHtml(n.title)}</strong>
              <div class="news-meta">${escapeHtml(n.message)}</div>
            </div>
            ${n.newsId ? `<button type="button" class="btn btn-sm btn-secondary" data-notif-news="${escapeHtml(n.newsId)}">Read</button>` : ""}
          </li>
        `
        )
        .join("")}</ul>`
    : `<p class="muted">No notifications yet.</p>`;

  for (const btn of listEl.querySelectorAll("[data-notif-news]")) {
    btn.addEventListener("click", () => {
      notificationsModal.close();
      onInspectNews(btn.dataset.notifNews);
    });
  }

  if (!notificationsModal.open) notificationsModal.showModal();
}

export function initAddArticleModal({ onCreated }) {
  const form = document.getElementById("addArticleForm");
  const titleInput = document.getElementById("articleTitleInput");
  const urlInput = document.getElementById("articleUrlInput");
  const titleError = document.getElementById("articleTitleError");
  const urlError = document.getElementById("articleUrlError");
  const submitBtn = document.getElementById("publishArticleSubmit");

  function validateTitle() {
    const val = titleInput.value.trim();
    if (val.length < 5) {
      titleInput.setAttribute("aria-invalid", "true");
      titleError.textContent = "Headline must be at least 5 characters.";
      return false;
    }
    titleInput.removeAttribute("aria-invalid");
    titleError.textContent = "";
    return true;
  }

  function validateUrl() {
    const val = urlInput.value.trim();
    if (!val) {
      urlInput.removeAttribute("aria-invalid");
      urlError.textContent = "";
      return true;
    }
    if (sanitizeHttpUrl(val) === "#") {
      urlInput.setAttribute("aria-invalid", "true");
      urlError.textContent = "Enter a valid URL starting with http:// or https://.";
      return false;
    }
    urlInput.removeAttribute("aria-invalid");
    urlError.textContent = "";
    return true;
  }

  titleInput.addEventListener("blur", validateTitle);
  titleInput.addEventListener("input", () => {
    if (titleInput.getAttribute("aria-invalid") === "true") validateTitle();
  });
  urlInput.addEventListener("blur", validateUrl);
  urlInput.addEventListener("input", () => {
    if (urlInput.getAttribute("aria-invalid") === "true") validateUrl();
  });

  document.getElementById("addArticleBtn").addEventListener("click", () => {
    form.reset();
    titleInput.removeAttribute("aria-invalid");
    urlInput.removeAttribute("aria-invalid");
    titleError.textContent = "";
    urlError.textContent = "";
    addArticleModal.showModal();
  });

  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (!validateTitle()) {
      titleInput.focus();
      return;
    }
    if (!validateUrl()) {
      urlInput.focus();
      return;
    }

    submitBtn.disabled = true;
    try {
      const formData = new FormData(form);
      const created = await api.createNews({
        title: String(formData.get("title") || "").trim(),
        description: String(formData.get("description") || "").trim(),
        source: String(formData.get("source") || "").trim() || "Community Desk",
        author: String(formData.get("author") || "").trim() || "Staff Reporter",
        url: String(formData.get("url") || "").trim() || "#"
      });
      addArticleModal.close();
      showToast(`Published under ${created.category}`, "success");
      await onCreated();
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      submitBtn.disabled = false;
    }
  });
}

export function initProfileModal({ onSaved }) {
  const form = document.getElementById("profileForm");
  const modalTitle = document.getElementById("profileModalTitle");
  const nameInput = document.getElementById("profileNameInput");
  const emailInput = document.getElementById("profileEmailInput");
  const customInput = document.getElementById("customInterestsInput");
  const blockedTopicsInput = document.getElementById("blockedTopicsInput");
  const langInput = document.getElementById("preferredLangInput");
  const goalInput = document.getElementById("dailyGoalInput");
  const stateInput = document.getElementById("profileStateInput");
  const cityInput = document.getElementById("profileCityInput");
  const nameError = document.getElementById("profileNameError");
  const emailError = document.getElementById("profileEmailError");
  const interestError = document.getElementById("profileInterestError");
  const submitBtn = document.getElementById("profileSubmitBtn");

  function openProfile(mode) {
    profileMode = mode;
    form.reset();
    nameError.textContent = "";
    emailError.textContent = "";
    interestError.textContent = "";
    nameInput.removeAttribute("aria-invalid");
    emailInput.removeAttribute("aria-invalid");

    const storedTheme = getStoredThemePreference();
    const themeRadio = form.querySelector(`input[name="themeChoice"][value="${storedTheme}"]`);
    if (themeRadio) themeRadio.checked = true;

    const checkboxes = [...form.querySelectorAll('input[name="interest"]')];
    const presetValues = new Set(checkboxes.map(cb => cb.value.toLowerCase()));
    const readingLangCheckboxes = [...form.querySelectorAll('input[name="readingLanguage"]')];

    if (mode === "edit" && appState.currentUser) {
      modalTitle.textContent = `Preferences: ${appState.currentUser.name}`;
      submitBtn.textContent = "Save Preferences";
      nameInput.value = appState.currentUser.name || "";
      emailInput.value = appState.currentUser.email || "";

      const userInterests = appState.currentUser.interests || [];
      const userSet = new Set(userInterests.map(x => x.toLowerCase()));
      const custom = [];

      for (const cb of checkboxes) cb.checked = userSet.has(cb.value.toLowerCase());
      for (const item of userInterests) {
        if (!presetValues.has(item.toLowerCase())) custom.push(item);
      }
      customInput.value = custom.join(", ");
      blockedTopicsInput.value = (appState.currentUser.preferences?.blockedTopics || []).join(", ");
      langInput.value = appState.currentUser.preferences?.preferredLanguage || "en";
      goalInput.value = String(appState.currentUser.preferences?.dailyGoalArticles || 3);
      const userReadingLangs = new Set(
        (appState.currentUser.preferences?.readingLanguages || []).map(l => String(l).toLowerCase())
      );
      for (const cb of readingLangCheckboxes) cb.checked = userReadingLangs.has(cb.value.toLowerCase());
      if (stateInput) stateInput.value = appState.currentUser.preferences?.location?.state || "";
      if (cityInput) cityInput.value = appState.currentUser.preferences?.location?.city || "";
    } else {
      modalTitle.textContent = "Create New Reader Profile";
      submitBtn.textContent = "Create Reader";
      for (const cb of checkboxes) cb.checked = cb.value === "Technology" || cb.value === "AI";
      for (const cb of readingLangCheckboxes) cb.checked = false;
    }

    profileModal.showModal();
  }

  document.getElementById("editProfileBtn").addEventListener("click", () => openProfile("edit"));
  document.getElementById("newUserBtn").addEventListener("click", () => openProfile("create"));

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const name = nameInput.value.trim();
    const email = emailInput.value.trim();

    if (name.length < 2) {
      nameInput.setAttribute("aria-invalid", "true");
      nameError.textContent = "Name must be at least 2 characters.";
      nameInput.focus();
      return;
    }
    nameInput.removeAttribute("aria-invalid");
    nameError.textContent = "";

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      emailInput.setAttribute("aria-invalid", "true");
      emailError.textContent = "Enter a valid email address.";
      emailInput.focus();
      return;
    }
    emailInput.removeAttribute("aria-invalid");
    emailError.textContent = "";

    const checked = [...form.querySelectorAll('input[name="interest"]:checked')].map(el => el.value);
    const custom = customInput.value.split(",").map(s => s.trim()).filter(Boolean);
    const interests = Array.from(new Set([...checked, ...custom]));

    if (interests.length === 0) {
      interestError.textContent = "Select or enter at least one interest topic.";
      return;
    }
    interestError.textContent = "";

    const blockedTopics = blockedTopicsInput.value.split(",").map(s => s.trim()).filter(Boolean);
    const readingLanguages = [...form.querySelectorAll('input[name="readingLanguage"]:checked')].map(el => el.value);
    const preferences = {
      blockedTopics,
      preferredLanguage: langInput.value || "en",
      readingLanguages,
      dailyGoalArticles: Math.max(1, Math.min(50, Number(goalInput.value) || 3)),
      location: {
        country: "India",
        state: stateInput ? stateInput.value.trim() : "",
        city: cityInput ? cityInput.value.trim() : ""
      }
    };

    const themeChoice = form.querySelector('input[name="themeChoice"]:checked')?.value || "system";
    applyThemePreference(themeChoice);

    submitBtn.disabled = true;
    try {
      let targetUserId = appState.currentUserId;
      if (profileMode === "edit" && appState.currentUserId) {
        await api.updateUser(appState.currentUserId, { name, email, interests, preferences });
        showToast("Reader preferences saved", "success");
      } else {
        const created = await api.createUser({ name, email, interests, preferences });
        targetUserId = created.userId;
        showToast(`Created reader ${created.name}`, "success");
      }
      profileModal.close();
      await onSaved(targetUserId);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      submitBtn.disabled = false;
    }
  });
}

export function initDeleteModal({ onDeleted }) {
  confirmDeleteModal.addEventListener("close", async () => {
    const choice = confirmDeleteModal.returnValue;
    confirmDeleteModal.returnValue = "";
    const targetId = pendingDeleteNewsId;
    pendingDeleteNewsId = null;

    if (choice !== "delete" || !targetId) return;

    try {
      await api.deleteNews(targetId);
      showToast("Article deleted", "success");
      await onDeleted();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

export function requestDeleteArticle(article) {
  if (!confirmDeleteModal || !article) return;
  pendingDeleteNewsId = article.newsId;
  document.getElementById("confirmDeleteMessage").textContent =
    `Delete "${article.title}" and its associated interaction records?`;
  confirmDeleteModal.showModal();
}

export function initModals(callbacks) {
  onDashboardRefresh = callbacks.onRefresh || null;
  setupLightDismissFallback();
  resetReturnValueOnClose();
  bindCloseButtons();
  initReaderControls();
  initAddArticleModal({ onCreated: callbacks.onRefresh });
  initProfileModal({ onSaved: callbacks.onUserChanged });
  initDeleteModal({ onDeleted: callbacks.onRefresh });

  document.getElementById("markNotifsReadBtn")?.addEventListener("click", async () => {
    if (!appState.currentUserId) return;
    await api.markNotificationsRead(appState.currentUserId);
    notificationsModal.close();
    showToast("All notifications marked read", "info");
    await callbacks.onRefresh();
  });
}
