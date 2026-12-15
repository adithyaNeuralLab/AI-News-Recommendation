async function request(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    ...options
  });

  let data = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await response.json();
  }

  if (!response.ok) {
    throw new Error(data?.message || `Request failed (${response.status})`);
  }

  return data;
}

export const api = {
  health: () => request("/api/v1/health"),
  getMetrics: () => request("/api/v1/monitoring/metrics"),

  // Auth & Privacy
  authMe: () => request("/api/v1/auth/me"),
  register: payload => request("/api/v1/auth/register", { method: "POST", body: JSON.stringify(payload) }),
  login: payload => request("/api/v1/auth/login", { method: "POST", body: JSON.stringify(payload) }),
  logout: () => request("/api/v1/auth/logout", { method: "POST" }),
  verifyEmail: token => request("/api/v1/auth/verify-email", { method: "POST", body: JSON.stringify({ token }) }),
  requestReset: email => request("/api/v1/auth/password-reset/request", { method: "POST", body: JSON.stringify({ email }) }),
  confirmReset: payload => request("/api/v1/auth/password-reset/confirm", { method: "POST", body: JSON.stringify(payload) }),
  listSessions: userId => request(`/api/v1/auth/sessions?userId=${encodeURIComponent(userId)}`),
  revokeSession: sessionId => request(`/api/v1/auth/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" }),
  exportUserData: userId => request(`/api/v1/auth/export?userId=${encodeURIComponent(userId)}`),
  deleteAccount: userId => request(`/api/v1/auth/account?userId=${encodeURIComponent(userId)}`, { method: "DELETE" }),

  // Users
  getUsers: () => request("/api/v1/users"),
  createUser: payload => request("/api/v1/users", { method: "POST", body: JSON.stringify(payload) }),
  updateUser: (userId, payload) =>
    request(`/api/v1/users/${encodeURIComponent(userId)}`, { method: "PATCH", body: JSON.stringify(payload) }),

  // News
  getNews: ({ category = "All", keyword = "", publisher = "", author = "", dateFrom = "", sort = "newest", limit = 100 } = {}) => {
    const params = new URLSearchParams();
    if (category && category !== "All") params.set("category", category);
    if (keyword) params.set("keyword", keyword);
    if (publisher) params.set("publisher", publisher);
    if (author) params.set("author", author);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (sort) params.set("sort", sort);
    params.set("limit", String(limit));
    return request(`/api/v1/news?${params.toString()}`);
  },
  getNewsById: newsId => request(`/api/v1/news/${encodeURIComponent(newsId)}`),
  semanticSearch: ({ q, limit = 15, category = "All", publisher = "", author = "", dateFrom = "", mode = "semantic" } = {}) => {
    const params = new URLSearchParams();
    params.set("q", q || "");
    params.set("limit", String(limit));
    if (category && category !== "All") params.set("category", category);
    if (publisher) params.set("publisher", publisher);
    if (author) params.set("author", author);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (mode && mode !== "semantic") params.set("mode", mode);
    return request(`/api/v1/news/semantic-search?${params.toString()}`);
  },
  getRelatedNews: (newsId, limit = 5) =>
    request(`/api/v1/news/${encodeURIComponent(newsId)}/related?limit=${encodeURIComponent(limit)}`),
  createNews: payload => request("/api/v1/news", { method: "POST", body: JSON.stringify(payload) }),
  deleteNews: newsId => request(`/api/v1/news/${encodeURIComponent(newsId)}`, { method: "DELETE" }),
  fetchLiveNews: () => request("/api/v1/news/fetch/live", { method: "POST" }),

  // Interactions & Recommendations
  getRecommendations: (userId, { category = "All", excludeRead = false, algorithm = "", limit = 12 } = {}) => {
    const params = new URLSearchParams();
    if (category && category !== "All") params.set("category", category);
    if (excludeRead) params.set("excludeRead", "true");
    if (algorithm) params.set("algorithm", algorithm);
    params.set("limit", String(limit));
    return request(`/api/v1/recommendations/${encodeURIComponent(userId)}?${params.toString()}`);
  },
  recordInteraction: payload => request("/api/v1/interactions", { method: "POST", body: JSON.stringify(payload) }),
  getInteractions: userId => request(`/api/v1/interactions/${encodeURIComponent(userId)}`),

  // AI Assistant, Translation, Digest, Comparison
  chatAssistant: payload => request("/api/v1/assistant/chat", { method: "POST", body: JSON.stringify(payload) }),
  translateArticle: payload => request("/api/v1/assistant/translate", { method: "POST", body: JSON.stringify(payload) }),
  getDigest: (userId, period = "") =>
    request(`/api/v1/assistant/digest/${encodeURIComponent(userId)}${period ? `?period=${encodeURIComponent(period)}` : ""}`),
  compareCluster: clusterId =>
    request(`/api/v1/assistant/compare${clusterId ? `?clusterId=${encodeURIComponent(clusterId)}` : ""}`),

  // Social Comments & Feedback
  getComments: newsId => request(`/api/v1/social/comments/${encodeURIComponent(newsId)}`),
  createComment: (newsId, payload) =>
    request(`/api/v1/social/comments/${encodeURIComponent(newsId)}`, { method: "POST", body: JSON.stringify(payload) }),
  reactComment: (commentId, reaction) =>
    request(`/api/v1/social/comments/${encodeURIComponent(commentId)}/react`, {
      method: "POST",
      body: JSON.stringify({ reaction })
    }),
  reportComment: (commentId, reason) =>
    request(`/api/v1/social/comments/${encodeURIComponent(commentId)}/report`, {
      method: "POST",
      body: JSON.stringify({ reason })
    }),
  submitFeedback: payload => request("/api/v1/social/feedback", { method: "POST", body: JSON.stringify(payload) }),

  // Publishers & RSS
  getPublishers: () => request("/api/v1/publishers"),
  toggleFollowPublisher: (publisherId, userId) =>
    request(`/api/v1/publishers/${encodeURIComponent(publisherId)}/follow`, {
      method: "POST",
      body: JSON.stringify({ userId })
    }),
  syncRssFeeds: () => request("/api/v1/publishers/rss/sync", { method: "POST" }),

  // Analytics
  getCategoryAnalytics: () => request("/api/v1/analytics/categories"),
  getPopularAnalytics: () => request("/api/v1/analytics/popular"),
  getKeywordAnalytics: () => request("/api/v1/analytics/keywords"),
  getPublisherAnalytics: () => request("/api/v1/analytics/publishers"),
  getUserAnalytics: userId => request(`/api/v1/analytics/user/${encodeURIComponent(userId)}`),

  // Cross-Device Sync & Notifications
  getSyncSnapshot: userId => request(`/api/v1/sync/${encodeURIComponent(userId)}`),
  pushSyncSnapshot: (userId, bookmarkNewsIds) =>
    request(`/api/v1/sync/${encodeURIComponent(userId)}`, {
      method: "POST",
      body: JSON.stringify({ bookmarkNewsIds })
    }),
  getNotifications: userId => request(`/api/v1/notifications/${encodeURIComponent(userId)}`),
  markNotificationsRead: userId =>
    request(`/api/v1/notifications/${encodeURIComponent(userId)}/read`, { method: "PATCH" }),

  // Admin & Ops
  getAdminOverview: actorUserId =>
    request(`/api/v1/admin/overview?actorUserId=${encodeURIComponent(actorUserId)}`),
  updateUserRole: (userId, role, actorUserId) =>
    request(`/api/v1/admin/users/${encodeURIComponent(userId)}/role?actorUserId=${encodeURIComponent(actorUserId)}`, {
      method: "PATCH",
      body: JSON.stringify({ role })
    }),
  moderateReport: (payload, actorUserId) =>
    request(`/api/v1/admin/moderate?actorUserId=${encodeURIComponent(actorUserId)}`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  runBackup: actorUserId =>
    request(`/api/v1/admin/backup?actorUserId=${encodeURIComponent(actorUserId)}`, { method: "POST" })
};
