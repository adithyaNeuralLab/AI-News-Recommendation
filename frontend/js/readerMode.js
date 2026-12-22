import { api } from "./api.js";
import { escapeHtml, formatDate, sanitizeHttpUrl } from "./sanitize.js";
import { appState } from "./state.js";
import { showToast } from "./toast.js";
import {
  getOfflineAnnotations,
  removeOfflineAnnotation,
  replaceOfflineAnnotations,
  saveOfflineAnnotation
} from "./offline.js";
import { openShareCardModal } from "./shareCard.js";
import { trackArticleClose, trackArticleOpen } from "./implicitTracker.js";

const READER_PREFS_KEY = "ai_newshub_reader_prefs";
const DEFAULT_READER_PREFS = {
  theme: "light",
  font: "serif",
  size: "md",
  leading: "comfortable",
  width: "medium"
};

let activeArticle = null;
let activeParagraphs = [];
let activeAnnotations = [];
let pendingSelection = { quote: "", startOffset: 0, endOffset: 0, paragraphIndex: 0 };

function loadReaderPrefs() {
  try {
    const raw = localStorage.getItem(READER_PREFS_KEY);
    return { ...DEFAULT_READER_PREFS, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return { ...DEFAULT_READER_PREFS };
  }
}

function saveReaderPrefs(prefs) {
  try {
    localStorage.setItem(READER_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage restriction
  }
}

function applyReaderPrefs(modal, prefs) {
  if (!modal) return;
  modal.dataset.readerTheme = prefs.theme;
  modal.dataset.readerFont = prefs.font;
  modal.dataset.readerSize = prefs.size;
  modal.dataset.readerLeading = prefs.leading;
  modal.dataset.readerWidth = prefs.width;

  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
  };
  setVal("readerThemeSelect", prefs.theme);
  setVal("readerFontSelect", prefs.font);
  setVal("readerSizeSelect", prefs.size);
  setVal("readerLeadingSelect", prefs.leading);
  setVal("readerWidthSelect", prefs.width);
}

function highlightParagraphHtml(paragraphText, annotations) {
  let html = escapeHtml(paragraphText);
  for (const ann of annotations) {
    if (!ann.quote) continue;
    const escapedQuote = escapeHtml(ann.quote);
    if (html.includes(escapedQuote)) {
      const safeColor = escapeHtml(ann.color || "yellow");
      const titleAttr = ann.note ? ` title="${escapeHtml(ann.note)}"` : "";
      html = html.replace(
        escapedQuote,
        `<mark class="reader-mark" data-color="${safeColor}"${titleAttr}>${escapedQuote}</mark>`
      );
    }
  }
  return html;
}

function renderReaderParagraphs() {
  const bodyEl = document.getElementById("readerBody");
  if (!bodyEl) return;
  bodyEl.innerHTML = activeParagraphs
    .map(
      (p, idx) =>
        `<p class="reader-paragraph" data-para-idx="${idx}">${highlightParagraphHtml(p, activeAnnotations)}</p>`
    )
    .join("");
}

function renderAnnotationsList() {
  const listEl = document.getElementById("readerAnnotationsList");
  const countEl = document.getElementById("readerAnnotationsCount");
  if (countEl) countEl.textContent = String(activeAnnotations.length);
  if (!listEl) return;

  if (!activeAnnotations.length) {
    listEl.innerHTML = `<p class="muted">Select any sentence above to save a color highlight and attach a note.</p>`;
    return;
  }

  listEl.innerHTML = `
    <ul class="timeline-list">
      ${activeAnnotations
        .map(
          ann => `
          <li class="timeline-item annotation-card" data-color="${escapeHtml(ann.color || "yellow")}">
            <div>
              <blockquote class="annotation-quote">"${escapeHtml(ann.quote)}"</blockquote>
              ${ann.note ? `<p class="annotation-note">${escapeHtml(ann.note)}</p>` : ""}
              <div class="news-meta">Color: ${escapeHtml(ann.color || "yellow")} &bull; ${escapeHtml(formatDate(ann.createdAt || new Date()))}</div>
            </div>
            <button type="button" class="btn btn-sm btn-danger" data-delete-annotation="${escapeHtml(ann.annotationId)}">Delete</button>
          </li>
        `
        )
        .join("")}
    </ul>
  `;

  for (const btn of listEl.querySelectorAll("[data-delete-annotation]")) {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.deleteAnnotation;
      try {
        await api.deleteAnnotation(id, appState.currentUserId);
      } catch {
        // Remove locally even when offline
      }
      removeOfflineAnnotation(id);
      activeAnnotations = activeAnnotations.filter(a => a.annotationId !== id);
      renderReaderParagraphs();
      renderAnnotationsList();
      showToast("Highlight deleted", "info");
    });
  }
}

