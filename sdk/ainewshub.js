/**
 * AI NewsHub Lightweight JavaScript SDK (ES Module, zero dependencies)
 * Works in Node.js 18+ and modern browsers.
 */
export class AINewsHubClient {
  constructor({ baseUrl = "http://localhost:5000", apiKey = "", fetchImpl = globalThis.fetch } = {}) {
    this.baseUrl = String(baseUrl || "http://localhost:5000").replace(/\/$/, "");
    this.apiKey = String(apiKey || "").trim();
    this.fetch = fetchImpl;
    this.lastRateLimit = null;
  }

  async _request(path, { method = "GET", body = null, query = null, rawText = false } = {}) {
    const qs = query ? `?${new URLSearchParams(query).toString()}` : "";
    const headers = { Accept: rawText ? "*/*" : "application/json" };
    if (this.apiKey) headers["X-API-Key"] = this.apiKey;
    if (body !== null) headers["Content-Type"] = "application/json";

    const res = await this.fetch(`${this.baseUrl}${path}${qs}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined
    });

    const limit = res.headers?.get?.("x-ratelimit-limit");
    const remaining = res.headers?.get?.("x-ratelimit-remaining");
    const reset = res.headers?.get?.("x-ratelimit-reset");
    const plan = res.headers?.get?.("x-ratelimit-plan");
    if (limit !== null && limit !== undefined) {
      this.lastRateLimit = {
        plan: plan || "free",
        limit: Number(limit),
        remaining: Number(remaining),
        reset: Number(reset)
      };
    }

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const err = new Error(errBody.message || `AI NewsHub API error (${res.status})`);
      err.status = res.status;
      throw err;
    }

    return rawText ? res.text() : res.json();
  }

  getNews(params = {}) {
    return this._request("/api/v1/news", { query: params });
  }

  semanticSearch(q, params = {}) {
    return this._request("/api/v1/news/semantic-search", { query: { q, ...params } });
  }

  getTrending(window = "24h", limit = 10) {
    return this._request("/api/v1/trending", { query: { window, limit: String(limit) } });
  }

  getEntity(name, limit = 20) {
    return this._request(`/api/v1/entities/${encodeURIComponent(name)}`, {
      query: { limit: String(limit) }
    });
  }

  getTopicFeed(topic, format = "json") {
    return this._request(`/api/v1/feeds/topic/${encodeURIComponent(topic)}.${encodeURIComponent(format)}`, {
      rawText: format !== "json"
    });
  }

  getUsage(userId = "") {
    return this._request("/api/v1/developer/usage", { query: userId ? { userId } : null });
  }

  listWebhooks(userId = "") {
    return this._request("/api/v1/developer/webhooks", { query: userId ? { userId } : null });
  }

  createWebhook({ name, url, events = ["article.breaking"], userId = "" }) {
    return this._request("/api/v1/developer/webhooks", {
      method: "POST",
      body: { name, url, events, ...(userId ? { userId } : {}) }
    });
  }

  subscribeNewsletter({ email, topics = ["Technology"], trackingOptIn = false }) {
    return this._request("/api/v1/newsletters/subscribe", {
      method: "POST",
      body: { email, topics, trackingOptIn }
    });
  }
}

export default AINewsHubClient;
