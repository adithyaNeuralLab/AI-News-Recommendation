/**
 * Centralized reactive-style UI state container for AI NewsHub.
 */
export const appState = {
  users: [],
  currentUserId: "",
  currentUser: null,
  activeTab: "for-you",
  recommendations: [],
  allNews: [],
  interactions: [],
  categories: [],
  popular: [],
  keywords: [],
  userAnalytics: { byAction: [], byCategory: [] },
  filters: {
    recCategory: "All",
    excludeRead: false,
    searchKeyword: "",
    exploreCategory: "All",
    exploreSort: "newest"
  }
};

export function findArticleById(newsId) {
  return (
    appState.recommendations.find(item => item.newsId === newsId) ||
    appState.allNews.find(item => item.newsId === newsId) ||
    null
  );
}

export function getBookmarkedArticleIds() {
  const set = new Set();
  for (const item of appState.interactions) {
    if (item.action === "bookmark") {
      set.add(item.newsId);
    }
  }
  return set;
}

export function getUserActionSet(newsId) {
  const actions = new Set();
  for (const item of appState.interactions) {
    if (item.newsId === newsId) {
      actions.add(item.action);
    }
  }
  return actions;
}
