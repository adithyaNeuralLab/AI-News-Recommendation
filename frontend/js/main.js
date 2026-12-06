import { api } from "./api.js";
import { escapeHtml } from "./sanitize.js";
import {
  appState,
  findArticleById
} from "./state.js";
import { initThemeSync, toggleQuickTheme } from "./theme.js";
import { showToast } from "./toast.js";
import { renderNewsGrid } from "./renderers/newsRenderer.js";
import {
  renderCategoryBars,
  renderHistoryTimeline,
  renderKeywordsCloud,
  renderPopularTable,
  renderUserActivity
} from "./renderers/analyticsRenderer.js";
import {
  initModals,
  openArticleModal,
  requestDeleteArticle
} from "./modals.js";

const userSelect = document.getElementById("userSelect");
const syncStatus = document.getElementById("syncStatus");
const apiStatusPill = document.getElementById("apiStatusPill");

function switchTab(tabName) {
  appState.activeTab = tabName;

  for (const tabBtn of document.querySelectorAll('[role="tab"]')) {
    const active = tabBtn.dataset.tab === tabName;
    tabBtn.classList.toggle("is-active", active);
    tabBtn.setAttribute("aria-selected", String(active));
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
    `${user.email} • Reader ID: ${user.userId}`;

  const chipsEl = document.getElementById("interestChips");
  chipsEl.innerHTML = (user.interests || [])
    .map(topic => `<span class="chip">${escapeHtml(topic)}</span>`)
    .join("");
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
        publishedAt: item.articlePublishedAt || item.timestamp
      });
    }
  }
  return list;
}

function renderAllViews() {
  renderProfileHeader();

  const bookmarkedArticles = buildBookmarkedArticles();
  const totalCatalogCount = appState.categories.reduce((sum, c) => sum + (c.totalNews || 0), 0);

  document.getElementById("totalNews").textContent = String(totalCatalogCount || appState.allNews.length);
  document.getElementById("totalCategories").textContent = String(appState.categories.length);
  document.getElementById("totalRecommendations").textContent = String(appState.recommendations.length);
  document.getElementById("totalBookmarks").textContent = String(bookmarkedArticles.length);
  document.getElementById("bookmarkBadge").textContent = String(bookmarkedArticles.length);

  renderNewsGrid(document.getElementById("recommendationsGrid"), appState.recommendations, {
    showScore: true,
    emptyMessage: "No unread recommendations match your current filter."
  });

  renderNewsGrid(document.getElementById("exploreGrid"), appState.allNews, {
    showScore: false,
    allowDelete: true,
    emptyMessage: "No news articles matched your search query."
  });

  renderNewsGrid(document.getElementById("bookmarksGrid"), bookmarkedArticles, {
    showScore: false,
    emptyMessage: "You haven't bookmarked any articles yet. Click Save on any story."
  });

  renderHistoryTimeline(document.getElementById("historyList"), appState.interactions);
  renderCategoryBars(document.getElementById("categoriesChart"), appState.categories);
  renderPopularTable(document.getElementById("popularList"), appState.popular);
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

async function loadDashboard() {
  const userId = userSelect.value;
  if (!userId) return;
  appState.currentUserId = userId;
  syncStatus.textContent = "Syncing...";

  try {
    const [recData, newsData, interactions, categories, popular, keywords, userAnalytics] =
      await Promise.all([
        api.getRecommendations(userId, {
          category: appState.filters.recCategory,
          excludeRead: appState.filters.excludeRead,
          limit: 12
        }),
        api.getNews({
          category: appState.filters.exploreCategory,
          keyword: appState.filters.searchKeyword,
          sort: appState.filters.exploreSort,
          limit: 100
        }),
        api.getInteractions(userId),
        api.getCategoryAnalytics(),
        api.getPopularAnalytics(),
        api.getKeywordAnalytics(),
        api.getUserAnalytics(userId)
      ]);

    appState.currentUser = recData.user;
    appState.recommendations = recData.recommendations;
    appState.allNews = newsData;
    appState.interactions = interactions;
    appState.categories = categories;
    appState.popular = popular;
    appState.keywords = keywords;
    appState.userAnalytics = userAnalytics;

    apiStatusPill.textContent = "MongoDB Live";
    syncStatus.textContent = `Updated ${new Date().toLocaleTimeString()}`;
    renderAllViews();
  } catch (error) {
    apiStatusPill.textContent = "Connection Issue";
    syncStatus.textContent = "Sync failed";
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
      toggle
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

async function handleShare(article) {
  await handleInteraction(article.newsId, "share", false);
  const shareText = `${article.title} (${article.source})`;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(article.url && article.url !== "#" ? article.url : shareText);
      showToast("Article link copied to clipboard", "success");
    } catch {
      // Clipboard blocked; share interaction still recorded
    }
  }
}

function wireEvents() {
  const tabList = document.querySelector('[role="tablist"]');
  tabList.addEventListener("click", e => {
    const tab = e.target.closest('[role="tab"]');
    if (tab) switchTab(tab.dataset.tab);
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

    const { action, newsId, interaction, toggle } = actionEl.dataset;
    const article = findArticleById(newsId);

    if (action === "preview" && article) {
      openArticleModal(article);
      return;
    }
    if (action === "interact" && newsId && interaction) {
      await handleInteraction(newsId, interaction, toggle === "true");
      return;
    }
    if (action === "share" && article) {
      await handleShare(article);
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

  document.getElementById("liveBtn").addEventListener("click", async () => {
    const btn = document.getElementById("liveBtn");
    btn.disabled = true;
    syncStatus.textContent = "Fetching live headlines...";
    try {
      const result = await api.fetchLiveNews();
      showToast(`Imported ${result.inserted} new live articles`, "success");
      await loadDashboard();
    } catch (error) {
      showToast(error.message, "error");
      syncStatus.textContent = "Ready";
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("recCategoryFilter").addEventListener("change", e => {
    appState.filters.recCategory = e.target.value;
    loadDashboard();
  });

  document.getElementById("excludeReadToggle").addEventListener("change", e => {
    appState.filters.excludeRead = e.target.checked;
    loadDashboard();
  });

  const searchForm = document.getElementById("exploreSearchForm");
  searchForm.addEventListener("submit", e => {
    e.preventDefault();
    appState.filters.searchKeyword = document.getElementById("searchInput").value.trim();
    appState.filters.exploreCategory = document.getElementById("exploreCategoryFilter").value;
    appState.filters.exploreSort = document.getElementById("exploreSortSelect").value;
    loadDashboard();
  });

  document.getElementById("exploreCategoryFilter").addEventListener("change", e => {
    appState.filters.exploreCategory = e.target.value;
    loadDashboard();
  });

  document.getElementById("exploreSortSelect").addEventListener("change", e => {
    appState.filters.exploreSort = e.target.value;
    loadDashboard();
  });

  document.getElementById("clearSearchBtn").addEventListener("click", () => {
    searchForm.reset();
    appState.filters.searchKeyword = "";
    appState.filters.exploreCategory = "All";
    appState.filters.exploreSort = "newest";
    loadDashboard();
  });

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
  wireEvents();
  initModals({
    onRefresh: loadDashboard,
    onUserChanged: async userId => {
      await loadUsers(userId);
      await loadDashboard();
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
