let cachedCsrfToken = "";

function readCsrfTokenFromCookie() {
  if (typeof document === "undefined" || !document.cookie) return cachedCsrfToken;
  const match = document.cookie
    .split(";")
    .map(part => part.trim())
    .find(part => part.startsWith("ainewshub_csrf="));
  if (match) {
    return decodeURIComponent(match.slice("ainewshub_csrf=".length));
  }
  return cachedCsrfToken;
}

async function request(url, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const csrf = readCsrfTokenFromCookie();
    if (csrf && !headers["X-CSRF-Token"]) {
      headers["X-CSRF-Token"] = csrf;
    }
  }

  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers
  });

  let data = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await response.json();
    if (data?.csrfToken) {
      cachedCsrfToken = data.csrfToken;
    }
  }

  if (!response.ok) {
    const err = new Error(data?.message || `Request failed (${response.status})`);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return data;
}

export const api = {
  health: () => request("/api/v1/health"),
  getMetrics: () => request("/api/v1/monitoring/metrics"),

  // Auth, 2FA, OAuth, Passkeys, Devices, API Keys & Privacy
  getCsrfToken: () => request("/api/v1/auth/csrf-token"),
  authMe: () => request("/api/v1/auth/me"),
  register: payload => request("/api/v1/auth/register", { method: "POST", body: JSON.stringify(payload) }),
  login: payload => request("/api/v1/auth/login", { method: "POST", body: JSON.stringify(payload) }),
  logout: () => request("/api/v1/auth/logout", { method: "POST" }),
  verifyEmail: token => request("/api/v1/auth/verify-email", { method: "POST", body: JSON.stringify({ token }) }),
  requestReset: email => request("/api/v1/auth/password-reset/request", { method: "POST", body: JSON.stringify({ email }) }),
  confirmReset: payload => request("/api/v1/auth/password-reset/confirm", { method: "POST", body: JSON.stringify(payload) }),
  setupTotp: userId => request("/api/v1/auth/2fa/setup", { method: "POST", body: JSON.stringify({ userId }) }),
  verifyTotp: payload => request("/api/v1/auth/2fa/verify", { method: "POST", body: JSON.stringify(payload) }),
  disableTotp: payload => request("/api/v1/auth/2fa/disable", { method: "POST", body: JSON.stringify(payload) }),
  getOAuthProviders: () => request("/api/v1/auth/oauth/providers"),
  startOAuth: provider => request(`/api/v1/auth/oauth/${encodeURIComponent(provider)}/start`),
  passkeyRegisterOptions: userId =>
    request("/api/v1/auth/passkeys/register/options", { method: "POST", body: JSON.stringify({ userId }) }),
  passkeyRegisterVerify: payload =>
    request("/api/v1/auth/passkeys/register/verify", { method: "POST", body: JSON.stringify(payload) }),
  passkeyLoginOptions: email =>
    request("/api/v1/auth/passkeys/login/options", { method: "POST", body: JSON.stringify({ email }) }),
  passkeyLoginVerify: payload =>
    request("/api/v1/auth/passkeys/login/verify", { method: "POST", body: JSON.stringify(payload) }),
  listTrustedDevices: userId => request(`/api/v1/auth/devices?userId=${encodeURIComponent(userId)}`),
  revokeTrustedDevice: (deviceHash, userId) =>
    request(`/api/v1/auth/devices/${encodeURIComponent(deviceHash)}?userId=${encodeURIComponent(userId)}`, {
      method: "DELETE"
    }),
  listApiKeys: userId => request(`/api/v1/auth/api-keys?userId=${encodeURIComponent(userId)}`),
  createApiKey: payload => request("/api/v1/auth/api-keys", { method: "POST", body: JSON.stringify(payload) }),
  revokeApiKey: (keyId, userId) =>
    request(`/api/v1/auth/api-keys/${encodeURIComponent(keyId)}?userId=${encodeURIComponent(userId)}`, {
      method: "DELETE"
    }),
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
  getNews: ({ category = "All", keyword = "", publisher = "", author = "", dateFrom = "", state = "", city = "", topic = "", entity = "", language = "", languages = "", sort = "newest", limit = 100 } = {}) => {
    const params = new URLSearchParams();
    if (category && category !== "All") params.set("category", category);
    if (keyword) params.set("keyword", keyword);
    if (publisher) params.set("publisher", publisher);
    if (author) params.set("author", author);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (state) params.set("state", state);
    if (city) params.set("city", city);
    if (topic) params.set("topic", topic);
    if (entity) params.set("entity", entity);
    if (language) params.set("language", language);
    if (languages) params.set("languages", languages);
    if (sort) params.set("sort", sort);
    params.set("limit", String(limit));
    return request(`/api/v1/news?${params.toString()}`);
  },
  getNewsById: newsId => request(`/api/v1/news/${encodeURIComponent(newsId)}`),
  semanticSearch: ({ q, limit = 15, category = "All", publisher = "", author = "", dateFrom = "", state = "", city = "", topic = "", entity = "", language = "", languages = "", mode = "semantic" } = {}) => {
    const params = new URLSearchParams();
    params.set("q", q || "");
    params.set("limit", String(limit));
    if (category && category !== "All") params.set("category", category);
    if (publisher) params.set("publisher", publisher);
    if (author) params.set("author", author);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (state) params.set("state", state);
    if (city) params.set("city", city);
    if (topic) params.set("topic", topic);
    if (entity) params.set("entity", entity);
    if (language) params.set("language", language);
    if (languages) params.set("languages", languages);
    if (mode && mode !== "semantic") params.set("mode", mode);
    return request(`/api/v1/news/semantic-search?${params.toString()}`);
  },
  getRelatedNews: (newsId, limit = 5) =>
    request(`/api/v1/news/${encodeURIComponent(newsId)}/related?limit=${encodeURIComponent(limit)}`),
  getArticleFactCheck: newsId =>
    request(`/api/v1/news/${encodeURIComponent(newsId)}/fact-check`),
  pinFactCheckOverride: (newsId, payload, actorUserId) =>
    request(
      `/api/v1/news/${encodeURIComponent(newsId)}/fact-check/override${actorUserId ? `?actorUserId=${encodeURIComponent(actorUserId)}` : ""}`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  clearFactCheckOverride: (newsId, actorUserId) =>
    request(
      `/api/v1/news/${encodeURIComponent(newsId)}/fact-check/override${actorUserId ? `?actorUserId=${encodeURIComponent(actorUserId)}` : ""}`,
      { method: "DELETE" }
    ),
  recomputePublisherReputations: actorUserId =>
    request(
      `/api/v1/publishers/reputation/recompute${actorUserId ? `?actorUserId=${encodeURIComponent(actorUserId)}` : ""}`,
      { method: "POST" }
    ),
  getTrending: ({ window = "24h", limit = 10, state = "", city = "" } = {}) => {
    const params = new URLSearchParams();
    params.set("window", window);
    params.set("limit", String(limit));
    if (state) params.set("state", state);
    if (city) params.set("city", city);
    return request(`/api/v1/trending?${params.toString()}`);
  },
  getEntityProfile: (name, limit = 20) =>
    request(`/api/v1/entities/${encodeURIComponent(name)}?limit=${encodeURIComponent(limit)}`),
  getIndiaLocations: () => request("/api/v1/entities/locations"),
  createNews: payload => request("/api/v1/news", { method: "POST", body: JSON.stringify(payload) }),
  deleteNews: newsId => request(`/api/v1/news/${encodeURIComponent(newsId)}`, { method: "DELETE" }),
  fetchLiveNews: () => request("/api/v1/news/fetch/live", { method: "POST" }),

  // Interactions & Recommendations
  getRecommendations: (userId, { category = "All", excludeRead = false, algorithm = "", state = "", city = "", localOnly = false, language = "", languages = "", allLanguages = false, explore = null, limit = 12 } = {}) => {
    const params = new URLSearchParams();
    if (category && category !== "All") params.set("category", category);
    if (excludeRead) params.set("excludeRead", "true");
    if (algorithm) params.set("algorithm", algorithm);
    if (state) params.set("state", state);
    if (city) params.set("city", city);
    if (localOnly) params.set("localOnly", "true");
    if (language) params.set("language", language);
    if (languages) params.set("languages", languages);
    if (allLanguages) params.set("allLanguages", "true");
    if (explore !== null && explore !== undefined && explore !== "") params.set("explore", String(explore));
    params.set("limit", String(limit));
    return request(`/api/v1/recommendations/${encodeURIComponent(userId)}?${params.toString()}`);
  },
  getOnboardingCalibration: userId =>
    request(`/api/v1/recommendations/${encodeURIComponent(userId)}/onboarding`),
  completeOnboardingCalibration: (userId, payload) =>
    request(`/api/v1/recommendations/${encodeURIComponent(userId)}/onboarding`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  recordInteraction: payload => request("/api/v1/interactions", { method: "POST", body: JSON.stringify(payload) }),
  recordImplicitSignals: payload =>
    request("/api/v1/interactions/implicit", { method: "POST", body: JSON.stringify(payload) }),
  getInteractions: userId => request(`/api/v1/interactions/${encodeURIComponent(userId)}`),

  // AI Assistant, Abstractive Summarization, Translation, Digest, Comparison
  chatAssistant: payload => request("/api/v1/assistant/chat", { method: "POST", body: JSON.stringify(payload) }),
  summarizeArticle: payload => request("/api/v1/assistant/summarize", { method: "POST", body: JSON.stringify(payload) }),
  getLlmStatus: userId =>
    request(`/api/v1/assistant/llm/status${userId ? `?userId=${encodeURIComponent(userId)}` : ""}`),
  streamAssistantChat: async (payload, { onMeta, onChunk, onDone, onError } = {}) => {
    const streamHeaders = {
      "Content-Type": "application/json",
      Accept: "text/event-stream"
    };
    const csrf = readCsrfTokenFromCookie();
    if (csrf) streamHeaders["X-CSRF-Token"] = csrf;
    const response = await fetch("/api/v1/assistant/chat/stream", {
      method: "POST",
      headers: streamHeaders,
      credentials: "same-origin",
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const err = new Error(errData?.message || `Streaming request failed (${response.status})`);
      err.status = response.status;
      err.quota = errData?.quota;
      throw err;
    }

    if (!response.body || typeof response.body.getReader !== "function") {
      const fallbackData = await request("/api/v1/assistant/chat", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      onMeta?.({ citations: fallbackData.citations || [], ragCount: fallbackData.ragCount || 0 });
      onChunk?.(fallbackData.answer || "");
      onDone?.(fallbackData);
      return fallbackData;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalResult = null;

    const dispatchBlock = block => {
      const lines = block.split("\n");
      let eventName = "message";
      const dataLines = [];
      for (const rawLine of lines) {
        const line = rawLine.trimEnd();
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (!dataLines.length) return;
      let parsed;
      try {
        parsed = JSON.parse(dataLines.join("\n"));
      } catch {
        return;
      }
      if (eventName === "meta") onMeta?.(parsed);
      else if (eventName === "chunk") onChunk?.(parsed.delta || "");
      else if (eventName === "done") {
        finalResult = parsed;
        onDone?.(parsed);
      } else if (eventName === "error") {
        onError?.(parsed);
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() || "";
      for (const block of blocks) {
        if (block.trim()) dispatchBlock(block);
      }
    }
    if (buffer.trim()) dispatchBlock(buffer);
    return finalResult;
  },
  translateArticle: payload => request("/api/v1/assistant/translate", { method: "POST", body: JSON.stringify(payload) }),
  transliterateQuery: q => request(`/api/v1/assistant/transliterate?q=${encodeURIComponent(q || "")}`),
  getDigest: (userId, period = "") =>
    request(`/api/v1/assistant/digest/${encodeURIComponent(userId)}${period ? `?period=${encodeURIComponent(period)}` : ""}`),
  compareCluster: clusterId =>
    request(`/api/v1/assistant/compare${clusterId ? `?clusterId=${encodeURIComponent(clusterId)}` : ""}`),

  // Social Comments, Appeals & Feedback
  getComments: (newsId, viewerUserId = "") =>
    request(`/api/v1/social/comments/${encodeURIComponent(newsId)}${viewerUserId ? `?viewerUserId=${encodeURIComponent(viewerUserId)}` : ""}`),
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
  appealComment: (commentId, payload) =>
    request(`/api/v1/social/comments/${encodeURIComponent(commentId)}/appeal`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  submitFeedback: payload => request("/api/v1/social/feedback", { method: "POST", body: JSON.stringify(payload) }),

  // Publishers & RSS
  getPublishers: () => request("/api/v1/publishers"),
  createPublisher: payload => request("/api/v1/publishers", { method: "POST", body: JSON.stringify(payload) }),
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

  // Cross-Device Sync, Tombstones, Feature Flags, Notifications, Web Push & Telegram
  getTombstones: (since = "") =>
    request(`/api/v1/sync/tombstones${since ? `?since=${encodeURIComponent(since)}` : ""}`),
  evaluateFlags: (userId = "") =>
    request(`/api/v1/flags/evaluate${userId ? `?userId=${encodeURIComponent(userId)}` : ""}`),
  getSyncSnapshot: userId => request(`/api/v1/sync/${encodeURIComponent(userId)}`),
  pushSyncSnapshot: (userId, bookmarkNewsIds, annotations = []) =>
    request(`/api/v1/sync/${encodeURIComponent(userId)}`, {
      method: "POST",
      body: JSON.stringify({ bookmarkNewsIds, annotations })
    }),
  // Premium Reading Experience (Full-text, Queue, Annotations, Collections)
  getArticleFullText: (newsId, force = false) =>
    request(`/api/v1/reading/articles/${encodeURIComponent(newsId)}/fulltext${force ? "?force=true" : ""}`),
  getReadLaterQueue: (userId, includeRead = false) =>
    request(`/api/v1/reading/queue/${encodeURIComponent(userId)}${includeRead ? "?includeRead=true" : ""}`),
  listAnnotations: (userId, newsId = "") =>
    request(`/api/v1/annotations/${encodeURIComponent(userId)}${newsId ? `?newsId=${encodeURIComponent(newsId)}` : ""}`),
  createAnnotation: payload =>
    request("/api/v1/annotations", { method: "POST", body: JSON.stringify(payload) }),
  updateAnnotation: (annotationId, payload) =>
    request(`/api/v1/annotations/${encodeURIComponent(annotationId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),
  deleteAnnotation: (annotationId, userId) =>
    request(`/api/v1/annotations/${encodeURIComponent(annotationId)}?userId=${encodeURIComponent(userId)}`, {
      method: "DELETE"
    }),
  listCollections: userId => request(`/api/v1/collections/${encodeURIComponent(userId)}`),
  createCollection: payload =>
    request("/api/v1/collections", { method: "POST", body: JSON.stringify(payload) }),
  updateCollection: (collectionId, payload) =>
    request(`/api/v1/collections/${encodeURIComponent(collectionId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),
  deleteCollection: (collectionId, userId) =>
    request(`/api/v1/collections/${encodeURIComponent(collectionId)}?userId=${encodeURIComponent(userId)}`, {
      method: "DELETE"
    }),
  addArticleToCollection: (collectionId, payload) =>
    request(`/api/v1/collections/${encodeURIComponent(collectionId)}/items`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  removeArticleFromCollection: (collectionId, newsId, userId) =>
    request(`/api/v1/collections/${encodeURIComponent(collectionId)}/items/${encodeURIComponent(newsId)}?userId=${encodeURIComponent(userId)}`, {
      method: "DELETE"
    }),
  reorderCollectionItems: (collectionId, payload) =>
    request(`/api/v1/collections/${encodeURIComponent(collectionId)}/reorder`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),
  getPublicCollection: slug =>
    request(`/api/v1/collections/public/${encodeURIComponent(slug)}`),
  getNotifications: (userId, { unreadOnly = false, category = "" } = {}) => {
    const params = new URLSearchParams();
    if (unreadOnly) params.set("unreadOnly", "true");
    if (category) params.set("category", category);
    const qs = params.toString();
    return request(`/api/v1/notifications/${encodeURIComponent(userId)}${qs ? `?${qs}` : ""}`);
  },
  markNotificationsRead: userId =>
    request(`/api/v1/notifications/${encodeURIComponent(userId)}/read`, { method: "PATCH" }),
  toggleNotificationRead: (userId, notificationId, read = true) =>
    request(`/api/v1/notifications/${encodeURIComponent(userId)}/${encodeURIComponent(notificationId)}/read`, {
      method: "PATCH",
      body: JSON.stringify({ read })
    }),
  getNotificationPreferences: userId =>
    request(`/api/v1/notifications/${encodeURIComponent(userId)}/preferences`),
  updateNotificationPreferences: (userId, payload) =>
    request(`/api/v1/notifications/${encodeURIComponent(userId)}/preferences`, {
      method: "PUT",
      body: JSON.stringify(payload)
    }),
  sendTestNotification: (userId, payload = {}) =>
    request(`/api/v1/notifications/${encodeURIComponent(userId)}/test`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  sendDigestNotification: (userId, payload = {}) =>
    request(`/api/v1/notifications/${encodeURIComponent(userId)}/digest/send`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  getVapidPublicKey: () => request("/api/v1/push/vapid-public-key"),
  subscribePush: payload => request("/api/v1/push/subscribe", { method: "POST", body: JSON.stringify(payload) }),
  unsubscribePush: payload => request("/api/v1/push/unsubscribe", { method: "POST", body: JSON.stringify(payload) }),
  listPushSubscriptions: userId => request(`/api/v1/push/subscriptions/${encodeURIComponent(userId)}`),
  getTelegramStatus: userId => request(`/api/v1/telegram/status/${encodeURIComponent(userId)}`),
  createTelegramLinkToken: userId =>
    request("/api/v1/telegram/link-token", { method: "POST", body: JSON.stringify({ userId }) }),
  unlinkTelegram: userId =>
    request(`/api/v1/telegram/unlink/${encodeURIComponent(userId)}`, { method: "DELETE" }),

  // Admin, Analytics Suite, Moderation, Feature Flags, Takedowns, Audit Logs & Ops
  getAdminOverview: (actorUserId, { from = "", to = "" } = {}) => {
    const params = new URLSearchParams({ actorUserId });
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return request(`/api/v1/admin/overview?${params.toString()}`);
  },
  getAdminAnalytics: (actorUserId, { from = "", to = "" } = {}) => {
    const params = new URLSearchParams({ actorUserId });
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return request(`/api/v1/admin/analytics/overview?${params.toString()}`);
  },
  getPublisherQuality: actorUserId =>
    request(`/api/v1/admin/publishers/quality?actorUserId=${encodeURIComponent(actorUserId)}`),
  reEnablePublisherFeed: (publisherId, actorUserId) =>
    request(
      `/api/v1/admin/publishers/${encodeURIComponent(publisherId)}/re-enable?actorUserId=${encodeURIComponent(actorUserId)}`,
      { method: "POST" }
    ),
  toggleShadowBan: (userId, payload, actorUserId) =>
    request(
      `/api/v1/admin/users/${encodeURIComponent(userId)}/shadow-ban?actorUserId=${encodeURIComponent(actorUserId)}`,
      { method: "PATCH", body: JSON.stringify(payload) }
    ),
  resolveAppeal: (commentId, payload, actorUserId) =>
    request(
      `/api/v1/admin/moderation/appeals/${encodeURIComponent(commentId)}?actorUserId=${encodeURIComponent(actorUserId)}`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  saveAdminFlag: (payload, actorUserId) =>
    request(`/api/v1/admin/flags?actorUserId=${encodeURIComponent(actorUserId)}`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  deleteAdminFlag: (key, actorUserId) =>
    request(`/api/v1/admin/flags/${encodeURIComponent(key)}?actorUserId=${encodeURIComponent(actorUserId)}`, {
      method: "DELETE"
    }),
  sendWeeklyAdminReport: actorUserId =>
    request(`/api/v1/admin/reports/weekly/send?actorUserId=${encodeURIComponent(actorUserId)}`, {
      method: "POST"
    }),
  takedownArticle: (newsId, payload, actorUserId) =>
    request(
      `/api/v1/admin/takedown/${encodeURIComponent(newsId)}?actorUserId=${encodeURIComponent(actorUserId)}`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  restoreTakedown: (newsId, actorUserId) =>
    request(
      `/api/v1/admin/takedown/${encodeURIComponent(newsId)}/restore?actorUserId=${encodeURIComponent(actorUserId)}`,
      { method: "POST" }
    ),
  getAdminQueues: actorUserId =>
    request(`/api/v1/admin/queues?actorUserId=${encodeURIComponent(actorUserId)}`),
  retryQueueDlq: (queueName, actorUserId) =>
    request(
      `/api/v1/admin/queues/${encodeURIComponent(queueName)}/retry-dlq?actorUserId=${encodeURIComponent(actorUserId)}`,
      { method: "POST" }
    ),
  invalidateAdminCache: (tags, actorUserId) =>
    request(`/api/v1/admin/cache/invalidate?actorUserId=${encodeURIComponent(actorUserId)}`, {
      method: "POST",
      body: JSON.stringify({ tags })
    }),

  // Developer Ecosystem (Usage Dashboard, Webhooks & Newsletters)
  getDeveloperUsage: userId =>
    request(`/api/v1/developer/usage?userId=${encodeURIComponent(userId)}`),
  listWebhooks: userId =>
    request(`/api/v1/developer/webhooks?userId=${encodeURIComponent(userId)}`),
  createWebhook: payload =>
    request("/api/v1/developer/webhooks", { method: "POST", body: JSON.stringify(payload) }),
  deleteWebhook: (webhookId, userId) =>
    request(`/api/v1/developer/webhooks/${encodeURIComponent(webhookId)}?userId=${encodeURIComponent(userId)}`, {
      method: "DELETE"
    }),
  listWebhookDeliveries: (webhookId, userId) =>
    request(`/api/v1/developer/webhooks/${encodeURIComponent(webhookId)}/deliveries?userId=${encodeURIComponent(userId)}`),
  testWebhook: (webhookId, userId) =>
    request(`/api/v1/developer/webhooks/${encodeURIComponent(webhookId)}/test?userId=${encodeURIComponent(userId)}`, {
      method: "POST"
    }),
  subscribeNewsletter: payload =>
    request("/api/v1/newsletters/subscribe", { method: "POST", body: JSON.stringify(payload) }),
  listNewsletterTemplates: actorUserId =>
    request(`/api/v1/newsletters/templates?actorUserId=${encodeURIComponent(actorUserId)}`),
  saveNewsletterTemplate: (payload, actorUserId) =>
    request(`/api/v1/newsletters/templates?actorUserId=${encodeURIComponent(actorUserId)}`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  previewNewsletterTemplate: (templateId, actorUserId) =>
    request(`/api/v1/newsletters/templates/${encodeURIComponent(templateId)}/preview?actorUserId=${encodeURIComponent(actorUserId)}`),
  sendNewsletterCampaign: (templateId, actorUserId) =>
    request(`/api/v1/newsletters/templates/${encodeURIComponent(templateId)}/send?actorUserId=${encodeURIComponent(actorUserId)}`, {
      method: "POST"
    }),
  getAuditLogs: (actorUserId, { action = "", status = "", limit = 100 } = {}) => {
    const params = new URLSearchParams();
    params.set("actorUserId", actorUserId);
    if (action) params.set("action", action);
    if (status) params.set("status", status);
    params.set("limit", String(limit));
    return request(`/api/v1/admin/audit-logs?${params.toString()}`);
  },
  getAuditLogsExportUrl: (actorUserId, { action = "", status = "" } = {}) => {
    const params = new URLSearchParams();
    params.set("actorUserId", actorUserId);
    if (action) params.set("action", action);
    if (status) params.set("status", status);
    return `/api/v1/admin/audit-logs/export?${params.toString()}`;
  },
  getRecsysEvaluation: (actorUserId, k = 5) =>
    request(`/api/v1/admin/evaluation?actorUserId=${encodeURIComponent(actorUserId)}&k=${encodeURIComponent(k)}`),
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
    request(`/api/v1/admin/backup?actorUserId=${encodeURIComponent(actorUserId)}`, { method: "POST" }),

  // v4.0 Multimedia, Audio Briefings, YouTube News, Explainers, Wrapped & Gamification v2
  getAudioBriefing: (userId, period = "") =>
    request(
      `/api/v1/multimedia/audio-briefing/${encodeURIComponent(userId)}${period ? `?period=${encodeURIComponent(period)}` : ""}`
    ),
  getAudioTranscriptUrl: (userId, period = "") =>
    `/api/v1/multimedia/audio-briefing/${encodeURIComponent(userId)}/transcript${period ? `?period=${encodeURIComponent(period)}` : ""}`,
  synthesizeAudio: payload =>
    request("/api/v1/multimedia/audio-briefing/synthesize", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  listVideos: (limit = 20, category = "") =>
    request(
      `/api/v1/multimedia/videos?limit=${encodeURIComponent(limit)}${category ? `&category=${encodeURIComponent(category)}` : ""}`
    ),
  registerYouTubeChannel: payload =>
    request("/api/v1/multimedia/youtube/channel", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  summarizeVideo: (newsId, payload = {}) =>
    request(`/api/v1/multimedia/videos/${encodeURIComponent(newsId)}/summarize`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  getClusterExplainer: (clusterId, refresh = false) =>
    request(
      `/api/v1/multimedia/explainers/${encodeURIComponent(clusterId)}${refresh ? "?refresh=true" : ""}`
    ),
  getWrappedReport: (userId, period = "weekly") =>
    request(`/api/v1/multimedia/wrapped/${encodeURIComponent(userId)}?period=${encodeURIComponent(period)}`),
  getGamificationProfile: userId =>
    request(`/api/v1/multimedia/gamification/${encodeURIComponent(userId)}`),
  updateLeagueOptIn: (userId, payload) =>
    request(`/api/v1/multimedia/gamification/${encodeURIComponent(userId)}/league-opt-in`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),
  getLeaderboard: ({ league = "All", limit = 20, userId = "" } = {}) => {
    const params = new URLSearchParams();
    if (league) params.set("league", league);
    params.set("limit", String(limit));
    if (userId) params.set("userId", userId);
    return request(`/api/v1/multimedia/leaderboard?${params.toString()}`);
  }
};
