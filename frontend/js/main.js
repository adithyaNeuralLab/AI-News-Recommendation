import { api } from "./api.js";
import { escapeHtml } from "./sanitize.js";
import { appState, findArticleById } from "./state.js";
import {
  initThemeSync,
  isDyslexiaFontEnabled,
  isHighContrastEnabled,
  setDyslexiaFont,
  setHighContrast,
  toggleQuickTheme
} from "./theme.js";
import { showToast } from "./toast.js";
import { initTtsPlayer, speakQueue, speakText } from "./tts.js";
import { initI18n } from "./i18n.js";
import { initVoiceSearch } from "./voice.js";
import { initImplicitTracker, trackTtsListen } from "./implicitTracker.js";
import {
  getOfflineAnnotations,
  getOfflineVault,
  initOfflineSupport,
  isSavedOffline,
  removeArticleOffline,
  saveArticleOffline
} from "./offline.js";
import { initPwaInstallPrompt, queueOfflineAction } from "./pwa.js";
import {
  initDialogFocusRestore,
  initKeyboardShortcuts
} from "./keyboard.js";
import {
  initCardSwipeGestures,
  initInfiniteScroll,
  initPullToRefresh,
  renderSkeletonCards
} from "./mobileUx.js";
import { initRealtimeAlerts } from "./realtime.js";
import { initFeatureFlags } from "./featureFlags.js";
import { initAssistant, renderArticleComments } from "./assistant.js";
import { initAuthModal } from "./authModal.js";
import { renderNewsGrid } from "./renderers/newsRenderer.js";
import {
  initModals,
  openArticleModal,
  openCompareModal,
  openEntityModal,
  requestDeleteArticle
} from "./modals.js";

// Lazy-loaded heavy modules via dynamic import() to keep initial JS bundle under performance budget
const lazy = {
  analytics: null,
  ecosystem: null,
  notifications: null,
  onboarding: null,
  readerMode: null,
  shareCard: null,
  collections: null
};

async function getAnalyticsRenderer() {
  if (!lazy.analytics) lazy.analytics = await import("./renderers/analyticsRenderer.js");
  return lazy.analytics;
}

async function getEcosystemRenderer() {
  if (!lazy.ecosystem) lazy.ecosystem = await import("./renderers/ecosystemRenderer.js");
  return lazy.ecosystem;
}

async function getNotificationsModule() {
  if (!lazy.notifications) lazy.notifications = await import("./notifications.js");
  return lazy.notifications;
}

async function getOnboardingModule() {
  if (!lazy.onboarding) lazy.onboarding = await import("./onboarding.js");
  return lazy.onboarding;
}

async function getReaderModeModule() {
  if (!lazy.readerMode) {
    lazy.readerMode = await import("./readerMode.js");
    lazy.readerMode.initReaderMode();
  }
  return lazy.readerMode;
}

async function getShareCardModule() {
  if (!lazy.shareCard) {
    lazy.shareCard = await import("./shareCard.js");
    lazy.shareCard.initShareCardModal();
  }
  return lazy.shareCard;
}

async function getCollectionsModule() {
  if (!lazy.collections) {
    lazy.collections = await import("./collections.js");
    lazy.collections.initCollectionsForm();
  }
  return lazy.collections;
}

