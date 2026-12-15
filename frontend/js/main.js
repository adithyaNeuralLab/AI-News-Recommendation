import { api } from "./api.js";
import { escapeHtml } from "./sanitize.js";
import { appState, findArticleById } from "./state.js";
import { initThemeSync, toggleQuickTheme } from "./theme.js";
import { showToast } from "./toast.js";
import { initTtsPlayer, speakText } from "./tts.js";
import {
  getOfflineVault,
  initOfflineSupport,
  isSavedOffline,
  removeArticleOffline,
  saveArticleOffline
} from "./offline.js";
import { initRealtimeAlerts } from "./realtime.js";
import { initAssistant, renderArticleComments } from "./assistant.js";
import { initAuthModal } from "./authModal.js";
import { renderNewsGrid } from "./renderers/newsRenderer.js";
import {
  renderCategoryBars,
  renderHistoryTimeline,
  renderKeywordsCloud,
  renderPopularTable,
  renderPublisherStatsTable,
  renderUserActivity
} from "./renderers/analyticsRenderer.js";
import {
  renderAdminPanel,
  renderClusters,
  renderDigest,
  renderGamificationStrip,
  renderPublishers
} from "./renderers/ecosystemRenderer.js";
import {
  initModals,
  openArticleModal,
  openCompareModal,
  openNotificationsModal,
  requestDeleteArticle
} from "./modals.js";

const userSelect = document.getElementById("userSelect");
const syncStatus = document.getElementById("syncStatus");
const apiStatusPill = document.getElementById("apiStatusPill");
const abGroupPill = document.getElementById("abGroupPill");