async function loadArticleAnnotations(newsId) {
  const userId = appState.currentUserId;
  if (!userId || !newsId) {
    activeAnnotations = [];
    renderAnnotationsList();
    return;
  }

  try {
    const serverList = await api.listAnnotations(userId, newsId);
    activeAnnotations = Array.isArray(serverList) ? serverList : [];
    replaceOfflineAnnotations(userId, newsId, activeAnnotations);
  } catch {
    activeAnnotations = getOfflineAnnotations(userId, newsId);
  }
  renderReaderParagraphs();
  renderAnnotationsList();
}

/**
 * Open distraction-free Reader Mode for an article, fetching cached/extracted News.fullText.
 */
export async function openReaderMode(article) {
  const modal = document.getElementById("readerModeModal");
  const titleEl = document.getElementById("readerArticleTitle");
  const metaEl = document.getElementById("readerArticleMeta");
  const leadImgEl = document.getElementById("readerLeadImage");
  const bodyEl = document.getElementById("readerBody");
  const progressBar = document.getElementById("readerProgressBar");
  const exportMdLink = document.getElementById("exportHighlightsMdLink");
  const exportPdfLink = document.getElementById("exportHighlightsPdfLink");

  if (!modal || !article) return;
  activeArticle = article;
  pendingSelection = { quote: "", startOffset: 0, endOffset: 0, paragraphIndex: 0 };

  const prefs = loadReaderPrefs();
  applyReaderPrefs(modal, prefs);

  titleEl.textContent = article.title;
  metaEl.textContent = "Extracting clean full text...";
  bodyEl.innerHTML = `<p class="muted">Loading distraction-free reader view...</p>`;
  if (leadImgEl) {
    leadImgEl.hidden = true;
    leadImgEl.removeAttribute("src");
  }
  if (progressBar) progressBar.value = 0;

  if (exportMdLink && appState.currentUserId) {
    exportMdLink.href = `/api/v1/annotations/${encodeURIComponent(appState.currentUserId)}/export?format=md`;
  }
  if (exportPdfLink && appState.currentUserId) {
    exportPdfLink.href = `/api/v1/annotations/${encodeURIComponent(appState.currentUserId)}/export?format=pdf`;
  }

  if (!modal.open) modal.showModal();
  const scrollWrap = document.getElementById("readerScrollContainer");
  if (scrollWrap) scrollWrap.scrollTop = 0;
  trackArticleOpen(article.newsId);

  try {
    const res = await api.getArticleFullText(article.newsId);
    const ft = res.fullText || {};
    activeParagraphs =
      Array.isArray(ft.paragraphs) && ft.paragraphs.length
        ? ft.paragraphs
        : [article.content || article.summaries?.detailed || article.description || article.title];

    const mins = ft.readingTimeMinutes || article.readingTimeMinutes || 1;
    metaEl.textContent = `${article.source || "Unknown"} • ${ft.byline || article.author || "Staff Reporter"} • ${mins} min read • ${ft.wordCount || 0} words (${res.cached ? "cached" : ft.extractor || "extracted"})`;

    const safeImg = sanitizeHttpUrl(ft.leadImage || article.imageUrl || "");
    if (leadImgEl && safeImg !== "#") {
      leadImgEl.src = safeImg;
      leadImgEl.alt = article.title;
      leadImgEl.hidden = false;
    }
  } catch {
    activeParagraphs = [
      article.content || article.summaries?.detailed || article.description || article.title
    ];
    metaEl.textContent = `${article.source || "Unknown"} • ${article.readingTimeMinutes || 1} min read (offline view)`;
  }

  await loadArticleAnnotations(article.newsId);
}

