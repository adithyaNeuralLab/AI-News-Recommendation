async function request(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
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
  health: () => request("/api/health"),

  getUsers: () => request("/api/users"),
  createUser: payload =>
    request("/api/users", { method: "POST", body: JSON.stringify(payload) }),
  updateUser: (userId, payload) =>
    request(`/api/users/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),

  getNews: ({ category = "All", keyword = "", sort = "newest", limit = 100 } = {}) => {
    const params = new URLSearchParams();
    if (category && category !== "All") params.set("category", category);
    if (keyword) params.set("keyword", keyword);
    if (sort) params.set("sort", sort);
    params.set("limit", String(limit));
    return request(`/api/news?${params.toString()}`);
  },

  createNews: payload =>
    request("/api/news", { method: "POST", body: JSON.stringify(payload) }),

  deleteNews: newsId =>
    request(`/api/news/${encodeURIComponent(newsId)}`, { method: "DELETE" }),

  fetchLiveNews: () => request("/api/news/fetch/live", { method: "POST" }),

  getRecommendations: (userId, { category = "All", excludeRead = false, limit = 12 } = {}) => {
    const params = new URLSearchParams();
    if (category && category !== "All") params.set("category", category);
    if (excludeRead) params.set("excludeRead", "true");
    params.set("limit", String(limit));
    return request(`/api/recommendations/${encodeURIComponent(userId)}?${params.toString()}`);
  },

  recordInteraction: payload =>
    request("/api/interactions", { method: "POST", body: JSON.stringify(payload) }),

  getInteractions: userId =>
    request(`/api/interactions/${encodeURIComponent(userId)}`),

  getCategoryAnalytics: () => request("/api/analytics/categories"),
  getPopularAnalytics: () => request("/api/analytics/popular"),
  getKeywordAnalytics: () => request("/api/analytics/keywords"),
  getUserAnalytics: userId =>
    request(`/api/analytics/user/${encodeURIComponent(userId)}`)
};