let exploreVisibleCount = 10;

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

  for (const mBtn of document.querySelectorAll("[data-mobile-tab]")) {
    const active = mBtn.dataset.mobileTab === tabName;
    mBtn.classList.toggle("is-active", active);
    if (active) mBtn.setAttribute("aria-current", "page");
    else mBtn.removeAttribute("aria-current");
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
    : user.experimentGroup === "C"
      ? "Model C: Embedding + MMR"
      : "Model B: Hybrid";

  const obBanner = document.getElementById("onboardingPromptBanner");
  if (obBanner) {
    obBanner.hidden = Boolean(user.onboarding?.completed);
  }

  const slider = document.getElementById("exploreSlider");
  const sliderLabel = document.getElementById("exploreSliderLabel");
  const ew = Math.round(Number(appState.filters.exploreWeight ?? user.preferences?.explorationWeight ?? 0.3) * 100);
  if (slider) slider.value = String(ew);
  if (sliderLabel) {
    const modeTag = ew <= 25 ? "Familiar" : ew >= 70 ? "Explore" : "Balanced";
    sliderLabel.textContent = `${ew}% · ${modeTag}`;
  }

  const chipsEl = document.getElementById("interestChips");
  chipsEl.innerHTML = (user.interests || [])
    .map(topic => `<span class="chip">${escapeHtml(topic)}</span>`)
    .join("");

  getEcosystemRenderer().then(mod => {
    mod.renderGamificationStrip(document.getElementById("gamificationStrip"), user);
  });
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

function renderTrendingTicker() {
  const container = document.getElementById("trendingTickerItems");
  if (!container) return;
  const t = appState.trending;
  if (!t || (!t.trendingEntities?.length && !t.trendingTopics?.length)) {
    container.innerHTML = `<span class="muted">No trending signals in this window yet.</span>`;
    return;
  }

  const entityChips = (t.trendingEntities || []).slice(0, 6).map(ent => {
    const arrow = ent.trend === "rising" ? "↑" : ent.trend === "cooling" ? "↓" : "•";
    return `<button type="button" class="chip entity-chip" data-entity-type="${escapeHtml(ent.type)}" data-action="open-entity" data-entity-name="${escapeHtml(ent.name)}" title="Velocity ${escapeHtml(ent.velocity)}x (${escapeHtml(ent.mentions)} mentions)">${escapeHtml(arrow)} ${escapeHtml(ent.name)}</button>`;
  });

  const topicChips = (t.trendingTopics || []).slice(0, 5).map(top => {
    const arrow = top.trend === "rising" ? "↑" : top.trend === "cooling" ? "↓" : "•";
    return `<button type="button" class="chip topic-chip" data-action="filter-topic" data-topic-name="${escapeHtml(top.topic)}" title="Topic velocity ${escapeHtml(top.velocity)}x">#${escapeHtml(top.topic)} ${escapeHtml(arrow)}</button>`;
  });

  container.innerHTML = [...entityChips, ...topicChips].join("");
}

function populateCityOptionsForState(stateName, selectedCity = "") {
  const citySelect = document.getElementById("localCitySelect");
  if (!citySelect || !appState.indiaLocations) return;

  const states = appState.indiaLocations.states || [];
  let cities = [];
  if (stateName) {
    const found = states.find(s => s.state.toLowerCase() === stateName.toLowerCase());
    cities = found?.cities || [];
  } else {
    for (const st of states) {
      cities.push(...(st.cities || []));
    }
  }

  citySelect.innerHTML = [
    `<option value="">All Cities</option>`,
    ...cities.map(c => `<option value="${escapeHtml(c.city)}">${escapeHtml(c.city)}</option>`)
  ].join("");

  if (selectedCity && cities.some(c => c.city.toLowerCase() === selectedCity.toLowerCase())) {
    citySelect.value = cities.find(c => c.city.toLowerCase() === selectedCity.toLowerCase()).city;
  } else {
    citySelect.value = "";
  }
}

async function initIndiaLocationSelectors() {
  const stateSelect = document.getElementById("localStateSelect");
  const exploreCitySelect = document.getElementById("exploreCityFilter");
  try {
    const catalog = await api.getIndiaLocations();
    appState.indiaLocations = catalog;
    const states = catalog.states || [];

    if (stateSelect) {
      stateSelect.innerHTML = [
        `<option value="">All States</option>`,
        ...states.map(s => `<option value="${escapeHtml(s.state)}">${escapeHtml(s.state)}</option>`)
      ].join("");
    }

    if (exploreCitySelect) {
      const allCities = states.flatMap(s => s.cities || []);
      exploreCitySelect.innerHTML = [
        `<option value="">All Locations</option>`,
        `<option value="__MY_CITY__">Near me / My city</option>`,
        ...allCities.map(c => `<option value="${escapeHtml(c.city)}">${escapeHtml(c.city)} (${escapeHtml(c.state)})</option>`)
      ].join("");
    }

    populateCityOptionsForState(appState.filters.localState, appState.filters.localCity);
  } catch {
    // Graceful fallback if offline
  }
}

function syncUserLocationToControls(user) {
  const loc = user?.preferences?.location || {};
  const stateSelect = document.getElementById("localStateSelect");
  if (!appState.filters.localState && loc.state) {
    appState.filters.localState = loc.state;
  }
  if (!appState.filters.localCity && loc.city) {
    appState.filters.localCity = loc.city;
  }
  if (stateSelect && appState.indiaLocations) {
    stateSelect.value = appState.filters.localState || "";
    populateCityOptionsForState(appState.filters.localState, appState.filters.localCity);
  }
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

  if (appState.filters.exploreTopic || appState.filters.exploreCity || appState.filters.exploreLanguage) {
    const parts = [];
    if (appState.filters.exploreTopic) parts.push(`Topic: ${appState.filters.exploreTopic}`);
    if (appState.filters.exploreCity) parts.push(`Location: ${appState.filters.exploreCity}`);
    if (appState.filters.exploreLanguage) parts.push(`Language: ${appState.filters.exploreLanguage.toUpperCase()}`);
    textEl.textContent = `Active filter — ${parts.join(" • ")} (${appState.allNews.length} articles)`;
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

function renderExploreSlice() {
  const exploreArticles = appState.relatedContext ? appState.relatedContext.articles : appState.allNews;
  const visibleSlice = exploreArticles.slice(0, exploreVisibleCount);
  renderNewsGrid(document.getElementById("exploreGrid"), visibleSlice, {
    showScore: false,
    allowDelete: !appState.relatedContext,
    emptyMessage: appState.relatedContext
      ? "No closely related articles were found for that story."
      : "No news articles matched your search query."
  });
}

async function renderLazyTabViews(tabName) {
  if (tabName === "digest" || tabName === "sources") {
    const eco = await getEcosystemRenderer();
    eco.renderDigest(document.getElementById("digestContainer"), appState.digest);
    eco.renderPublishers(document.getElementById("publishersList"), appState.publishers, appState.currentUserId);
    eco.renderClusters(document.getElementById("clustersList"), appState.allNews);
  } else if (tabName === "history" || tabName === "analytics") {
    const ana = await getAnalyticsRenderer();
    ana.renderHistoryTimeline(document.getElementById("historyList"), appState.interactions);
    ana.renderCategoryBars(document.getElementById("categoriesChart"), appState.categories);
    ana.renderPopularTable(document.getElementById("popularList"), appState.popular);
    ana.renderPublisherStatsTable(document.getElementById("publisherStats"), appState.publisherStats);
    ana.renderKeywordsCloud(document.getElementById("keywordsCloud"), appState.keywords);
    ana.renderUserActivity(document.getElementById("userAnalytics"), appState.userAnalytics);
  }
}

function renderAllViews() {
  renderProfileHeader();
  renderTrendingTicker();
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
  getOnboardingModule().then(mod => {
    mod.renderPerspectiveBalance(document.getElementById("perspectiveBalanceBox"), appState.perspectiveBalance);
  });

  exploreVisibleCount = 10;
  renderExploreSlice();

  renderNewsGrid(document.getElementById("bookmarksGrid"), bookmarkedArticles, {
    showScore: false,
    emptyMessage: "No saved bookmarks or offline articles yet."
  });

  renderLazyTabViews(appState.activeTab);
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

let adminDateRange = { from: "", to: "" };

async function loadAdminTab(dateRangeOverride = null) {
  const container = document.getElementById("adminContainer");
  if (!appState.currentUserId) return;
  if (dateRangeOverride) {
    adminDateRange = { ...adminDateRange, ...dateRangeOverride };
  }
  const eco = await getEcosystemRenderer();
  try {
    const overview = await api.getAdminOverview(appState.currentUserId, adminDateRange);
    appState.adminOverview = overview;
    eco.renderAdminPanel(container, overview, "", appState.currentUserId, adminDateRange);
  } catch (err) {
    eco.renderAdminPanel(container, null, err.message, appState.currentUserId, adminDateRange);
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
          city: appState.filters.exploreCity,
          topic: appState.filters.exploreTopic,
          language: appState.filters.exploreLanguage,
          mode: semanticMode
        })
      : api.getNews({
          category: appState.filters.exploreCategory,
          keyword: appState.filters.searchKeyword,
          publisher: appState.filters.explorePublisher,
          author: appState.filters.exploreAuthor,
          dateFrom: appState.filters.exploreDateFrom,
          city: appState.filters.exploreCity,
          topic: appState.filters.exploreTopic,
          language: appState.filters.exploreLanguage,
          sort: appState.filters.exploreSort,
          limit: 100
        });

    const recLangChoice = appState.filters.recLanguage;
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
      notifications,
      trendingData
    ] = await Promise.all([
      api.getRecommendations(userId, {
        category: appState.filters.recCategory,
        excludeRead: appState.filters.excludeRead,
        algorithm: appState.filters.abOverride,
        state: appState.filters.localState,
        city: appState.filters.localCity,
        localOnly: appState.filters.localOnly,
        language: recLangChoice && recLangChoice !== "all" ? recLangChoice : "",
        allLanguages: recLangChoice === "all",
        explore: appState.filters.exploreWeight,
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
      api.getNotifications(userId),
      api.getTrending({ window: appState.filters.trendingWindow, limit: 10 }).catch(() => null)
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
    appState.perspectiveBalance = recData.perspectiveBalance || null;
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
    if (trendingData) appState.trending = trendingData;
    syncUserLocationToControls(recData.user);

    apiStatusPill.textContent = "MongoDB Live";
    syncStatus.textContent = `Updated ${new Date().toLocaleTimeString()}`;
    renderAllViews();
    if (appState.activeTab === "admin") {
      await loadAdminTab();
    } else if (appState.activeTab === "notifications") {
      const mod = await getNotificationsModule();
      await mod.loadNotificationSettings();
    } else if (appState.activeTab === "bookmarks") {
      const mod = await getCollectionsModule();
      await mod.loadReadingVaultExtras();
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
    if (!navigator.onLine) {
      await queueOfflineAction({
        type: action,
        url: "/api/v1/interactions",
        method: "POST",
        body: {
          userId: appState.currentUserId,
          newsId,
          action,
          toggle,
          durationSeconds: action === "read" ? 60 : 0
        }
      });
      return;
    }
    showToast(error.message, "error");
  }
}

async function activateTab(tabName) {
  switchTab(tabName);
  await renderLazyTabViews(tabName);
  if (tabName === "admin") {
    await loadAdminTab();
  } else if (tabName === "notifications") {
    const mod = await getNotificationsModule();
    await mod.loadNotificationSettings();
  } else if (tabName === "bookmarks") {
    const mod = await getCollectionsModule();
    await mod.loadReadingVaultExtras();
  }
}

function wireEvents() {
  const tabList = document.querySelector('[role="tablist"]');
  tabList.addEventListener("click", async e => {
    const tab = e.target.closest('[role="tab"]');
    if (!tab) return;
    await activateTab(tab.dataset.tab);
  });

  document.getElementById("mobileBottomNav")?.addEventListener("click", async e => {
    const btn = e.target.closest("[data-mobile-tab]");
    if (!btn) return;
    await activateTab(btn.dataset.mobileTab);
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

    const { action, newsId, interaction, toggle, clusterId, publisherId, feedback, commentId, reaction, userId, currentRole, decision, entityName, topicName } =
      actionEl.dataset;
    const article = newsId ? findArticleById(newsId) : null;

    if (action === "preview" && newsId) {
      const entityModalEl = document.getElementById("entityModal");
      if (entityModalEl?.open) entityModalEl.close();
      const target = article || (await api.getNewsById(newsId).catch(() => null));
      if (target) openArticleModal(target);
      return;
    }
    if (action === "reader-mode" && newsId) {
      const target = article || (await api.getNewsById(newsId).catch(() => null));
      if (target) {
        const mod = await getReaderModeModule();
        await mod.openReaderMode(target);
      }
      return;
    }
    if (action === "share-card" && newsId) {
      const target = article || (await api.getNewsById(newsId).catch(() => null));
      if (target) {
        const mod = await getShareCardModule();
        mod.openShareCardModal(target);
      }
      return;
    }
    if (action === "open-entity" && entityName) {
      await openEntityModal(entityName);
      return;
    }
    if (action === "filter-topic" && topicName) {
      const entityModalEl = document.getElementById("entityModal");
      if (entityModalEl?.open) entityModalEl.close();
      appState.relatedContext = null;
      appState.filters.exploreTopic = topicName;
      switchTab("explore");
      await loadDashboard();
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
      trackTtsListen(article.newsId, (article.readingTimeMinutes || 1) * 35);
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
      try {
        await api.submitFeedback({ userId: appState.currentUserId, newsId, feedbackType: feedback });
        showToast("Recommendation feedback applied", "success");
        await loadDashboard();
      } catch (err) {
        if (!navigator.onLine) {
          await queueOfflineAction({
            type: "feedback",
            url: "/api/v1/social/feedback",
            method: "POST",
            body: { userId: appState.currentUserId, newsId, feedbackType: feedback }
          });
        } else {
          showToast(err.message, "error");
        }
      }
      return;
    }
    if (action === "follow-publisher" && publisherId) {
      const res = await api.toggleFollowPublisher(publisherId, appState.currentUserId);
      showToast(res.following ? `Followed ${res.publisherName}` : `Unfollowed ${res.publisherName}`, "info");
      await loadDashboard();
      return;
    }
    if (action === "react-comment" && commentId && reaction) {
      try {
        await api.reactComment(commentId, reaction);
        await renderArticleComments(newsId);
      } catch (err) {
        if (!navigator.onLine) {
          await queueOfflineAction({
            type: "reaction",
            url: `/api/v1/social/comments/${encodeURIComponent(commentId)}/react`,
            method: "POST",
            body: { reaction }
          });
        } else {
          showToast(err.message, "error");
        }
      }
      return;
    }
    if (action === "report-comment" && commentId) {
      await api.reportComment(commentId, "Flagged by reader");
      showToast("Comment reported for moderation", "info");
      return;
    }
    if (action === "appeal-comment" && commentId) {
      const reason = window.prompt("Why should this moderation decision be reconsidered?", "False positive — constructive comment");
      if (!reason || reason.trim().length < 5) return;
      try {
        await api.appealComment(commentId, { userId: appState.currentUserId, reason: reason.trim() });
        showToast("Moderation appeal submitted for editorial review", "success");
        await renderArticleComments(newsId);
      } catch (err) {
        showToast(err.message, "error");
      }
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
    if (action === "toggle-shadow-ban" && userId) {
      const currentlyBanned = btn.dataset.shadowBanned === "true";
      try {
        await api.toggleShadowBan(
          userId,
          { shadowBanned: !currentlyBanned, reason: !currentlyBanned ? "Admin moderation action" : "" },
          appState.currentUserId
        );
        showToast(!currentlyBanned ? `Shadow-banned ${userId}` : `Lifted shadow-ban on ${userId}`, "info");
        await loadAdminTab();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "resolve-appeal" && commentId && decision) {
      try {
        await api.resolveAppeal(
          commentId,
          { decision, note: `Reviewed by ${appState.currentUserId}` },
          appState.currentUserId
        );
        showToast(`Appeal ${decision}d`, "success");
        await loadAdminTab();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "apply-analytics-range") {
      const from = document.getElementById("analyticsFromDate")?.value || "";
      const to = document.getElementById("analyticsToDate")?.value || "";
      await loadAdminTab({ from, to });
      showToast("Analytics date range updated", "info");
      return;
    }
    if (action === "send-weekly-report") {
      try {
        const res = await api.sendWeeklyAdminReport(appState.currentUserId);
        showToast(`Weekly report sent to ${(res.deliveries || []).length} admin(s)`, "success");
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "re-enable-feed" && publisherId) {
      try {
        await api.reEnablePublisherFeed(publisherId, appState.currentUserId);
        showToast("Publisher RSS feed re-enabled", "success");
        await loadAdminTab();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "toggle-flag" && btn.dataset.flagKey) {
      try {
        const key = btn.dataset.flagKey;
        const nextEnabled = btn.dataset.flagEnabled !== "true";
        await api.saveAdminFlag(
          {
            key,
            name: btn.dataset.flagName || key,
            enabled: nextEnabled,
            rolloutPercentage: Number(btn.dataset.flagRollout || 100)
          },
          appState.currentUserId
        );
        await initFeatureFlags(appState.currentUserId);
        showToast(`Flag '${key}' ${nextEnabled ? "enabled" : "disabled"}`, "success");
        await loadAdminTab();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "delete-flag" && btn.dataset.flagKey) {
      try {
        await api.deleteAdminFlag(btn.dataset.flagKey, appState.currentUserId);
        await initFeatureFlags(appState.currentUserId);
        showToast(`Flag '${btn.dataset.flagKey}' deleted`, "info");
        await loadAdminTab();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "restore-takedown" && newsId) {
      try {
        await api.restoreTakedown(newsId, appState.currentUserId);
        showToast(`Article ${newsId} restored`, "success");
        await loadDashboard();
        await loadAdminTab();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "retry-dlq" && btn.dataset.queueName) {
      try {
        const res = await api.retryQueueDlq(btn.dataset.queueName, appState.currentUserId);
        showToast(`Re-queued ${res.retried} dead-letter job(s) in ${res.queue}`, "success");
        await loadAdminTab();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "flush-cache") {
      try {
        const res = await api.invalidateAdminCache(
          ["feeds", "trending", "digests", "translations", "search", "news"],
          appState.currentUserId
        );
        showToast(`Invalidated ${res.invalidated} cached entries`, "info");
        await loadAdminTab();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "moderate-comment" && commentId && decision) {
      await api.moderateReport({ targetType: "comment", targetId: commentId, decision }, appState.currentUserId);
      showToast(`Moderation decision (${decision}) applied`, "success");
      await loadAdminTab();
      return;
    }
    if (action === "filter-audit-logs") {
      try {
        const actionFilter = document.getElementById("auditActionFilter")?.value || "";
        const statusFilter = document.getElementById("auditStatusFilter")?.value || "";
        const res = await api.getAuditLogs(appState.currentUserId, {
          action: actionFilter,
          status: statusFilter,
          limit: 100
        });
        const tbody = document.getElementById("auditLogsTbody");
        const eco = await getEcosystemRenderer();
        if (tbody) tbody.innerHTML = eco.renderAuditLogRows(res.logs || []);
        const exportLink = document.getElementById("auditExportCsvLink");
        if (exportLink) {
          exportLink.href = api.getAuditLogsExportUrl(appState.currentUserId, {
            action: actionFilter,
            status: statusFilter
          });
        }
        showToast(`Loaded ${(res.logs || []).length} audit event(s)`, "info");
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "delete" && article) {
      requestDeleteArticle(article);
    }
  });

  userSelect.addEventListener("change", () => {
    appState.filters.localState = "";
    appState.filters.localCity = "";
    appState.filters.recLanguage = "";
    appState.filters.exploreWeight = null;
    const recLangEl = document.getElementById("recLanguageFilter");
    if (recLangEl) recLangEl.value = "";
    initFeatureFlags(userSelect.value).catch(() => {});
    loadDashboard();
  });
  document.getElementById("refreshBtn").addEventListener("click", loadDashboard);

  for (const winBtn of document.querySelectorAll("[data-trending-window]")) {
    winBtn.addEventListener("click", async () => {
      const win = winBtn.dataset.trendingWindow || "24h";
      appState.filters.trendingWindow = win;
      for (const b of document.querySelectorAll("[data-trending-window]")) {
        const active = b === winBtn;
        b.classList.toggle("btn-active", active);
        b.classList.toggle("btn-secondary", !active);
      }
      try {
        appState.trending = await api.getTrending({ window: win, limit: 10 });
        renderTrendingTicker();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  document.getElementById("localStateSelect")?.addEventListener("change", e => {
    appState.filters.localState = e.target.value;
    appState.filters.localCity = "";
    populateCityOptionsForState(appState.filters.localState, "");
    loadDashboard();
  });

  document.getElementById("localCitySelect")?.addEventListener("change", e => {
    appState.filters.localCity = e.target.value;
    loadDashboard();
  });

  document.getElementById("localOnlyToggle")?.addEventListener("change", e => {
    appState.filters.localOnly = e.target.checked;
    loadDashboard();
  });

  document.getElementById("saveLocationBtn")?.addEventListener("click", async () => {
    if (!appState.currentUserId) return;
    try {
      await api.updateUser(appState.currentUserId, {
        preferences: {
          location: {
            country: "India",
            state: appState.filters.localState || "",
            city: appState.filters.localCity || ""
          }
        }
      });
      const label = [appState.filters.localCity, appState.filters.localState].filter(Boolean).join(", ") || "All India";
      showToast(`Saved Local News preference: ${label}`, "success");
      await loadDashboard();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("themeToggleBtn").addEventListener("click", () => {
    const next = toggleQuickTheme();
    showToast(`Theme set to ${next}`, "info");
  });

  document.getElementById("highContrastToggleBtn")?.addEventListener("click", () => {
    const next = setHighContrast(!isHighContrastEnabled());
    showToast(next ? "High-contrast theme enabled" : "High-contrast theme disabled", "info");
  });

  document.getElementById("dyslexiaFontToggleBtn")?.addEventListener("click", () => {
    const next = setDyslexiaFont(!isDyslexiaFontEnabled());
    showToast(next ? "Dyslexia-friendly font enabled" : "Standard font restored", "info");
  });

  document.getElementById("notificationsBtn").addEventListener("click", async () => {
    const mod = await getNotificationsModule();
    mod.openNotificationCenter({
      onInspectNews: async id => {
        const art = findArticleById(id) || (await api.getNewsById(id).catch(() => null));
        if (art) openArticleModal(art);
      },
      onOpenSettings: async () => {
        await activateTab("notifications");
      },
      onUpdated: loadDashboard
    });
  });

  document.getElementById("refreshNotifSettingsBtn")?.addEventListener("click", async () => {
    const mod = await getNotificationsModule();
    await mod.loadNotificationSettings();
  });

  document.getElementById("syncNowBtn").addEventListener("click", async () => {
    if (!appState.currentUserId) return;
    try {
      const vaultIds = getOfflineVault().map(a => a.newsId);
      const offlineAnns = getOfflineAnnotations(appState.currentUserId);
      await api.pushSyncSnapshot(appState.currentUserId, vaultIds, offlineAnns);
      const snap = await api.getSyncSnapshot(appState.currentUserId);
      showToast(
        `Synced ${snap.bookmarkNewsIds.length} bookmarks & ${(snap.annotations || []).length} highlights across devices`,
        "success"
      );
      await loadDashboard();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("morningDigestBtn").addEventListener("click", async () => {
    appState.digest = await api.getDigest(appState.currentUserId, "morning");
    const eco = await getEcosystemRenderer();
    eco.renderDigest(document.getElementById("digestContainer"), appState.digest);
  });

  document.getElementById("eveningDigestBtn").addEventListener("click", async () => {
    appState.digest = await api.getDigest(appState.currentUserId, "evening");
    const eco = await getEcosystemRenderer();
    eco.renderDigest(document.getElementById("digestContainer"), appState.digest);
  });

  const startHandsFreeDigest = () => {
    const preferredLang = appState.currentUser?.preferences?.preferredLanguage || "en";
    const digestItems = (appState.digest?.items || []).slice(0, 5).map(item => ({
      title: item.title,
      text: item.summaryShort || "",
      lang: item.language || preferredLang
    }));
    const fallbackItems = (appState.recommendations || []).slice(0, 5).map(art => ({
      title: art.title,
      text: art.summaries?.short || art.description || "",
      lang: art.language || preferredLang
    }));
    const queue = digestItems.length ? digestItems : fallbackItems;
    if (speakQueue(queue, preferredLang)) {
      showToast(`Hands-free digest started (${queue.length} stories queued)`, "info");
    }
  };

  document.getElementById("readMyDigestBtn")?.addEventListener("click", startHandsFreeDigest);
  document.getElementById("listenDigestBtn").addEventListener("click", startHandsFreeDigest);

  document.getElementById("addPublisherForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.currentTarget;
    const name = document.getElementById("customPubName")?.value.trim() || "";
    const rssUrl = document.getElementById("customPubRss")?.value.trim() || "";
    const language = document.getElementById("customPubLang")?.value || "en";
    const category = document.getElementById("customPubCategory")?.value || "General";
    if (name.length < 2 || !rssUrl) {
      showToast("Enter a publisher name and valid RSS feed URL", "error");
      return;
    }
    try {
      const created = await api.createPublisher({ name, rssUrl, language, category });
      form.reset();
      showToast(`Added regional publisher: ${created.name} (${String(created.language || "en").toUpperCase()})`, "success");
      await loadDashboard();
    } catch (err) {
      showToast(err.message, "error");
    }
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

  document.getElementById("recLanguageFilter")?.addEventListener("change", e => {
    appState.filters.recLanguage = e.target.value;
    loadDashboard();
  });

  document.getElementById("abOverrideSelect").addEventListener("change", e => {
    appState.filters.abOverride = e.target.value;
    loadDashboard();
  });

  const exploreSlider = document.getElementById("exploreSlider");
  const exploreSliderLabel = document.getElementById("exploreSliderLabel");
  exploreSlider?.addEventListener("input", e => {
    const pct = Number(e.target.value) || 0;
    const modeTag = pct <= 25 ? "Familiar" : pct >= 70 ? "Explore" : "Balanced";
    if (exploreSliderLabel) exploreSliderLabel.textContent = `${pct}% · ${modeTag}`;
  });
  exploreSlider?.addEventListener("change", async e => {
    const weight = Number((Number(e.target.value) / 100).toFixed(2));
    appState.filters.exploreWeight = weight;
    if (appState.currentUserId) {
      api.updateUser(appState.currentUserId, { preferences: { explorationWeight: weight } }).catch(() => {});
    }
    loadDashboard();
  });

  const launchOnboarding = async () => {
    const mod = await getOnboardingModule();
    mod.openOnboardingModal({ onCompleted: loadDashboard });
  };
  document.getElementById("openOnboardingBtn")?.addEventListener("click", launchOnboarding);
  document.getElementById("startOnboardingBtn")?.addEventListener("click", launchOnboarding);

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
    appState.filters.exploreLanguage = document.getElementById("exploreLanguageFilter")?.value || "";
    appState.filters.explorePublisher = document.getElementById("explorePublisherFilter").value.trim();
    appState.filters.exploreAuthor = document.getElementById("exploreAuthorFilter").value.trim();
    const rawCity = document.getElementById("exploreCityFilter")?.value || "";
    const resolvedExploreCity =
      rawCity === "__MY_CITY__"
        ? (appState.filters.localCity || appState.currentUser?.preferences?.location?.city || "Bengaluru")
        : rawCity;
    appState.filters.exploreCity = resolvedExploreCity;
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
    appState.filters.exploreLanguage = "";
    appState.filters.explorePublisher = "";
    appState.filters.exploreAuthor = "";
    appState.filters.exploreCity = "";
    appState.filters.exploreTopic = "";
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

  let devPortalModulePromise = null;
  document.getElementById("openDevPortalBtn")?.addEventListener("click", async () => {
    if (!devPortalModulePromise) {
      devPortalModulePromise = import("./devPortal.js");
    }
    const mod = await devPortalModulePromise;
    await mod.openDevPortalModal();
  });

  // v4.0 Podcast Audio Briefing Mini-Player (lazy-loaded)
  let audioPlayerPromise = null;
  const launchPodcastBriefing = async () => {
    if (!appState.currentUserId) return;
    if (!audioPlayerPromise) audioPlayerPromise = import("./audioPlayer.js");
    const mod = await audioPlayerPromise;
    await mod.startAudioBriefing(appState.currentUserId, appState.digestPeriod || "");
  };
  document.getElementById("playPodcastBriefingBtn")?.addEventListener("click", launchPodcastBriefing);
  document.getElementById("digestPodcastBtn")?.addEventListener("click", launchPodcastBriefing);

  // v4.0 Weekly Wrapped / Year in News & Gamification v2 Modal (lazy-loaded)
  let wrappedModulePromise = null;
  document.getElementById("openWrappedBtn")?.addEventListener("click", async () => {
    if (!wrappedModulePromise) wrappedModulePromise = import("./wrapped.js");
    const mod = await wrappedModulePromise;
    await mod.openWrappedModal("weekly");
  });

  // v4.0 Register YouTube Channel RSS Feed
  document.getElementById("addYouTubeChannelForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      const res = await api.registerYouTubeChannel({
        name: document.getElementById("ytChannelName")?.value.trim(),
        channelId: document.getElementById("ytChannelId")?.value.trim(),
        language: document.getElementById("ytChannelLang")?.value || "en",
        category: document.getElementById("ytChannelCategory")?.value || "Technology"
      });
      form.reset();
      showToast(`YouTube channel added: ${res.publisher?.name || "Feed ready"}`, "success");
      await loadDashboard();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("refreshAdminBtn").addEventListener("click", () => loadAdminTab());

  document.getElementById("adminContainer")?.addEventListener("submit", async e => {
    if (e.target.id === "featureFlagForm") {
      e.preventDefault();
      try {
        const targetRoles = [];
        if (document.getElementById("flagRoleReader")?.checked) targetRoles.push("reader");
        if (document.getElementById("flagRoleEditor")?.checked) targetRoles.push("editor");
        if (document.getElementById("flagRoleAdmin")?.checked) targetRoles.push("admin");
        await api.saveAdminFlag(
          {
            key: document.getElementById("flagKeyInput").value.trim(),
            name: document.getElementById("flagNameInput").value.trim(),
            rolloutPercentage: Number(document.getElementById("flagRolloutInput").value) || 0,
            enabled: Boolean(document.getElementById("flagEnabledInput")?.checked),
            targetRoles
          },
          appState.currentUserId
        );
        await initFeatureFlags(appState.currentUserId);
        showToast("Feature flag saved", "success");
        await loadAdminTab();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }

    if (e.target.id === "takedownForm") {
      e.preventDefault();
      try {
        const newsId = document.getElementById("takedownNewsSelect").value;
        const action = document.getElementById("takedownActionSelect").value;
        const reason = document.getElementById("takedownReasonInput").value.trim();
        if (!newsId) return;
        await api.takedownArticle(newsId, { action, reason }, appState.currentUserId);
        showToast(`Article ${newsId} ${action} (tombstone propagated)`, "info");
        await loadDashboard();
        await loadAdminTab();
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  });
}

async function init() {
  initThemeSync();
  await initI18n();
  initTtsPlayer();
  initImplicitTracker();
  initOfflineSupport();
  initPwaInstallPrompt({ onSynced: loadDashboard });
  initDialogFocusRestore();
  initAssistant();
  wireEvents();

  initKeyboardShortcuts({
    onSaveNews: newsId => handleInteraction(newsId, "bookmark", true),
    onOpenNews: async newsId => {
      const target = findArticleById(newsId) || (await api.getNewsById(newsId).catch(() => null));
      if (target) {
        const mod = await getReaderModeModule();
        await mod.openReaderMode(target);
      }
    },
    onFocusSearch: () => {
      activateTab("explore");
      document.getElementById("searchInput")?.focus();
    }
  });

  initCardSwipeGestures({
    onBookmark: newsId => handleInteraction(newsId, "bookmark", true),
    onNotInterested: async newsId => {
      try {
        await api.submitFeedback({
          userId: appState.currentUserId,
          newsId,
          feedbackType: "not_interested"
        });
        showToast("Marked as not interested", "info");
        await loadDashboard();
      } catch (err) {
        if (!navigator.onLine) {
          await queueOfflineAction({
            type: "feedback",
            url: "/api/v1/social/feedback",
            method: "POST",
            body: { userId: appState.currentUserId, newsId, feedbackType: "not_interested" }
          });
        } else {
          showToast(err.message, "error");
        }
      }
    }
  });

  initPullToRefresh({ onRefresh: loadDashboard });

  initInfiniteScroll({
    sentinelId: "exploreScrollSentinel",
    onLoadMore: () => {
      const total = (appState.relatedContext ? appState.relatedContext.articles : appState.allNews).length;
      if (appState.activeTab === "explore" && exploreVisibleCount < total) {
        exploreVisibleCount += 10;
        renderExploreSlice();
      }
    }
  });

  initVoiceSearch({
    onResult: transcript => {
      appState.relatedContext = null;
      appState.filters.searchKeyword = transcript;
      activateTab("explore");
      loadDashboard();
    }
  });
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
    },
    onTakedown: async () => {
      await loadDashboard();
    }
  });

  try {
    renderSkeletonCards(document.getElementById("recommendationsGrid"), 4);
    await initIndiaLocationSelectors();
    await loadUsers();
    await initFeatureFlags(appState.currentUserId);
    await loadDashboard();

    // Support PWA shortcut (?tab=...), direct article (?newsId=...), or public collection (?collection=<slug>)
    const urlParams = new URLSearchParams(window.location.search);
    const shortcutTab = urlParams.get("tab");
    const linkedNewsId = urlParams.get("newsId");
    const sharedSlug = urlParams.get("collection");
    if (shortcutTab && ["for-you", "explore", "digest", "sources", "bookmarks", "history", "analytics", "notifications", "admin"].includes(shortcutTab)) {
      await activateTab(shortcutTab);
    }
    if (sharedSlug) {
      const mod = await getCollectionsModule();
      await mod.openPublicCollectionModal(sharedSlug);
    } else if (linkedNewsId) {
      const linkedArt = findArticleById(linkedNewsId) || (await api.getNewsById(linkedNewsId).catch(() => null));
      if (linkedArt) openArticleModal(linkedArt);
    }
  } catch (error) {
    showToast(error.message, "error");
  }
}

init();
