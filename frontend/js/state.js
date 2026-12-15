/**
 * Centralized reactive-style UI state container for AI NewsHub v3.
 */
export const appState = {
  users: [],
  currentUserId: "",
  currentUser: null,
  authUser: null,
  activeTab: "for-you",
  recommendations: [],
  allNews: [],
  interactions: [],
  categories: [],
  popular: [],
  keywords: [],
  publisherStats: [],
  userAnalytics: { byAction: [], byCategory: [], totalDurationSeconds: 0, abTesting: {} },
  publishers: [],
  digest: null,
  notifications: [],
  adminOverview: null,
  semanticSearchMeta: null,
  relatedContext: null,
  filters: {
    recCategory: "All",
    abOverride: "",
    excludeRead: false,
    searchKeyword: "",
    semanticEnabled: false,
    exploreCategory: "All",
    explorePublisher: "",
    exploreAuthor: "",
    exploreDateFrom: "",
    exploreSort: "newest"
  }
};

export function findArticleById(newsId) {
  return (
    appState.recommendations.find(item => item.newsId === newsId) ||
    appState.allNews.find(item => item.newsId === newsId) ||
    appState.relatedContext?.articles?.find(item => item.newsId === newsId) ||
    null
  );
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