function switchTab(tabName) {
  appState.activeTab = tabName;

  for (const tabBtn of document.querySelectorAll('[role="tab"]')) {
    const active = tabBtn.dataset.tab === tabName;
    tabBtn.classList.toggle("is-active", active);
    tabBtn.setAttribute("aria-selected", String(active));
    tabBtn.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  for (const panel of document.querySelectorAll('[role="tabpanel"]')) {
    panel.hidden = panel.id !== `panel-${tabName}`;
  }
}

function renderProfileHeader() {
  const user = appState.currentUser;
  if (!user) return;

  document.getElementById("main-heading").textContent =
    `Personalized Feed for ${user.name}`;
  document.getElementById("welcomeSubtitle").textContent =
    `${user.email} • Role: ${user.role || "reader"} • Reader ID: ${user.userId}`;

  abGroupPill.textContent = user.experimentGroup === "A"
    ? "Model A: Content-Based"
    : "Model B: Hybrid";

  const chipsEl = document.getElementById("interestChips");
  chipsEl.innerHTML = (user.interests || [])
    .map(topic => `<span class="chip">${escapeHtml(topic)}</span>`)
    .join("");

  renderGamificationStrip(document.getElementById("gamificationStrip"), user);
}

function buildBookmarkedArticles() {
  const seen = new Set();
  const list = [];
  for (const item of appState.interactions) {
    if (item.action !== "bookmark" || seen.has(item.newsId)) continue;
    seen.add(item.newsId);
    const fromCatalog = findArticleById(item.newsId);
    if (fromCatalog) {
      list.push(fromCatalog);
    } else if (item.articleTitle) {
      list.push({
        newsId: item.newsId,
        title: item.articleTitle,
        description: item.articleDescription || "",
        category: item.articleCategory || "General",
        source: item.articleSource || "Unknown",
        url: item.articleUrl || "#",
        keywords: item.articleKeywords || [],
        summaries: item.articleSummaries || {},
        credibility: item.articleCredibility,
        bias: item.articleBias,
        clusterId: item.articleClusterId,
        readingTimeMinutes: item.articleReadingTimeMinutes,
        sentiment: item.articleSentiment,
        emotion: item.articleEmotion,
        publishedAt: item.articlePublishedAt || item.timestamp
      });
    }
  }
  for (const offlineArt of getOfflineVault()) {
    if (!seen.has(offlineArt.newsId)) {
      seen.add(offlineArt.newsId);
      list.push(offlineArt);
    }
  }
  return list;
}

function renderSearchContextBanner() {
  const banner = document.getElementById("searchContextBanner");
  const textEl = document.getElementById("searchContextText");
  if (!banner || !textEl) return;

  if (appState.relatedContext) {
    const { sourceTitle, method, articles } = appState.relatedContext;
    const methodLabel = method === "embedding" ? "embedding similarity" : "token similarity";
    textEl.textContent = `More like "${sourceTitle}" — ${articles.length} related articles (${methodLabel})`;
    banner.hidden = false;
    return;
  }

  if (appState.semanticSearchMeta) {
    const { mode, query, count, model, fallback } = appState.semanticSearchMeta;
    const modeLabel = mode === "hybrid"
      ? "Hybrid search (60% semantic + 40% keyword)"
      : "Semantic vector search";
    const modelNote = model ? ` • ${model}${fallback ? " [offline fallback]" : ""}` : "";
    textEl.textContent = `${modeLabel} for "${query}" — ${count} matches${modelNote}`;
    banner.hidden = false;
    return;
  }

  banner.hidden = true;
  textEl.textContent = "";
}

function renderAllViews() {
  renderProfileHeader();
  renderSearchContextBanner();

  const bookmarkedArticles = buildBookmarkedArticles();
  const totalCatalogCount = appState.categories.reduce((sum, c) => sum + (c.totalNews || 0), 0);

  document.getElementById("totalNews").textContent = String(totalCatalogCount || appState.allNews.length);
  document.getElementById("totalCategories").textContent = String(appState.categories.length);
  document.getElementById("totalRecommendations").textContent = String(appState.recommendations.length);
  document.getElementById("totalBookmarks").textContent = String(bookmarkedArticles.length);
  document.getElementById("bookmarkBadge").textContent = String(bookmarkedArticles.length);

  const unreadNotifs = (appState.notifications || []).filter(n => !n.isRead).length;
  document.getElementById("notifBadge").textContent = String(unreadNotifs);

  renderNewsGrid(document.getElementById("recommendationsGrid"), appState.recommendations, {
    showScore: true,
    emptyMessage: "No unread recommendations match your current filter."
  });

  const exploreArticles = appState.relatedContext ? appState.relatedContext.articles : appState.allNews;
  renderNewsGrid(document.getElementById("exploreGrid"), exploreArticles, {
    showScore: false,
    allowDelete: !appState.relatedContext,
    emptyMessage: appState.relatedContext
      ? "No closely related articles were found for that story."
      : "No news articles matched your search query."
  });

  renderNewsGrid(document.getElementById("bookmarksGrid"), bookmarkedArticles, {
    showScore: false,
    emptyMessage: "No saved bookmarks or offline articles yet."
  });

  renderDigest(document.getElementById("digestContainer"), appState.digest);
  renderPublishers(document.getElementById("publishersList"), appState.publishers, appState.currentUserId);
  renderClusters(document.getElementById("clustersList"), appState.allNews);
  renderHistoryTimeline(document.getElementById("historyList"), appState.interactions);
  renderCategoryBars(document.getElementById("categoriesChart"), appState.categories);
  renderPopularTable(document.getElementById("popularList"), appState.popular);
  renderPublisherStatsTable(document.getElementById("publisherStats"), appState.publisherStats);
  renderKeywordsCloud(document.getElementById("keywordsCloud"), appState.keywords);
  renderUserActivity(document.getElementById("userAnalytics"), appState.userAnalytics);
}

async function loadUsers(preferredUserId = "") {
  const users = await api.getUsers();
  appState.users = users;

  userSelect.innerHTML = users
    .map(u => `<option value="${escapeHtml(u.userId)}">${escapeHtml(u.name)} (${escapeHtml(u.userId)})</option>`)
    .join("");

  if (preferredUserId && users.some(u => u.userId === preferredUserId)) {
    userSelect.value = preferredUserId;
  }
  appState.currentUserId = userSelect.value;
}

async function loadAdminTab() {
  const container = document.getElementById("adminContainer");
  if (!appState.currentUserId) return;
  try {
    const overview = await api.getAdminOverview(appState.currentUserId);
    appState.adminOverview = overview;
    renderAdminPanel(container, overview, "");
  } catch (err) {
    renderAdminPanel(container, null, err.message);
  }
}

async function loadDashboard() {
  const userId = userSelect.value;
  if (!userId) return;
  appState.currentUserId = userId;
  syncStatus.textContent = "Syncing...";

  try {
    const useSemanticEndpoint =
      appState.filters.semanticEnabled && appState.filters.searchKeyword.length >= 2;
    const semanticMode = appState.filters.exploreSort === "hybrid" ? "hybrid" : "semantic";

    const newsPromise = useSemanticEndpoint
      ? api.semanticSearch({
          q: appState.filters.searchKeyword,
          limit: 25,
          category: appState.filters.exploreCategory,
          publisher: appState.filters.explorePublisher,
          author: appState.filters.exploreAuthor,
          dateFrom: appState.filters.exploreDateFrom,
          mode: semanticMode
        })
      : api.getNews({
          category: appState.filters.exploreCategory,
          keyword: appState.filters.searchKeyword,
          publisher: appState.filters.explorePublisher,
          author: appState.filters.exploreAuthor,
          dateFrom: appState.filters.exploreDateFrom,
          sort: appState.filters.exploreSort,
          limit: 100
        });

    const [
      recData,
      newsPayload,
      interactions,
      categories,
      popular,
      keywords,
      publisherStats,
      userAnalytics,
      publishers,
      digest,
      notifications
    ] = await Promise.all([
      api.getRecommendations(userId, {
        category: appState.filters.recCategory,
        excludeRead: appState.filters.excludeRead,
        algorithm: appState.filters.abOverride,
        limit: 12
      }),
      newsPromise,
      api.getInteractions(userId),
      api.getCategoryAnalytics(),
      api.getPopularAnalytics(),
      api.getKeywordAnalytics(),
      api.getPublisherAnalytics(),
      api.getUserAnalytics(userId),
      api.getPublishers(),
      api.getDigest(userId),
      api.getNotifications(userId)
    ]);

    let newsData = newsPayload;
    if (useSemanticEndpoint) {
      newsData = Array.isArray(newsPayload?.results) ? newsPayload.results : [];
      appState.semanticSearchMeta = {
        mode: newsPayload.mode || semanticMode,
        query: appState.filters.searchKeyword,
        count: newsData.length,
        model: newsPayload.model || "",
        fallback: Boolean(newsPayload.fallback)
      };
    } else if (appState.filters.exploreSort === "hybrid" && appState.filters.searchKeyword) {
      appState.semanticSearchMeta = {
        mode: "hybrid",
        query: appState.filters.searchKeyword,
        count: Array.isArray(newsData) ? newsData.length : 0,
        model: "",
        fallback: false
      };
    } else {
      appState.semanticSearchMeta = null;
    }

    appState.currentUser = recData.user;
    appState.recommendations = recData.recommendations;
    appState.allNews = newsData;
    appState.interactions = interactions;
    appState.categories = categories;
    appState.popular = popular;
    appState.keywords = keywords;
    appState.publisherStats = publisherStats;
    appState.userAnalytics = userAnalytics;
    appState.publishers = publishers;
    appState.digest = digest;
    appState.notifications = notifications;

    apiStatusPill.textContent = "MongoDB Live";
    syncStatus.textContent = `Updated ${new Date().toLocaleTimeString()}`;
    renderAllViews();
    if (appState.activeTab === "admin") {
      await loadAdminTab();
    }
  } catch (error) {
    apiStatusPill.textContent = navigator.onLine ? "Connection Issue" : "Offline Vault";
    syncStatus.textContent = "Using offline cache";
    const vault = getOfflineVault();
    if (vault.length) {
      renderNewsGrid(document.getElementById("bookmarksGrid"), vault, { showScore: false });
    }
    showToast(error.message, "error");
  }
}

async function handleInteraction(newsId, action, toggle = false) {
  if (!appState.currentUserId) return;
  try {
    const result = await api.recordInteraction({
      userId: appState.currentUserId,
      newsId,
      action,
      toggle,
      durationSeconds: action === "read" ? 60 : 0
    });

    if (result.active === false) {
      showToast(`Removed ${action}`, "info");
    } else {
      showToast(`Article marked as ${action}`, "success");
    }
    await loadDashboard();
    const articleModal = document.getElementById("articleModal");
    if (articleModal?.open) {
      const refreshed = findArticleById(newsId);
      if (refreshed) openArticleModal(refreshed);
    }
  } catch (error) {
    showToast(error.message, "error");
  }
}

function wireEvents() {
  const tabList = document.querySelector('[role="tablist"]');
  tabList.addEventListener("click", async e => {
    const tab = e.target.closest('[role="tab"]');
    if (!tab) return;
    switchTab(tab.dataset.tab);
    if (tab.dataset.tab === "admin") {
      await loadAdminTab();
    }
  });

  tabList.addEventListener("keydown", e => {
    const tabs = [...tabList.querySelectorAll('[role="tab"]')];
    const currentIndex = tabs.indexOf(document.activeElement);
    if (currentIndex === -1) return;

    let nextIndex = -1;
    if (e.key === "ArrowRight") nextIndex = (currentIndex + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = tabs.length - 1;

    if (nextIndex !== -1) {
      e.preventDefault();
      tabs[nextIndex].focus();
      switchTab(tabs[nextIndex].dataset.tab);
    }
  });

  document.addEventListener("click", async e => {
    const actionEl = e.target.closest("[data-action]");
    if (!actionEl) return;

    const { action, newsId, interaction, toggle, clusterId, publisherId, feedback, commentId, reaction, userId, currentRole, decision } =
      actionEl.dataset;
    const article = newsId ? findArticleById(newsId) : null;

    if (action === "preview" && newsId) {
      const target = article || (await api.getNewsById(newsId).catch(() => null));
      if (target) openArticleModal(target);
      return;
    }
    if (action === "more-like-this" && newsId) {
      try {
        const res = await api.getRelatedNews(newsId, 6);
        appState.relatedContext = {
          sourceNewsId: newsId,
          sourceTitle: res.sourceTitle || article?.title || newsId,
          method: res.method || "embedding",
          articles: Array.isArray(res.related) ? res.related : []
        };
        switchTab("explore");
        renderAllViews();
        showToast(`Found ${appState.relatedContext.articles.length} similar articles`, "info");
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "listen" && article) {
      speakText(article.title, article.summaries?.medium || article.description, appState.currentUser?.preferences?.preferredLanguage || "en");
      return;
    }
    if (action === "interact" && newsId && interaction) {
      await handleInteraction(newsId, interaction, toggle === "true");
      return;
    }
    if (action === "offline-toggle" && article) {
      if (isSavedOffline(article.newsId)) {
        removeArticleOffline(article.newsId);
        showToast("Removed from offline vault", "info");
      } else {
        saveArticleOffline(article);
        showToast("Saved for offline reading", "success");
      }
      renderAllViews();
      return;
    }
    if (action === "compare-cluster") {
      await openCompareModal(clusterId || "");
      return;
    }
    if (action === "feedback" && newsId && feedback) {
      await api.submitFeedback({ userId: appState.currentUserId, newsId, feedbackType: feedback });
      showToast("Recommendation feedback applied", "success");
      await loadDashboard();
      return;
    }
    if (action === "follow-publisher" && publisherId) {
      const res = await api.toggleFollowPublisher(publisherId, appState.currentUserId);
      showToast(res.following ? `Followed ${res.publisherName}` : `Unfollowed ${res.publisherName}`, "info");
      await loadDashboard();
      return;
    }
    if (action === "react-comment" && commentId && reaction) {
      await api.reactComment(commentId, reaction);
      await renderArticleComments(newsId);
      return;
    }
    if (action === "report-comment" && commentId) {
      await api.reportComment(commentId, "Flagged by reader");
      showToast("Comment reported for moderation", "info");
      return;
    }
    if (action === "cycle-role" && userId) {
      const order = ["reader", "editor", "admin"];
      const nextRole = order[(order.indexOf(currentRole || "reader") + 1) % order.length];
      await api.updateUserRole(userId, nextRole, appState.currentUserId);
      showToast(`Updated ${userId} role to ${nextRole}`, "success");
      await loadAdminTab();
      return;
    }
    if (action === "moderate-comment" && commentId && decision) {
      await api.moderateReport({ targetType: "comment", targetId: commentId, decision }, appState.currentUserId);
      showToast(`Moderation decision (${decision}) applied`, "success");
      await loadAdminTab();
      return;
    }
    if (action === "delete" && article) {
      requestDeleteArticle(article);
    }
  });

  userSelect.addEventListener("change", loadDashboard);
  document.getElementById("refreshBtn").addEventListener("click", loadDashboard);

  document.getElementById("themeToggleBtn").addEventListener("click", () => {
    const next = toggleQuickTheme();
    showToast(`Theme set to ${next}`, "info");
  });

  document.getElementById("notificationsBtn").addEventListener("click", () => {
    openNotificationsModal({
      onInspectNews: async id => {
        const art = findArticleById(id) || (await api.getNewsById(id).catch(() => null));
        if (art) openArticleModal(art);
      }
    });
  });

  document.getElementById("syncNowBtn").addEventListener("click", async () => {
    if (!appState.currentUserId) return;
    try {
      const vaultIds = getOfflineVault().map(a => a.newsId);
      await api.pushSyncSnapshot(appState.currentUserId, vaultIds);
      const snap = await api.getSyncSnapshot(appState.currentUserId);
      showToast(`Synced ${snap.bookmarkNewsIds.length} bookmarks across devices`, "success");
      await loadDashboard();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("morningDigestBtn").addEventListener("click", async () => {
    appState.digest = await api.getDigest(appState.currentUserId, "morning");
    renderDigest(document.getElementById("digestContainer"), appState.digest);
  });

  document.getElementById("eveningDigestBtn").addEventListener("click", async () => {
    appState.digest = await api.getDigest(appState.currentUserId, "evening");
    renderDigest(document.getElementById("digestContainer"), appState.digest);
  });

  document.getElementById("listenDigestBtn").addEventListener("click", () => {
    if (!appState.digest?.items?.length) return;
    const text = appState.digest.items.map(i => `${i.rank}. ${i.title}. ${i.summaryShort}`).join(" ");
    speakText(appState.digest.greeting, text, appState.currentUser?.preferences?.preferredLanguage || "en");
  });

  document.getElementById("syncRssBtn").addEventListener("click", async () => {
    const btn = document.getElementById("syncRssBtn");
    btn.disabled = true;
    try {
      const res = await api.syncRssFeeds();
      showToast(`RSS synced: ${res.inserted} new articles from ${res.publishersChecked} feeds`, "success");
      await loadDashboard();
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("compareSelectedBtn").addEventListener("click", () => {
    openCompareModal("CL-AI-ENTERPRISE");
  });

  document.getElementById("liveBtn").addEventListener("click", async () => {
    const btn = document.getElementById("liveBtn");
    btn.disabled = true;
    try {
      const result = await api.fetchLiveNews();
      showToast(`Imported ${result.inserted} live articles`, "success");
      await loadDashboard();
    } catch (error) {
      showToast(error.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("recCategoryFilter").addEventListener("change", e => {
    appState.filters.recCategory = e.target.value;
    loadDashboard();
  });

  document.getElementById("abOverrideSelect").addEventListener("change", e => {
    appState.filters.abOverride = e.target.value;
    loadDashboard();
  });

  document.getElementById("excludeReadToggle").addEventListener("change", e => {
    appState.filters.excludeRead = e.target.checked;
    loadDashboard();
  });

  const searchForm = document.getElementById("exploreSearchForm");
  const semanticToggle = document.getElementById("semanticSearchToggle");

  semanticToggle.addEventListener("change", e => {
    appState.filters.semanticEnabled = e.target.checked;
    appState.relatedContext = null;
    appState.filters.searchKeyword = document.getElementById("searchInput").value.trim();
    if (appState.filters.searchKeyword.length >= 2) {
      loadDashboard();
    } else {
      renderSearchContextBanner();
    }
  });

  searchForm.addEventListener("submit", e => {
    e.preventDefault();
    appState.relatedContext = null;
    appState.filters.searchKeyword = document.getElementById("searchInput").value.trim();
    appState.filters.semanticEnabled = semanticToggle.checked;
    appState.filters.exploreCategory = document.getElementById("exploreCategoryFilter").value;
    appState.filters.explorePublisher = document.getElementById("explorePublisherFilter").value.trim();
    appState.filters.exploreAuthor = document.getElementById("exploreAuthorFilter").value.trim();
    appState.filters.exploreDateFrom = document.getElementById("exploreDateFrom").value;
    appState.filters.exploreSort = document.getElementById("exploreSortSelect").value;
    loadDashboard();
  });

  const resetExploreView = () => {
    searchForm.reset();
    appState.relatedContext = null;
    appState.semanticSearchMeta = null;
    appState.filters.searchKeyword = "";
    appState.filters.semanticEnabled = false;
    appState.filters.exploreCategory = "All";
    appState.filters.explorePublisher = "";
    appState.filters.exploreAuthor = "";
    appState.filters.exploreDateFrom = "";
    appState.filters.exploreSort = "newest";
    loadDashboard();
  };

  document.getElementById("clearSearchBtn").addEventListener("click", resetExploreView);
  document.getElementById("clearSearchContextBtn")?.addEventListener("click", resetExploreView);

  document.getElementById("runBackupBtn").addEventListener("click", async () => {
    try {
      const res = await api.runBackup(appState.currentUserId);
      showToast(`Backup saved (${res.counts.news} articles)`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("refreshAdminBtn").addEventListener("click", loadAdminTab);

  document.addEventListener("keydown", e => {
    if (e.key === "/" && !e.target.matches("input, textarea, select") && !document.querySelector("dialog[open]")) {
      e.preventDefault();
      switchTab("explore");
      document.getElementById("searchInput").focus();
    }
  });
}

async function init() {
  initThemeSync();
  initTtsPlayer();
  initOfflineSupport();
  initAssistant();
  wireEvents();
  initModals({
    onRefresh: loadDashboard,
    onUserChanged: async userId => {
      await loadUsers(userId);
      await loadDashboard();
    }
  });
  initAuthModal({
    onAuthChanged: async userId => {
      await loadUsers(userId);
      await loadDashboard();
    }
  });
  initRealtimeAlerts({
    onBreakingNews: async (newsId, shouldOpen) => {
      await loadDashboard();
      if (shouldOpen && newsId) {
        const art = findArticleById(newsId) || (await api.getNewsById(newsId).catch(() => null));
        if (art) openArticleModal(art);
      }
    }
  });

  try {
    await loadUsers();
    await loadDashboard();
  } catch (error) {
    showToast(error.message, "error");
  }
}

init();