export function initReaderMode() {
  const modal = document.getElementById("readerModeModal");
  const scrollWrap = document.getElementById("readerScrollContainer");
  const progressBar = document.getElementById("readerProgressBar");
  const bodyEl = document.getElementById("readerBody");
  const quoteInput = document.getElementById("highlightQuoteInput");
  const noteInput = document.getElementById("highlightNoteInput");
  const colorSelect = document.getElementById("highlightColorSelect");
  const highlightForm = document.getElementById("highlightForm");

  if (!modal) return;

  // Reading progress bar on scroll
  scrollWrap?.addEventListener(
    "scroll",
    () => {
      if (!progressBar) return;
      const maxScroll = Math.max(1, scrollWrap.scrollHeight - scrollWrap.clientHeight);
      const pct = Math.min(100, Math.max(0, Math.round((scrollWrap.scrollTop / maxScroll) * 100)));
      progressBar.value = pct;
    },
    { passive: true }
  );

  modal.addEventListener("close", () => {
    trackArticleClose();
  });

  // Typography & theme controls
  const bindPref = (selectId, prop) => {
    document.getElementById(selectId)?.addEventListener("change", e => {
      const prefs = loadReaderPrefs();
      prefs[prop] = e.target.value;
      saveReaderPrefs(prefs);
      applyReaderPrefs(modal, prefs);
    });
  };
  bindPref("readerThemeSelect", "theme");
  bindPref("readerFontSelect", "font");
  bindPref("readerSizeSelect", "size");
  bindPref("readerLeadingSelect", "leading");
  bindPref("readerWidthSelect", "width");

  // Capture text selection inside reader body
  const captureSelection = () => {
    const sel = window.getSelection?.();
    const text = sel ? sel.toString().trim() : "";
    if (!text || text.length < 2 || !bodyEl?.contains(sel.anchorNode)) return;
    const paraEl = sel.anchorNode?.parentElement?.closest?.("[data-para-idx]");
    const paragraphIndex = paraEl ? Number(paraEl.dataset.paraIdx) || 0 : 0;
    const startOffset = Math.min(sel.anchorOffset || 0, sel.focusOffset || 0);
    const endOffset = Math.max(sel.anchorOffset || 0, sel.focusOffset || text.length);

    pendingSelection = {
      quote: text.slice(0, 1000),
      startOffset,
      endOffset,
      paragraphIndex
    };
    if (quoteInput) quoteInput.value = pendingSelection.quote;
  };

  bodyEl?.addEventListener("mouseup", captureSelection);
  bodyEl?.addEventListener("keyup", captureSelection);

  document.getElementById("readerShareCardBtn")?.addEventListener("click", () => {
    if (activeArticle) openShareCardModal(activeArticle);
  });

  highlightForm?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!activeArticle || !appState.currentUserId) return;
    const quote = (quoteInput?.value || pendingSelection.quote || "").trim();
    const note = (noteInput?.value || "").trim();
    const color = colorSelect?.value || "yellow";

    if (quote.length < 2) {
      showToast("Select text in the article or enter a quote to highlight", "error");
      return;
    }

    const payload = {
      userId: appState.currentUserId,
      newsId: activeArticle.newsId,
      quote,
      note,
      color,
      range: {
        startOffset: pendingSelection.startOffset,
        endOffset: pendingSelection.endOffset || quote.length,
        paragraphIndex: pendingSelection.paragraphIndex
      }
    };

    try {
      const saved = await api.createAnnotation(payload);
      activeAnnotations.unshift(saved);
      saveOfflineAnnotation(saved);
      showToast("Highlight & note saved", "success");
    } catch {
      const offlineAnn = {
        ...payload,
        annotationId: `OFFANN${Date.now()}`,
        createdAt: new Date().toISOString()
      };
      activeAnnotations.unshift(offlineAnn);
      saveOfflineAnnotation(offlineAnn);
      showToast("Saved highlight offline (will sync when back online)", "info");
    }

    if (quoteInput) quoteInput.value = "";
    if (noteInput) noteInput.value = "";
    pendingSelection = { quote: "", startOffset: 0, endOffset: 0, paragraphIndex: 0 };
    renderReaderParagraphs();
    renderAnnotationsList();
  });
}
