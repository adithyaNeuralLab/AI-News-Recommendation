/**
 * OpenAPI 3.1.0 specification generator covering all AI NewsHub /api/v1 endpoints.
 */
export function buildOpenApiSpec({ baseUrl = "http://localhost:5000" } = {}) {
  const cleanBase = String(baseUrl || "http://localhost:5000").replace(/\/$/, "");

  const jsonRef = name => ({
    "application/json": { schema: { $ref: `#/components/schemas/${name}` } }
  });

  const rateLimitHeaders = {
    "X-RateLimit-Limit": { description: "Max requests per minute for active plan", schema: { type: "integer" } },
    "X-RateLimit-Remaining": { description: "Remaining requests in current window", schema: { type: "integer" } },
    "X-RateLimit-Reset": { description: "Unix timestamp (seconds) when window resets", schema: { type: "integer" } },
    "X-RateLimit-Plan": { description: "Active API tier (free or pro)", schema: { type: "string" } }
  };

  return {
    openapi: "3.1.0",
    info: {
      title: "AI NewsHub API",
      version: "4.0.0",
      description:
        "Versioned REST, SSE, Webhook, Output Feed, and AI Intelligence API for AI NewsHub. Authenticate with `X-API-Key` (or `Authorization: Bearer anh_...`) for the public read-only/scoped API tier, or via HttpOnly session cookies + `X-CSRF-Token`.",
      license: { name: "MIT" }
    },
    servers: [{ url: cleanBase, description: "Active AI NewsHub Server" }],
    tags: [
      { name: "System", description: "Health, metrics, OpenAPI spec & feature flags" },
      { name: "News & Search", description: "Feeds, cursor pagination, semantic/hybrid search & fact-checking" },
      { name: "Intelligence", description: "Trending velocity, Named Entities, India gazetteer & Local News" },
      { name: "Recommendations", description: "Model A/B/C personalized recommendations, implicit signals & onboarding" },
      { name: "AI Assistant", description: "RAG Q&A streaming, abstractive summaries, translation & daily digests" },
      { name: "Reading & Social", description: "Full-text readability, highlights, collections, comments & appeals" },
      { name: "Auth & Security", description: "scrypt auth, TOTP 2FA, OAuth/OIDC, Passkeys, trusted devices & API keys" },
      { name: "Developer Ecosystem", description: "Public API usage plans, HMAC webhooks, RSS/Atom/JSON output feeds & newsletters" },
      { name: "Notifications & Sync", description: "Web Push, email, Telegram, cross-device sync & takedown tombstones" },
      { name: "Multimedia & Polish (v4.0)", description: "Audio podcast briefings, YouTube nocookie news, Story Explainers, Wrapped & Gamification v2" },
      { name: "Admin & Ops", description: "Analytics pipelines, moderation, publisher quality, queues, takedowns & audit logs" }
    ],
    components: {
      securitySchemes: {
        ApiKeyHeader: { type: "apiKey", in: "header", name: "X-API-Key" },
        BearerApiKey: { type: "http", scheme: "bearer", bearerFormat: "anh_live_..." },
        SessionCookie: { type: "apiKey", in: "cookie", name: "ainewshub_session" }
      },
      schemas: {
        NewsArticle: {
          type: "object",
          properties: {
            newsId: { type: "string" },
            title: { type: "string" },
            description: { type: "string" },
            category: { type: "string" },
            language: { type: "string", enum: ["en", "kn", "hi", "ta", "te", "mr", "bn"] },
            source: { type: "string" },
            url: { type: "string" },
            publishedAt: { type: "string", format: "date-time" },
            sentiment: { type: "string" },
            topics: { type: "array", items: { type: "string" } },
            credibility: { type: "object" }
          }
        },
        CursorPage: {
          type: "object",
          properties: {
            items: { type: "array", items: { $ref: "#/components/schemas/NewsArticle" } },
            nextCursor: { type: ["string", "null"] },
            hasMore: { type: "boolean" },
            limit: { type: "integer" }
          }
        },
        Webhook: {
          type: "object",
          properties: {
            webhookId: { type: "string" },
            name: { type: "string" },
            url: { type: "string", format: "uri" },
            events: { type: "array", items: { type: "string", enum: ["article.breaking", "cluster.updated", "digest.ready"] } },
            active: { type: "boolean" }
          }
        },
        ApiUsageSummary: {
          type: "object",
          properties: {
            userId: { type: "string" },
            plans: { type: "object" },
            keys: { type: "array", items: { type: "object" } },
            totalRequests: { type: "integer" },
            todayRequests: { type: "integer" }
          }
        },
        Error: {
          type: "object",
          properties: { message: { type: "string" } }
        }
      }
    },
    paths: {
      "/api/v1/health": {
        get: {
          tags: ["System"],
          summary: "Health & subsystem readiness check",
          responses: { 200: { description: "Service health status" } }
        }
      },
      "/api/v1/monitoring/metrics": {
        get: {
          tags: ["System"],
          summary: "Runtime latency, LLM, RSS & A/B/C experiment metrics",
          responses: { 200: { description: "Metrics snapshot" } }
        }
      },
      "/api/v1/flags/evaluate": {
        get: {
          tags: ["System"],
          summary: "Evaluate percentage-rollout & role-targeted feature flags for a user",
          parameters: [{ name: "userId", in: "query", schema: { type: "string" } }],
          responses: { 200: { description: "Evaluated flag map" } }
        }
      },
      "/api/v1/news": {
        get: {
          tags: ["News & Search"],
          summary: "List news articles (supports filters, hybrid sort & O(1) cursor pagination)",
          security: [{ ApiKeyHeader: [] }, { BearerApiKey: [] }, {}],
          parameters: [
            { name: "category", in: "query", schema: { type: "string" } },
            { name: "keyword", in: "query", schema: { type: "string" } },
            { name: "language", in: "query", schema: { type: "string" } },
            { name: "state", in: "query", schema: { type: "string" } },
            { name: "city", in: "query", schema: { type: "string" } },
            { name: "sort", in: "query", schema: { type: "string", enum: ["newest", "oldest", "relevance", "hybrid", "semantic", "credibility", "title"] } },
            { name: "limit", in: "query", schema: { type: "integer", default: 20 } },
            { name: "paginated", in: "query", schema: { type: "boolean" } },
            { name: "cursor", in: "query", schema: { type: "string" } }
          ],
          responses: {
            200: { description: "Article array or CursorPage", headers: rateLimitHeaders, content: jsonRef("CursorPage") }
          }
        },
        post: {
          tags: ["News & Search"],
          summary: "Publish a new article (requires write scope or authenticated session + CSRF)",
          security: [{ ApiKeyHeader: [] }, { SessionCookie: [] }],
          responses: { 201: { description: "Article created", content: jsonRef("NewsArticle") } }
        }
      },
      "/api/v1/news/semantic-search": {
        get: {
          tags: ["News & Search"],
          summary: "Vector semantic or hybrid search across articles",
          security: [{ ApiKeyHeader: [] }, {}],
          parameters: [
            { name: "q", in: "query", required: true, schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", default: 10 } },
            { name: "mode", in: "query", schema: { type: "string", enum: ["semantic", "hybrid"] } }
          ],
          responses: { 200: { description: "Ranked semantic search results", headers: rateLimitHeaders } }
        }
      },
      "/api/v1/news/{newsId}": {
        get: {
          tags: ["News & Search"],
          summary: "Get single article by ID (returns 410 Gone if unpublished)",
          parameters: [{ name: "newsId", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            200: { description: "Article object", content: jsonRef("NewsArticle") },
            410: { description: "Unpublished by editorial takedown" }
          }
        },
        delete: {
          tags: ["News & Search"],
          summary: "Delete an article",
          parameters: [{ name: "newsId", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Deleted" } }
        }
      },
      "/api/v1/news/{newsId}/related": {
        get: {
          tags: ["News & Search"],
          summary: "Find semantically related articles",
          parameters: [{ name: "newsId", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Related articles list" } }
        }
      },
      "/api/v1/news/{newsId}/fact-check": {
        get: {
          tags: ["News & Search"],
          summary: "Explainable 6-factor credibility breakdown, claims & corroboration",
          parameters: [{ name: "newsId", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Fact-check report" } }
        }
      },
      "/api/v1/trending": {
        get: {
          tags: ["Intelligence"],
          summary: "Time-decayed trending topics and entities (24h or 7d)",
          parameters: [
            { name: "window", in: "query", schema: { type: "string", enum: ["24h", "7d"], default: "24h" } },
            { name: "limit", in: "query", schema: { type: "integer", default: 10 } }
          ],
          responses: { 200: { description: "Trending topics & entities", headers: rateLimitHeaders } }
        }
      },
      "/api/v1/entities/{name}": {
        get: {
          tags: ["Intelligence"],
          summary: "Entity profile, sentiment trend, co-occurring entities & articles",
          parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Entity profile" } }
        }
      },
      "/api/v1/recommendations/{userId}": {
        get: {
          tags: ["Recommendations"],
          summary: "Personalized Model A/B/C recommendations with MMR exploration & perspective balance",
          parameters: [
            { name: "userId", in: "path", required: true, schema: { type: "string" } },
            { name: "explore", in: "query", schema: { type: "number" } }
          ],
          responses: { 200: { description: "Ranked recommendations" } }
        }
      },
      "/api/v1/interactions/implicit": {
        post: {
          tags: ["Recommendations"],
          summary: "Record batched implicit signals (dwell, scroll, tts_listen, share)",
          responses: { 201: { description: "Batch recorded" } }
        }
      },
      "/api/v1/assistant/summarize": {
        post: {
          tags: ["AI Assistant"],
          summary: "Abstractive or extractive summary (short, medium, detailed, eli12, bullets)",
          responses: { 200: { description: "Generated summary" } }
        }
      },
      "/api/v1/assistant/chat/stream": {
        post: {
          tags: ["AI Assistant"],
          summary: "Streaming RAG conversational assistant over SSE with source citations",
          responses: { 200: { description: "text/event-stream response" } }
        }
      },
      "/api/v1/assistant/translate": {
        post: {
          tags: ["AI Assistant"],
          summary: "Cached 7-language translation (en, kn, hi, ta, te, mr, bn)",
          responses: { 200: { description: "Translated title & summary" } }
        }
      },
      "/api/v1/assistant/digest/{userId}": {
        get: {
          tags: ["AI Assistant"],
          summary: "Generate or fetch cached AI daily briefing",
          parameters: [{ name: "userId", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Digest payload" } }
        }
      },
      "/api/v1/reading/articles/{newsId}/fulltext": {
        get: {
          tags: ["Reading & Social"],
          summary: "Readability full-text extraction (cached in News.fullText)",
          parameters: [{ name: "newsId", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Extracted clean text & reading time" } }
        }
      },
      "/api/v1/social/comments/{newsId}": {
        get: {
          tags: ["Reading & Social"],
          summary: "List comments for an article (supports keyset cursor pagination)",
          parameters: [
            { name: "newsId", in: "path", required: true, schema: { type: "string" } },
            { name: "paginated", in: "query", schema: { type: "boolean" } },
            { name: "cursor", in: "query", schema: { type: "string" } }
          ],
          responses: { 200: { description: "Comments list or CursorPage" } }
        },
        post: {
          tags: ["Reading & Social"],
          summary: "Post a comment (runs 7-language automated moderation)",
          parameters: [{ name: "newsId", in: "path", required: true, schema: { type: "string" } }],
          responses: { 201: { description: "Comment created" } }
        }
      },
      "/api/v1/auth/login": {
        post: {
          tags: ["Auth & Security"],
          summary: "Sign in with password, TOTP 2FA / backup code, lockout & suspicious-device detection",
          responses: { 200: { description: "Authenticated session + CSRF cookie" } }
        }
      },
      "/api/v1/auth/2fa/setup": {
        post: {
          tags: ["Auth & Security"],
          summary: "Generate TOTP secret & offline SVG QR code",
          responses: { 200: { description: "TOTP setup payload" } }
        }
      },
      "/api/v1/auth/api-keys": {
        get: {
          tags: ["Auth & Security"],
          summary: "List personal API keys, plans & usage counters",
          responses: { 200: { description: "API keys list" } }
        },
        post: {
          tags: ["Auth & Security"],
          summary: "Create a scoped personal API key (plan: free or pro)",
          responses: { 201: { description: "API key created (raw secret shown once)" } }
        }
      },
      "/api/v1/developer/usage": {
        get: {
          tags: ["Developer Ecosystem"],
          summary: "Developer API usage dashboard (per-key minute/daily quota & plan status)",
          parameters: [{ name: "userId", in: "query", schema: { type: "string" } }],
          responses: { 200: { description: "Usage summary", content: jsonRef("ApiUsageSummary") } }
        }
      },
      "/api/v1/developer/webhooks": {
        get: {
          tags: ["Developer Ecosystem"],
          summary: "List registered HTTPS webhooks",
          parameters: [{ name: "userId", in: "query", schema: { type: "string" } }],
          responses: { 200: { description: "Webhooks list" } }
        },
        post: {
          tags: ["Developer Ecosystem"],
          summary: "Register an SSRF-checked HTTPS webhook for article.breaking, cluster.updated, or digest.ready",
          responses: { 201: { description: "Webhook created (HMAC secret shown once)", content: jsonRef("Webhook") } }
        }
      },
      "/api/v1/developer/webhooks/{webhookId}/deliveries": {
        get: {
          tags: ["Developer Ecosystem"],
          summary: "Inspect recent HMAC-signed webhook delivery attempts & retry status",
          parameters: [{ name: "webhookId", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Delivery logs" } }
        }
      },
      "/api/v1/feeds/latest.{format}": {
        get: {
          tags: ["Developer Ecosystem"],
          summary: "Output feed of latest news in RSS 2.0, Atom 1.0, or JSON Feed 1.1",
          parameters: [{ name: "format", in: "path", required: true, schema: { type: "string", enum: ["rss", "atom", "json"] } }],
          responses: { 200: { description: "RSS/Atom XML or JSON Feed 1.1" } }
        }
      },
      "/api/v1/feeds/topic/{topic}.{format}": {
        get: {
          tags: ["Developer Ecosystem"],
          summary: "Per-topic RSS 2.0, Atom 1.0, or JSON Feed 1.1",
          parameters: [
            { name: "topic", in: "path", required: true, schema: { type: "string" } },
            { name: "format", in: "path", required: true, schema: { type: "string", enum: ["rss", "atom", "json"] } }
          ],
          responses: { 200: { description: "Topic output feed" } }
        }
      },
      "/api/v1/feeds/entity/{name}.{format}": {
        get: {
          tags: ["Developer Ecosystem"],
          summary: "Per-entity RSS 2.0, Atom 1.0, or JSON Feed 1.1",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "format", in: "path", required: true, schema: { type: "string", enum: ["rss", "atom", "json"] } }
          ],
          responses: { 200: { description: "Entity output feed" } }
        }
      },
      "/api/v1/feeds/collection/{slug}.{format}": {
        get: {
          tags: ["Developer Ecosystem"],
          summary: "Per-public-collection RSS 2.0, Atom 1.0, or JSON Feed 1.1 (private returns 404)",
          parameters: [
            { name: "slug", in: "path", required: true, schema: { type: "string" } },
            { name: "format", in: "path", required: true, schema: { type: "string", enum: ["rss", "atom", "json"] } }
          ],
          responses: { 200: { description: "Collection output feed" }, 404: { description: "Private or missing collection" } }
        }
      },
      "/api/v1/newsletters/subscribe": {
        post: {
          tags: ["Developer Ecosystem"],
          summary: "Subscribe to topic newsletters with double opt-in & opt-in open/click tracking",
          responses: { 201: { description: "Pending confirmation email dispatched" } }
        }
      },
      "/api/v1/newsletters/confirm": {
        get: {
          tags: ["Developer Ecosystem"],
          summary: "Confirm double opt-in newsletter subscription",
          parameters: [{ name: "token", in: "query", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Subscription confirmed" } }
        }
      },
      "/api/v1/newsletters/unsubscribe": {
        get: {
          tags: ["Developer Ecosystem"],
          summary: "One-click newsletter unsubscribe",
          parameters: [{ name: "token", in: "query", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Unsubscribed" } }
        }
      },
      "/api/v1/sync/tombstones": {
        get: {
          tags: ["Notifications & Sync"],
          summary: "Fetch content takedown tombstones for Service Worker & offline vault sync",
          parameters: [{ name: "since", in: "query", schema: { type: "string", format: "date-time" } }],
          responses: { 200: { description: "Tombstones list" } }
        }
      },
      "/api/v1/events/stream": {
        get: {
          tags: ["Notifications & Sync"],
          summary: "Server-Sent Events (SSE) stream for breaking alerts & takedowns",
          responses: { 200: { description: "text/event-stream" } }
        }
      },
      "/api/v1/multimedia/audio-briefing/{userId}": {
        get: {
          tags: ["Multimedia & Polish (v4.0)"],
          summary: "Generate podcast-style daily audio briefing with chapter markers & downloadable transcript",
          parameters: [{ name: "userId", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Audio briefing chapters & transcript" } }
        }
      },
      "/api/v1/multimedia/videos": {
        get: {
          tags: ["Multimedia & Polish (v4.0)"],
          summary: "List video / YouTube news items with privacy-enhanced nocookie embed URLs",
          responses: { 200: { description: "Video news items" } }
        }
      },
      "/api/v1/multimedia/youtube/channel": {
        post: {
          tags: ["Multimedia & Polish (v4.0)"],
          summary: "Register a YouTube channel Atom RSS feed as a video publisher",
          responses: { 201: { description: "YouTube channel registered" } }
        }
      },
      "/api/v1/multimedia/videos/{newsId}/summarize": {
        post: {
          tags: ["Multimedia & Polish (v4.0)"],
          summary: "Summarize a video news transcript via LLM or extractive fallback",
          parameters: [{ name: "newsId", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Video transcript summary" } }
        }
      },
      "/api/v1/multimedia/explainers/{clusterId}": {
        get: {
          tags: ["Multimedia & Polish (v4.0)"],
          summary: "Cached Story Explainer (Background, Key Players, Timeline, What to Watch Next) auto-regenerated as cluster grows",
          parameters: [{ name: "clusterId", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Story Explainer payload" } }
        }
      },
      "/api/v1/multimedia/wrapped/{userId}": {
        get: {
          tags: ["Multimedia & Polish (v4.0)"],
          summary: "Personal Weekly Wrapped or Year in News report with bias balance, languages & share card",
          parameters: [
            { name: "userId", in: "path", required: true, schema: { type: "string" } },
            { name: "period", in: "query", schema: { type: "string", enum: ["weekly", "yearly"], default: "weekly" } }
          ],
          responses: { 200: { description: "Wrapped report" } }
        }
      },
      "/api/v1/multimedia/gamification/{userId}": {
        get: {
          tags: ["Multimedia & Polish (v4.0)"],
          summary: "Gamification v2 profile: weekly challenges, Fact-Checker/Polyglot/Explorer badge families & league tier",
          parameters: [{ name: "userId", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Gamification v2 profile" } }
        }
      },
      "/api/v1/multimedia/leaderboard": {
        get: {
          tags: ["Multimedia & Polish (v4.0)"],
          summary: "Opt-in privacy-safe league leaderboard (alias-only, zero PII)",
          responses: { 200: { description: "Leaderboard entries" } }
        }
      },
      "/api/v1/admin/analytics/overview": {
        get: {
          tags: ["Admin & Ops"],
          summary: "MongoDB aggregation pipelines: DAU/WAU/MAU, cohorts, funnel, segments & top content",
          responses: { 200: { description: "Executive analytics overview" } }
        }
      },
      "/api/v1/admin/queues": {
        get: {
          tags: ["Admin & Ops"],
          summary: "Background queue status (BullMQ / local DLQ), cache stats & SSE EventBus mode",
          responses: { 200: { description: "Queues & scaling status" } }
        }
      },
      "/api/v1/admin/audit-logs": {
        get: {
          tags: ["Admin & Ops"],
          summary: "Filtered security & moderation audit logs",
          responses: { 200: { description: "Audit log list" } }
        }
      }
    }
  };
}
