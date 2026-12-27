# AI NewsHub v3.14 — Production-Grade, Horizontally Scalable, Security-Hardened AI News PWA

A production-grade, horizontally scalable, observable, security-hardened, MongoDB-powered **Progressive Web App (PWA)** news ecosystem with a complete **Developer Platform** and **Cloud-Native CI/CD & Kubernetes** stack built with **Node.js 22**, **Express**, **MongoDB/Mongoose**, **Redis** (optional), **Nginx**, **Service Workers**, and **vanilla ES Modules**.

---

## Core Capabilities (v3.14)

### Production Observability, Health Probes, CI/CD, Kubernetes, Backups & CHAOS Resilience
- **Prometheus `/metrics`, Request IDs, Optional OpenTelemetry & Sentry (`observabilityService.js`, `requestContext.js`)**: Exposes standard Prometheus `0.0.4` text metrics at `/metrics` and `/api/v1/metrics` (HTTP latency histogram `ainewshub_http_request_duration_seconds`, status counters, SSE active connections, per-queue depth, LLM call outcomes, cache hit ratio, memory/uptime). Propagates `X-Request-Id` and W3C `X-Trace-Id` via `AsyncLocalStorage` into every JSON log entry, with optional OpenTelemetry OTLP tracing (`OTEL_EXPORTER_OTLP_ENDPOINT`) and optional Sentry (`SENTRY_DSN`).
- **Kubernetes/Docker Health Probes (`/healthz` & `/readyz`)**: Liveness (`/healthz`, always `200` while event loop is alive) and readiness (`/readyz`, verifies MongoDB + Redis fallback + queue health, returning `503` when MongoDB is down), wired directly into `Dockerfile` `HEALTHCHECK` (non-root `USER node`) and `docker-compose.yml`.
- **Coverage Thresholds, Contract Tests, Fixture Factory & Playwright E2E**: Native coverage enforcement (`npm run test:coverage` + `.c8rc.json`), OpenAPI 3.1 contract verification (`backend/tests/contract.test.js`), fixture mutation helper (`backend/tests/helpers/factory.js`), Playwright end-to-end flows (`e2e/app.spec.js`), and graceful-degradation tests (`backend/tests/productionGrade.test.js`).
- **Hardened CI/CD & Supply-Chain Security**: GitHub Actions matrix (Node `22` + `24`), npm caching, coverage checks, Gitleaks secret scanning, Docker build + **Trivy** vulnerability scan + **GHCR** push on `v*` tags (`.github/workflows/ci.yml`), **CodeQL** static analysis (`.github/workflows/codeql.yml`), **Dependabot** (`.github/dependabot.yml`), and **semantic-release** (`.releaserc.json` + `CHANGELOG.md`).
- **Cloud-Native Deployment & Atlas Guide**: One-click **Render** (`render.yaml`), **Railway** (`railway.json`), full **Kubernetes** manifests (`k8s/{configmap,secret.example,deployment,service,ingress,hpa}.yaml`), and MongoDB Atlas + `$vectorSearch` guide (`docs/DEPLOYMENT.md`).
- **Scheduled Verified Backups, Optional S3 Upload & Dry-Run Restore (`backup.js`, `restore.js`)**: SHA-256 checksummed snapshots with configurable retention pruning (`BACKUP_RETENTION_DAYS`), optional S3 upload (`BACKUP_S3_BUCKET`), and verified `npm run restore -- <file> --dry-run` / `--apply`.
- **CHAOS Engineering Runbook (`docs/CHAOS_CHECKLIST.md`)**: Documents verified graceful degradation behaviors when MongoDB, Redis, LLM providers, SMTP, or S3 are unreachable.

### Developer Ecosystem (OpenAPI 3.1, Public API Plans, Webhooks, Output Feeds, Widgets, Newsletters & SDK)
- **OpenAPI 3.1 Spec & Self-Hosted CSP-Safe Swagger UI (`/api/docs`)**: Dynamically generated **OpenAPI 3.1.0** specification (`openapiService.js`) served at `/api/docs/openapi.json` and `/api/v1/openapi.json`, paired with a 100% self-hosted, zero-CDN, CSP-compliant interactive Swagger UI (`frontend/docs/`) featuring endpoint filtering, `X-API-Key` authorization, live **"Try it out"** testing, and one-click `openapi.json` download.
- **Public Read-Only API Tier & Usage Plans (`free` / `pro`)**: Extends Day 10 Personal API Keys (`ApiKey` model, `apiKeyService.js`) with **Free** (`60 req/min`, `1,000 req/day`) and **Pro** (`600 req/min`, `50,000 req/day`) usage plans, standard **`X-RateLimit-Limit`**, **`X-RateLimit-Remaining`**, **`X-RateLimit-Reset`**, **`X-RateLimit-Plan`** (and `Retry-After` on `429`) headers, and a live **API Usage Dashboard** (`GET /api/v1/developer/usage` + Developer Portal modal).
- **HMAC-SHA256 Signed HTTPS Webhooks (`Webhook`, `WebhookDelivery`, `webhookService.js`)**: Users register HTTPS endpoints for `article.breaking`, `cluster.updated`, and `digest.ready` events with strict **SSRF protection** (blocks HTTP, loopback, RFC 1918, metadata `169.254.169.254`, IPv6 ULA, `.local`/`.internal`), `X-AINewsHub-Signature: t=<ts>,v1=<hmac>` signing + constant-time verification, exponential-backoff retries, and persistent delivery logs.
- **Output Feeds — RSS 2.0, Atom 1.0 & JSON Feed 1.1 (`feedExportService.js`)**: Standards-compliant, XML-safe output feeds for latest news, per-topic (`/api/v1/feeds/topic/:topic.{rss,atom,json}`), per-entity (`/api/v1/feeds/entity/:name.{rss,atom,json}`), and per-public-collection (`/api/v1/feeds/collection/:slug.{rss,atom,json}`, strictly `404` on private collections).
- **Embeddable News Widgets (`frontend/widget/`)**: Drop-in themeable **Latest News** and **Trending** widgets via both a zero-leak **Shadow DOM** `<script>` snippet (`/widget/ainewshub-widget.js`) and a **CSP-safe `<iframe>`** endpoint (`/widget/embed.html` with `frame-ancestors *` scoped strictly to `/widget/`).
- **Privacy-Respecting Topic Newsletter Builder (`NewsletterSubscription`, `NewsletterTemplate`, `newsletterService.js`)**: Double opt-in topic subscriptions, admin template editor + HTML/text live preview, campaign dispatch, one-click unsubscribe, and strictly **opt-in** open pixel (`1×1` GIF) & click tracking (disabled by default unless explicitly opted in).
- **JavaScript SDK & Multi-Language Snippets (`/sdk`)**: Zero-dependency ES Module client (`sdk/ainewshub.js`, `AINewsHubClient`) inspecting `X-RateLimit-*` headers, plus runnable `sdk/examples/curl-examples.sh` and `sdk/examples/python_example.py` (with Python HMAC webhook verifier).

### Horizontal Scaling, Distributed Caching, Background Queues & Performance Optimization
- **Optional Redis Cache with Bounded In-Memory LRU Fallback (`cacheService.js`)**: Connects to Redis (`REDIS_URL` via optional `ioredis`) and transparently falls back to a bounded in-memory `LruCache` (`CACHE_MAX_ENTRIES=500`) with TTL expiration and **tag-based invalidation**. Caches feeds (`30s`), search results (`60s`), trending (`120s`), digests (`300s`), and translations (`3600s`), invalidating tags automatically on publish, delete, RSS sync, and takedown.
- **Background Job Queues with Optional BullMQ & Dead-Letter Handling (`queueService.js`)**: Supports `rss-fetch`, `embedding-generation`, `translation`, `digest-generation`, and `notification-dispatch` using BullMQ when `REDIS_URL` + `bullmq` are available, or an in-process `LocalJobQueue` fallback with identical exponential-backoff retry semantics (`QUEUE_MAX_ATTEMPTS=3`) and Dead-Letter Queue (DLQ) replay (`GET /api/v1/admin/queues`, `POST /api/v1/admin/queues/:queueName/retry-dlq`).
- **Multi-Instance SSE EventBus (`eventBus.js`)**: Optional Redis Pub/Sub adapter (`ainewshub:sse:events`) with per-instance `sourceInstanceId` deduplication so breaking alerts and takedown events fan out across all horizontally scaled app replicas.
- **Database Tuning & Keyset (Cursor) Pagination (`utils/pagination.js`, `scripts/explain-queries.js`)**: Compound, weighted text (`news_text_search`), and partial (`news_breaking_partial`, `comment_pending_appeals_partial`) MongoDB indexes; `.lean()` + projections; `.explain("executionStats")` audit CLI (`npm run db:explain`); and O(1) **cursor (keyset) pagination** (`?cursor=<token>&limit=...` / `?paginated=true` + `X-Next-Cursor`) on feeds and comments handling duplicate timestamps cleanly.
- **HTTP Compression, ETag/304 & Immutable Asset Caching (`httpOptimize.js`, `scripts/build-static-manifest.js`)**: Zero-dependency Node native `zlib` Brotli (`br`) & `gzip` compression, weak `ETag` + `Last-Modified` (`304 Not Modified`) on JSON `GET` endpoints, `npm run build:assets` content-hashed static asset manifest (`Cache-Control: public, max-age=31536000, immutable`), and HTTP/2 + TLS 1.3 reverse-proxy notes in `nginx/nginx.conf`.
- **Nginx Reverse Proxy, Redis & Multi-Replica Docker Compose (`nginx/nginx.conf`, `docker-compose.yml`)**: Full `mongo` + `redis` + scaled `app` + `nginx` stack ready for `docker compose up -d --build --scale app=3` with SSE buffering disabled (`proxy_buffering off`).
- **k6 Load Test Suite & Benchmark Template (`/loadtest`)**: Ready-to-run k6 scripts (`feed.k6.js`, `search.k6.js`, `sse.k6.js`) and `REPORT_TEMPLATE.md` tracking `p50` / `p95` / `p99` latency, RPS, error rates, and 1-vs-3 replica scaling gains.

### Executive Analytics, Automated Multilingual Moderation, Feature Flags & Content Takedowns
- **MongoDB Aggregation Analytics Suite (`adminAnalyticsService.js`)**: Computes **DAU / WAU / MAU** + daily active trend, weekly signup **retention cohorts** (`Week 0`–`Week 4`), **top articles / publishers / topics**, **language & region splits**, **session length** (`avg`, `median`, `p90`, duration buckets), and the **conversion funnel** (`View → Summary → Read → Share`) via MongoDB aggregation pipelines (`GET /api/v1/admin/analytics/*`), with formula-safe **CSV export**.
- **Dependency-Free SVG Admin Dashboard (`adminSuiteRenderer.js`)**: Renders interactive CSP-compliant SVG bar charts, horizontal funnel charts, reputation sparklines, KPI tiles, a **date-range picker**, **CSV export**, and one-click **Send Weekly Report** inside the Admin & Ops console.
- **Automated 7-Language Comment Moderation, Shadow-Ban & Appeals (`moderationService.js`)**: Scores comments for profanity, toxicity, harassment, and link/promotional spam across all **7 supported languages** (`en`, `kn`, `hi`, `ta`, `te`, `mr`, `bn`, plus Latin transliterations) with optional LLM enrichment (`ENABLE_LLM_MODERATION=true`). Auto-hides comments above `MODERATION_AUTO_HIDE_THRESHOLD` (default `0.7`), supports stealth **shadow-banning** (`PATCH /api/v1/admin/users/:userId/shadow-ban`), and provides a full author **appeal flow** (`POST /api/v1/social/comments/:commentId/appeal` → `POST /api/v1/admin/moderation/appeals/:commentId`).
- **Publisher Quality Dashboard & Auto-Disable Failing Feeds (`rssService.js` + `reputationService.js`)**: Tracks ingestion success rate, average latency, duplicate rate, error logs, and `reputationHistory` trends per publisher (`GET /api/v1/admin/publishers/quality`). Automatically disables feeds failing `RSS_MAX_CONSECUTIVE_FAILURES` (default `5`) consecutive runs, emits admin notifications & audit events, and supports one-click feed re-enablement.
- **Feature Flags & Percentage Rollout (`FeatureFlag` model, `featureFlagService.js`, `frontend/js/featureFlags.js`)**: Deterministic SHA-256 `0–100%` rollout bucketing and role targeting (`reader`, `editor`, `admin`), Admin CRUD UI, public evaluation endpoint (`GET /api/v1/flags/evaluate`), and a tiny client helper `isEnabled(flagKey)`.
- **Scheduled Weekly Admin Email Reports (`reportService.js`)**: Generates weekly executive & moderation summaries (`weeklyAdminReport.html`/`.txt`) delivered via `mailService.js` on a configurable schedule (`ENABLE_WEEKLY_ADMIN_REPORT`, `WEEKLY_REPORT_INTERVAL_HOURS=168`) or on demand (`POST /api/v1/admin/reports/weekly/send`).
- **Content Takedown Workflow & Tombstone Sync (`Tombstone` model, `takedownService.js`, `swStrategies.js`)**: Editors/admins can unpublish or flag an article with a reason (`POST /api/v1/admin/takedown/:newsId`), immediately removing unpublished stories from feeds/search (`410 Gone`), invalidating translation/LLM caches, broadcasting SSE `takedown` events, and propagating **Tombstones** (`GET /api/v1/sync/tombstones`) so the Service Worker and offline vault purge cached copies automatically.

### Hardened Authentication, Multi-Factor Sign-In, Scoped API Keys & Security Audit Log
- **Two-Factor Authentication (TOTP + Hashed Backup Codes)**: RFC 6238 TOTP authenticator setup (`totpService.js`) with offline SVG QR code data URL (zero third-party QR requests), `±1` step (`±30s`) clock-skew tolerance, SHA-256 hashed single-use backup codes, login enforcement, and optional `REQUIRE_ADMIN_2FA=true` mandatory-for-admin policy.
- **OAuth / OIDC Sign-In (Google & GitHub)**: Env-configured Google & GitHub OAuth 2.0 flows (`oauthService.js`) with HMAC-signed `state` verification and **verified-email-only** account linking (unverified emails are blocked from hijacking existing accounts).
- **WebAuthn / Passkeys (Optional)**: Biometric/hardware passkey registration and sign-in (`webauthnService.js`) dynamically loading `@simplewebauthn/server` when installed, with graceful offline fallback when absent.
- **Account Lockout, Progressive Delay & Suspicious Login Alerts**: Tracks consecutive failed sign-ins (`lockoutService.js`), applies escalating progressive delays (`0 → 500 → 1500 → 3000 → 5000 ms`), locks accounts after `AUTH_MAX_FAILED_ATTEMPTS` (default `5`, returns `423 Locked` for `AUTH_LOCKOUT_MINUTES=15`), detects new device/IP fingerprints, emails `suspiciousLogin` security alerts, and exposes a **Trusted Devices** revocation manager in the Account modal.
- **Double-Submit CSRF Protection**: Issues `ainewshub_csrf` readable cookies alongside `HttpOnly` session cookies and enforces `timingSafeEqual` matching against `X-CSRF-Token` on all cookie-authenticated state-changing requests (`csrfDoubleSubmitGuard`) in addition to Fetch Metadata (`Sec-Fetch-*`).
- **Personal Scoped API Keys (`ApiKey` model)**: SHA-256 hashed at rest (`anh_live_...` shown once), scoped (`read` / `write`) with automatic `403` scope enforcement, per-key sliding-window rate limits (`429`), `lastUsedAt` tracking, and instant revocation (`401`).
- **Security Audit Log (`AuditLog` model)**: Records admin and security-sensitive events (`role_change`, `article_delete`, `factcheck_override`, `login_success`, `login_failed`, `login_locked`, `suspicious_login`, `totp_enabled`, `oauth_login`, `api_key_created/revoked`) with IP, user-agent, actor, and diff; TTL-governed retention (`AUDIT_LOG_TTL_DAYS=90`), Admin UI filter controls, and formula-injection-safe CSV export (`GET /api/v1/admin/audit-logs/export`).
- **Security Headers, Dependency Check & Secret Scanning CI**: Strict `Permissions-Policy` (`camera=(), geolocation=(), microphone=(self), payment=(), usb=(), interest-cohort=()`), `COOP` (`same-origin-allow-popups`), `CORP` (`same-origin`), `Referrer-Policy` (`strict-origin-when-cross-origin`), dependency & secret hygiene script (`npm run security:check`), and `gitleaks/gitleaks-action@v2` in `.github/workflows/ci.yml`.

### Full PWA, Mobile-First UX, WCAG 2.2 AA Accessibility & Performance
- **Installable PWA (`manifest.webmanifest` + Install Prompt)**: Full Web App Manifest with `192×192`, `512×512`, `maskable`, and SVG icons (`frontend/icons/`), 4 app shortcuts (`For You`, `Search`, `Digest`, `Saved`), theme colors, and an accessible install prompt banner (`frontend/js/pwa.js`).
- **Advanced Service Worker Strategies & Background Sync (`sw.js` + `swStrategies.js`)**: Versioned caches (`ai-newshub-static-v3.14`, `ai-newshub-feed-v3.14`), **Cache-First** for static assets, **Stale-While-Revalidate** for news/recommendation/trending feeds, **Network-First** with standalone `/offline.html` fallback for navigations, **Background Sync** (`ai-newshub-sync-actions`) replaying queued offline bookmarks/reactions/comments/feedback, and **Tombstone Sync** (`ai-newshub-tombstones`) purging unpublished articles from offline caches.
- **Mobile-First Interactions (`frontend/js/mobileUx.js`)**: Responsive bottom navigation bar for all 8 core tabs (`<= 820px`), touch swipe gestures on cards (swipe right = bookmark, swipe left = not interested), pull-to-refresh at top of feed, and `IntersectionObserver` infinite scroll with shimmer skeleton loaders.
- **WCAG 2.2 AA Accessibility & Keyboard Power Navigation (`frontend/js/keyboard.js`)**: Skip links (`Skip to main content`, `Skip to navigation`), automatic `<dialog>` focus restoration, `aria-live="assertive"` SSE breaking alerts, keyboard shortcuts (`j`/`k` navigate, `s` save, `o` Reader Mode, `/` search, `?` shortcuts help dialog), `prefers-reduced-motion`, WCAG AA color tokens, **High-Contrast** theme (`data-contrast="high"`), and **Dyslexia-Friendly** font toggle (`data-dyslexia-font="true"`).
- **Performance Budget & Lighthouse CI**: Heavy views (`analyticsRenderer`, `ecosystemRenderer`, `notifications`, `onboarding`, `readerMode`, `collections`, `shareCard`) are lazy-loaded via dynamic `import()`, article thumbnails use `loading="lazy" decoding="async"` with responsive `sizes`, and `.github/workflows/ci.yml` includes a non-blocking **Lighthouse CI** audit (`lighthouserc.json`, targeting PWA 100, Accessibility 95+, Performance 90+).

### AI & NLP Intelligence
- **Premium Reading Experience (Readability, Reader Mode, Highlights, Collections, Export & Share Cards)**:
  - **Full-Text Readability Extraction (`readabilityService.js`)**: Uses `@mozilla/readability` + `jsdom` (with SSRF protection reused from `rssService.js` and a zero-dependency offline HTML fallback) to extract clean paragraphs, lead image (`og:image`/`twitter:image`), byline, and reading time, caching results in `News.fullText`.
  - **Distraction-Free Reader Mode UI (`frontend/js/readerMode.js`)**: Customizable font family (`Serif`, `Sans`, `Mono`), font size (`Small`–`XL`), line spacing (`Compact`, `Comfortable`, `Airy`), column width (`Narrow`, `Medium`, `Wide`), `Light` / `Sepia` / `Dark` themes, and a live reading progress bar.
  - **Color Highlights & Personal Notes (`Annotation` model)**: Select text inside Reader Mode to save color-coded highlights (`yellow`, `green`, `blue`, `pink`, `purple`) with notes, enforced by strict owner-only access (`403` on unauthorized edit/delete), cached offline, and synced across devices via `/api/v1/sync/:userId`.
  - **Drag-and-Drop Collections & Public Slug Sharing (`Collection` model, `frontend/js/collections.js`)**: Create named reading folders, reorder articles via HTML5 drag-and-drop (`PATCH /api/v1/collections/:id/reorder`), and optionally publish a shareable slug (`/?collection=<slug>` -> `GET /api/v1/collections/public/:slug`) with strict privacy (private collections return `404`).
  - **Read-Later Queue with Total Reading Time**: `GET /api/v1/reading/queue/:userId` computes total estimated reading time (`"You have 42 min of reading"`).
  - **Markdown & PDF Export (`exportService.js`)**: Download any collection (with highlights) or all reader highlights as `.md` or standards-compliant `.pdf` (zero external binary dependencies).
  - **Shareable Summary Cards (`frontend/js/shareCard.js`)**: Generates high-DPI `1200×630` PNG cards on HTML5 `<canvas>` (plus `GET /api/v1/reading/articles/:newsId/share-card.svg`) displaying headline, summary, credibility score badge, and tone/bias label.
- **Model C Recommendation Engine, Diversity Control & Offline Evaluation Harness**:
  - **Time-Decayed Per-User Interest Vector (`User.interestProfile`)**: Builds an L2-normalized embedding vector from read, liked, bookmarked, dwell-time, scroll-depth, TTS-listen, share, and calibration-swipe articles with exponential time decay ($2^{-\Delta t / H}$, configurable `RECSYS_HALF_LIFE_DAYS`, default `14` days) and incremental updates on every engagement.
  - **Batched Implicit Signal Tracking**: Client-side tracker (`frontend/js/implicitTracker.js`) captures dwell time, scroll depth, TTS listen durations, and shares and flushes batches to `POST /api/v1/interactions/implicit`.
  - **Cold-Start Onboarding & 10-Card "Swipe to Teach"**: First-login topic/publisher/language picker + interactive 10-card calibration deck (`GET`/`POST /api/v1/recommendations/:userId/onboarding`, `frontend/js/onboarding.js`) builds the initial Model C interest vector immediately.
  - **MMR Diversity Re-Ranking & Filter-Bubble Control**: Maximal Marginal Relevance (`mmrRerank`) controlled by a live **Familiar ↔ Explore** user slider (`preferences.explorationWeight`), paired with a **Perspective Balance** meter displaying editorial bias (`Factual / Neutral`, `Slight Framing`, `Opinion / Editorial`) and tone spread.
  - **Explainable Recommendations**: Cards show concrete reasons such as `"Because you read \"<Title>\""` and `"Trending in your city (<City>)"`.
  - **Offline Evaluation Harness & 3-Arm A/B/C Experimentation**: `backend/scripts/evaluate-recsys.js` (`npm run eval:recsys`) and `GET /api/v1/admin/evaluation` compute `Precision@k`, `Recall@k`, `NDCG@k`, `Coverage`, and `Diversity` comparing **Model A**, **Model B**, and **Model C**, rendered in the Admin Console alongside deterministic SHA-256 3-arm bucketing and CTR + dwell lift metrics.
- **Multi-Channel Notifications (Web Push, Email, Telegram & In-App)**:
  - **Web Push (VAPID)**: Per-device push subscriptions (`PushSubscriptions` collection) via `POST /api/v1/push/subscribe`, `POST /api/v1/push/unsubscribe`, and `GET /api/v1/push/vapid-public-key`, powered by `web-push` with graceful dev/offline fallback and Service Worker `push` + `notificationclick` handlers in `frontend/sw.js`.
  - **Email Service & Templates (`backend/templates/`)**: Nodemailer SMTP integration (`mailService.js`) with Ethereal/console fallback in dev, sending escaped HTML + plain-text emails for account verification, password resets, breaking alerts, and scheduled personalized digests with RFC 8058 `List-Unsubscribe` headers.
  - **Optional Telegram Bot (`TELEGRAM_BOT_TOKEN`)**: Signed `/start <token>` account linking flow, `/digest` daily briefing, `/search <query>` semantic/keyword search via webhook (`POST /api/v1/telegram/webhook`), and breaking alert delivery.
  - **Per-User Preferences Matrix & Controls**: Channel × category matrix (`inApp`, `push`, `email`, `telegram` × `breaking`, `digest`, `replies`, `followed`), timezone-aware quiet hours (supporting overnight wrap-around windows like `22:00–07:00` in `Asia/Kolkata`), `maxPerDay` delivery cap, and HMAC-signed one-click unsubscribe links (`GET`/`POST /api/v1/notifications/unsubscribe`).
  - **Dispatcher with Dedupe & Retry Queue**: `notificationDispatcher.js` deduplicates by `{ userId, channel, category, storyKey }` (`NotificationDeliveries` collection) so the same story is never sent twice, and retries failed deliveries with exponential backoff + dead-letter tracking.
  - **Notification Settings & In-App Notification Center UI**: Dedicated **Notification Settings** tab (`frontend/js/notifications.js`) and upgraded **In-App Notification Center** modal with All/Unread filter tabs, per-item read/unread toggle, and Mark All Read.
- **Multilingual Intelligence, Regional RSS Feeds & Voice Features**:
  - **Automatic Language Detection**: Detects `en`, `kn`, `hi`, `ta`, `te`, `mr`, and `bn` on every ingested/created/seeded article via Unicode script ranges, Devanagari Hindi/Marathi disambiguation (`ळ`/`ऱ` + markers), and character 3-gram fallback, storing `News.language`.
  - **Regional RSS Publishers & Custom Feeds**: Configurable native regional RSS publishers in `backend/data/regionalFeeds.js` for Kannada (`Prajavani`), Hindi (`Dainik Jagran`), Tamil (`Dinamalar`), Telugu (`Eenadu`), Marathi (`Loksatta`), and Bengali (`Anandabazar Patrika`), plus a UI form and API (`POST /api/v1/publishers`) for users to add custom regional RSS feeds.
  - **Persistent MongoDB Translation Cache (`Translations`)**: Caches translated titles and summaries by `{ articleId, lang, summaryLevel }` so the same article is never translated twice (optional `LIBRETRANSLATE_URL`, zero-API-key offline fallback).
  - **Cross-Lingual Embedding Clustering**: Bridges Indic scripts to shared semantic vectors (`normalizeIndicToLatin` + Day 1 embeddings) so Kannada and English stories about the same event cluster automatically (`evaluateCrossLingualClusterMatch`).
  - **Reading Languages & Phonetic Transliteration Search**: Users configure `preferences.readingLanguages` for automatic feed filtering; phonetic Latin queries (e.g., `bengaluru`) automatically expand to regional scripts (`ಬೆಂಗಳೂರು`, `बेंगलुरु`) in search and via `GET /api/v1/assistant/transliterate`.
  - **Full UI Localization (i18n) & Voice Controls**: 7 key-parity locale bundles (`frontend/js/i18n/{en,kn,hi,ta,te,mr,bn}.json`) with a `t()` helper and live interface language switcher, **Web Speech Recognition** voice search with regional locale picker (`frontend/js/voice.js`), and hands-free **"Read My Digest (Top 5)"** sequential TTS playback queue (`speakQueue`).
- **Explainable Fact-Checking, Claim Extraction & Source Reputation**: Extracts checkable claims (numbers, quotes, named entities, superlatives), looks up published verdicts via optional **Google Fact Check Tools API** (`FACTCHECK_API_KEY`) with automatic offline fallback to a seeded `FactChecks` MongoDB collection, computes cross-source publisher corroboration across clusters + semantic similarity, flags shortened URLs / mismatched domains / missing publish dates, scores nightly `Publisher.reputation` (`0–100`), renders an expandable **"Why this score?"** 6-factor weighted bar breakdown, and supports RBAC-guarded **Editor/Admin verdict overrides** with audit history.
- **Entity & Topic Intelligence + India Gazetteer**: Extracts Named Entities (`PERSON`, `ORG`, `LOCATION`, `EVENT`), TF-IDF keywords + auto-assigned subtopics (`topics[]`), and geographic metadata (`geo { country, state, city, lat, lng }`) using a deterministic rule + India-focused gazetteer (25 states & 36+ major cities including **Bengaluru**, **Mysuru**, **Mangaluru**, and **Hubballi**), with optional Day 2 LLM enrichment when `LLM_PROVIDER != none`.
- **Time-Decayed Trending Engine & Entity Pages**: Exponential half-life velocity scoring (`GET /api/v1/trending?window=24h|7d`) powers a live **Trending Ticker** (`24h`/`7d` toggle), while **Entity Pages** (`GET /api/v1/entities/:name` + modal UI) render entity profiles, sentiment trends over time, co-occurring entities, and related coverage.
- **Local News Mode ("Near me / My city")**: Users select and persist their home state/city in `preferences.location`; feeds boost matching city (`+8`) and state (`+4.5`) stories and support local-only filtering across both For You and Explore views.
- **Pluggable LLM Layer & Prompt-Injection Defense**: Optional real LLM integration via `backend/services/llm/` supporting **Ollama** (local), **OpenAI-compatible**, **Anthropic**, and **`none`** (zero-API-key extractive fallback). Features a 7-day MongoDB response cache (`LlmCache`), per-user daily quotas (`LlmQuota`, default `30`/day), admin-visible LLM usage counters, and prompt-injection defense that strips injected directives and isolates untrusted article text in delimiters.
- **Abstractive & Extractive Summarization**: `Short`, `Medium`, `Detailed`, **Explain like I'm 12** (`eli12`), and **Bullet takeaways** (`bullets`) summaries via `POST /api/v1/assistant/summarize`, falling back gracefully to local extractive logic on `'none'`, timeout, or provider error.
- **RAG Conversational Assistant with Streaming & Clickable Citations**: Retrieves top-k articles using vector embeddings, grounds answers with inline source IDs, streams responses live over SSE (`POST /api/v1/assistant/chat/stream`), and renders clickable source citation chips in the UI.
- **Semantic & Hybrid Vector Search**: Local embeddings via `@xenova/transformers` (`Xenova/all-MiniLM-L6-v2`) by default, with optional OpenAI-compatible or Ollama providers (`EMBEDDING_PROVIDER`, `EMBEDDING_URL`, `EMBEDDING_MODEL`) and a deterministic offline fallback so the app runs with zero API keys. Supports in-memory cosine similarity search, optional MongoDB Atlas `$vectorSearch` (`ATLAS_VECTOR_INDEX`), and **Hybrid** ranking (`0.6 semantic + 0.4 keyword`).
- **Related Articles & Story Clustering**: Automatic embedding generation on seed, RSS ingest, NewsAPI fetch, and article publish powers a **Related Articles** section in the article reader modal, **More like this** discovery on every card, and embedding-augmented Jaccard story clustering (`CL-*`) with chronological story evolution timelines and side-by-side comparison tables.
- **Regional Multi-Language Translation & Persistent Cache**: Built-in translation for **English**, **Kannada (ಕನ್ನಡ)**, **Hindi (हिन्दी)**, **Tamil (தமிழ்)**, **Telugu (తెలుగు)**, **Marathi (मराठी)**, and **Bengali (বাংলা)** backed by the MongoDB `Translations` cache collection (with optional `LIBRETRANSLATE_URL` bridge).
- **Text-to-Speech (TTS) & Hands-Free Digest Queue**: Browser Web Speech API playback with Play/Pause/Next/Stop, language-matched voices, adjustable speeds (`0.75x`, `1.0x`, `1.25x`, `1.5x`, `2.0x`), and hands-free **Read My Digest (Top 5)** sequential story queuing.
- **AI Daily Digests**: Personalized Morning Briefings and Evening Catch-Up digests tailored to reader interests.
- **Sentiment & Emotion Analysis**: Polarity (`Positive`, `Negative`, `Neutral`, `Analytical`) plus emotion tags (`Optimism`, `Concern`, `Urgency`, `Curiosity`, `Trust`).
- **Fake News & Bias Auditing**: Automated clickbait/credibility scoring (`Verified`, `Corroborated`, `Needs Review`, `Low Credibility`) and bias neutrality framing (`Factual / Neutral`, `Slight Framing`, `Opinion / Editorial`).

### Personalization, Social & Real-Time Features
- **3-Arm Personalized Recommendations & A/B/C Testing**: Combines Content-Based (`Model A`), Hybrid Collaborative + Content (`Model B`), and Time-Decayed Embedding + MMR (`Model C`) ranking with deterministic SHA-256 user bucketing, CTR + dwell lift analytics, and offline IR evaluation.
- **Feedback Loop**: `Relevant`, `Fewer Like This`, `Not Interested`, and `Block Publisher` controls actively adapt recommendations.
- **Advanced & Semantic Search**: Toggleable **Semantic** vector search, **Hybrid (Semantic + Keyword)** blending, **More like this** card button, plus filters for publisher, author, date range, category, and sorting (`Hybrid`, `Relevance`, `Newest`, `Oldest`, `Credibility`, `Title`).
- **Social Engagement & Gamification**: Threaded comments, reactions (`Insightful`, `Agree`, `Surprising`, `Concern`), content reporting, daily reading goals, streaks, XP, and unlockable badges.
- **Breaking News Alerts (SSE)**: Real-time Server-Sent Events (`/api/v1/events/stream`) push breaking banners and notifications.
- **Offline Reading & Cross-Device Sync**: Service Worker (`sw.js`) + offline article vault and MongoDB bookmark/preference sync (`/api/v1/sync/:userId`).

### Ingestion, Administration, Security & Operations
- **Publishers & Scheduled RSS Sync**: Follow/unfollow trusted publishers, parse RSS 2.0/Atom feeds with SSRF checks, exponential-backoff retries, and background scheduling.
- **Account Privacy & RBAC**: `scrypt` password hashing, HMAC-signed `HttpOnly` session cookies, email verification & password reset tokens, active session revocation, role-based access (`reader`, `editor`, `admin`), and GDPR JSON export / account deletion.
- **Admin & Ops Console**: Role management, reported comment moderation queue, LLM usage/cache/quota dashboard, live metrics (`/api/v1/monitoring/metrics`), and MongoDB JSON backups (`npm run backup`).
- **Production Deployment**: `Dockerfile`, `docker-compose.yml`, GitHub Actions CI (`.github/workflows/ci.yml`), structured JSON logging, and API versioning (`/api/v1` + `/api`).

---

## Modular Project Structure

```text
news_recommendation_system/
├── .github/
│   ├── workflows/ci.yml           # Node 22/24 matrix, coverage, security:check, gitleaks, Trivy, GHCR tag push & Lighthouse CI
│   ├── workflows/codeql.yml       # Automated CodeQL JavaScript security analysis
│   └── dependabot.yml             # Weekly npm, Docker & GitHub Actions dependency updates
├── .releaserc.json                # semantic-release automated versioning & changelog config
├── CHANGELOG.md                   # Release changelog (v3.0.0 -> v3.14.0)
├── Dockerfile                     # Non-root production container image w/ `/healthz` HEALTHCHECK
├── docker-compose.yml             # MongoDB + Redis + horizontally scalable App (`--scale app=3`) + Nginx w/ healthchecks
├── render.yaml                    # One-click Render Blueprint (Web + Redis)
├── railway.json                   # Railway Dockerfile deployment config
├── k8s/                           # Kubernetes manifests (configmap, secret.example, deployment, service, ingress, hpa)
├── docs/                          # Production DEPLOYMENT.md (Render/Railway/K8s/Atlas) & CHAOS_CHECKLIST.md
├── e2e/                           # Playwright end-to-end suite (`playwright.config.js`, `app.spec.js`)
├── nginx/nginx.conf               # Reverse proxy with least_conn load balancing, gzip, immutable asset headers, SSE & HTTP/2 notes
├── loadtest/                      # k6 load tests (feed.k6.js, search.k6.js, sse.k6.js) + REPORT_TEMPLATE.md
├── sdk/                           # Tiny JS SDK (`ainewshub.js`) + runnable examples (`curl-examples.sh`, `python_example.py`)
├── lighthouserc.json              # Lighthouse CI performance, accessibility & PWA budget thresholds
├── backend/
│   ├── .c8rc.json                 # Coverage thresholds config
│   ├── config/
│   │   ├── db.js                  # MongoDB connection & graceful shutdown
│   │   └── env.js                 # Environment & runtime path resolution (source + .exe)
│   ├── controllers/               # Route handlers (auth, developer, news, users, assistant, intelligence, notifications, reading, social, publishers, admin, sync, analytics)
│   ├── data/
│   │   ├── regionalFeeds.js       # Configurable native regional RSS feeds (kn, hi, ta, te, mr, bn)
│   │   └── seedData.js            # Shared demo publishers, users, clustered & regional news, comments & notifications
│   ├── middleware/
│   │   ├── auth.js                # Session cookie + scoped API Key plans (`X-RateLimit-*`) & RBAC role guards
│   │   ├── errorHandler.js        # Centralized JSON 404/error handler w/ requestId & optional Sentry capture
│   │   ├── httpOptimize.js        # Native zlib Brotli/Gzip compression, weak ETag/304 & static Cache-Control headers
│   │   ├── requestContext.js      # AsyncLocalStorage X-Request-Id & W3C Trace Context propagation
│   │   ├── security.js            # Helmet CSP/COOP/CORP/Permissions-Policy (iframe allow ONLY on /widget/), Double-Submit CSRF, Fetch Metadata, CORS, rate limiters
│   │   └── validate.js            # ReDoS, URL, ID, email, and Mongo operator sanitization
│   ├── models/                    # Mongoose schemas w/ compound, text & partial indexes (..., AuditLog, ApiKey, FeatureFlag, Tombstone, Webhook, WebhookDelivery, NewsletterSubscription, NewsletterTemplate)
│   ├── routes/                    # Versioned API route definitions (incl. flagRoutes.js, developerRoutes.js)
│   ├── scripts/
│   │   ├── backup.js              # SHA-256 verified backups w/ retention pruning, scheduler & optional S3 upload
│   │   ├── restore.js             # Verified restore script with `--dry-run` and `--apply` modes
│   │   ├── build-exe.js           # Node 22 SEA Windows .exe & installer builder
│   │   ├── build-static-manifest.js # Content-hashed static asset builder (`npm run build:assets`)
│   │   ├── check-dependencies.js  # Dependency & secret hygiene scanner (`npm run security:check`)
│   │   ├── evaluate-recsys.js     # Offline RecSys evaluation CLI (P@k, R@k, NDCG@k, Coverage, Diversity)
│   │   ├── explain-queries.js     # MongoDB `.explain("executionStats")` index audit CLI (`npm run db:explain`)
│   │   ├── installer-entry.js     # Self-extracting Windows installer entry
│   │   ├── reindex-embeddings.js  # Batched embedding back-fill CLI for existing articles
│   │   └── seed.js                # CLI & auto-seed helper (with automatic embeddings, regional feeds, feature flags, newsletter templates & interest profiles)
│   ├── services/
│   │   ├── llm/                   # llmClient, promptGuard, quotaService, providers (none, ollama, openai, anthropic)
│   │   └── ...                    # observabilityService (Prometheus/OTEL/Sentry/readyz), openapiService, webhookService, feedExportService, newsletterService, cacheService (Redis/LRU), queueService (BullMQ/local DLQ), eventBus (SSE + Redis Pub/Sub), adminAnalyticsService, moderationService, featureFlagService, takedownService, reportService, totpService, oauthService, webauthnService, lockoutService, auditService, apiKeyService, readabilityService, exportService, modelCService, evaluationService, mailService, pushService, telegramService, notificationDispatcher, language detection & transliteration, cached translation, claims, fact-checking, publisher reputation scheduler, entities & TF-IDF topics, trending engine, summarization, RAG assistant, embeddings, semantic/hybrid search, cross-lingual clustering, digest, RSS w/ health auto-disable, auth, gamification
│   ├── templates/                 # HTML + plain-text email templates (verification, passwordReset, digest, breakingAlert, suspiciousLogin, weeklyAdminReport, newsletterConfirm)
│   ├── tests/                     # Node native test suites + `helpers/factory.js`, `contract.test.js`, `productionGrade.test.js`
│   ├── utils/                     # NLP analyzer, cursor pagination (`pagination.js`), request-correlated JSON logger, Prometheus histogram metrics
│   ├── app.js                     # Express app factory (/healthz, /readyz, /metrics, /api/docs, /api/v1 & /api)
│   └── server.js                  # Entry point (OTEL/Sentry + DB + auto-seed + schedulers + Redis Pub/Sub + Queues + HTTP)
├── frontend/
│   ├── css/                       # Modular CSS (tokens w/ high-contrast & dyslexia modes, base, layout, components)
│   ├── docs/                      # Self-hosted CSP-safe Swagger UI (index.html, swagger-ui.css, swagger-ui.js)
│   ├── widget/                    # Embeddable Shadow DOM script (`ainewshub-widget.js`) + CSP-safe iframe (`embed.html/css/js`)
│   ├── icons/                     # PWA icons (icon.svg, icon-192.png, icon-512.png, icon-maskable-512.png)
│   ├── js/
│   │   ├── i18n/                  # Key-parity UI locale bundles (en, kn, hi, ta, te, mr, bn)
│   │   ├── renderers/             # newsRenderer (lazy images), analyticsRenderer, ecosystemRenderer, adminSuiteRenderer (SVG charts)
│   │   ├── api.js                 # Centralized v1 API client (auto X-CSRF-Token)
│   │   ├── assistant.js           # AI Conversational Assistant, article discussion & comment appeals
│   │   ├── authModal.js           # Sign-in, 2FA QR/backup codes, OAuth, Passkeys, Trusted Devices, API Keys (Free/Pro), GDPR
│   │   ├── collections.js         # Read-later queue banner, drag-and-drop folders & public slug viewer (lazy-loaded)
│   │   ├── devPortal.js           # Developer Portal modal (API usage, webhooks, feeds, widget snippets, newsletters) (lazy-loaded)
│   │   ├── featureFlags.js        # Tiny client feature-flag evaluator (`isEnabled()`)
│   │   ├── i18n.js                # UI localization helper t() & runtime language switcher
│   │   ├── implicitTracker.js     # Batched dwell, scroll-depth, TTS & share implicit signal tracker
│   │   ├── keyboard.js            # WCAG 2.2 AA keyboard shortcuts (j/k/s/o/?), focus restore & announcer
│   │   ├── main.js                # App bootstrap, dynamic import() lazy loading, mobile nav & shortcuts
│   │   ├── mobileUx.js            # Card swipe gestures, pull-to-refresh, skeleton loaders & infinite scroll
│   │   ├── modals.js              # Native <dialog> controllers & validation
│   │   ├── notifications.js       # Multi-channel Notification Settings UI & In-App Notification Center (lazy-loaded)
│   │   ├── offline.js             # Service Worker registration, offline article vault & offline highlights cache
│   │   ├── onboarding.js          # Cold-start onboarding, 10-card swipe deck & Perspective Balance meter (lazy-loaded)
│   │   ├── pwa.js                 # Install prompt component & IndexedDB Background Sync action queue
│   │   ├── readerMode.js          # Distraction-free Reader Mode (themes, typography, progress bar, highlights) (lazy-loaded)
│   │   ├── realtime.js            # SSE breaking alerts client w/ screen-reader announcements
│   │   ├── sanitize.js            # HTML escaping & URL scheme sanitization
│   │   ├── shareCard.js           # HTML5 Canvas -> PNG shareable summary card generator (lazy-loaded)
│   │   ├── state.js               # Client state store
│   │   ├── swStrategies.js        # Unit-testable SW cache strategies (cache-first, SWR, navigate, BG sync replay)
│   │   ├── theme-init.js          # Synchronous FOUC-prevention helper (scheme, high-contrast, dyslexia)
│   │   ├── theme.js               # Light/dark/system, high-contrast & dyslexia-friendly font controller
│   │   ├── toast.js               # Accessible popover="manual" notifications
│   │   ├── tts.js                 # Web Speech API audio player & Top-5 hands-free digest queue
│   │   └── voice.js               # Web Speech Recognition multilingual voice search
│   ├── manifest.webmanifest       # PWA manifest (icons, shortcuts, theme colors, standalone display)
│   ├── offline.html               # Standalone CSP-compliant offline fallback page
│   ├── sw.js                      # Versioned module Service Worker (SWR, Cache-First, BG Sync, Push)
│   └── index.html
├── installer/                     # Generated by `npm run build:exe` (git-ignored)
│   ├── AI-NewsHub-Setup.exe
│   └── AI-NewsHub-Portable/
├── MONGODB_COMMANDS.md
└── README.md
```

---

## Quick Start (Local Development)

1. **Prerequisites**: Node.js 22+, MongoDB 6+ running at `mongodb://127.0.0.1:27017` (or Docker Compose).
2. **Install & Configure**:
   ```bash
   cd backend
   npm install
   cp .env.example .env
   ```
   *(On Windows PowerShell: `Copy-Item .env.example .env`)*
3. **Seed & Run**:
   ```bash
   npm run seed
   npm run dev
   ```
   *(If upgrading an existing MongoDB database, run `npm run reindex:embeddings` to back-fill article embeddings.)*
4. Open **http://localhost:5000**.

### Docker Compose
```bash
docker compose up --build
```

---

## Semantic Search & Embeddings

AI NewsHub automatically generates vector embeddings for articles on **seed**, **RSS sync**, **NewsAPI import**, and **manual publish**, storing `embedding` (`Number[]`) and `embeddingModel` on each `News` document.

> **Optional Local Neural Weights:** To enable local `Xenova/all-MiniLM-L6-v2` transformer inference (instead of the built-in zero-dependency semantic fallback or an external OpenAI/Ollama provider), install `@xenova/transformers` on demand: `cd backend && npm install --no-save @xenova/transformers`.

### API Endpoints
- `GET /api/v1/news/semantic-search?q=<query>&limit=<1..50>` — Vector similarity search (supports optional `category`, `publisher`, `author`, `dateFrom`, `dateTo`, and `mode=hybrid`).
- `GET /api/v1/news?keyword=<query>&sort=hybrid` — Blends semantic cosine similarity (`0.6`) with keyword relevance (`0.4`).
- `GET /api/v1/news/:newsId/related?limit=<1..20>` — Returns semantically related articles using embedding cosine similarity (augmenting/replacing Jaccard where stronger).

### Optional Configuration (`.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `EMBEDDING_PROVIDER` | `local` | Provider backend: `local` (`@xenova/transformers`), `openai` (OpenAI-compatible), `ollama`, or `fallback` |
| `EMBEDDING_MODEL` | `Xenova/all-MiniLM-L6-v2` | Model identifier for the selected provider (`text-embedding-3-small` for OpenAI, `nomic-embed-text` for Ollama) |
| `EMBEDDING_URL` | *(provider default)* | Optional custom endpoint URL for OpenAI-compatible servers or Ollama |
| `EMBEDDING_API_KEY` | *(empty)* | Optional Bearer token for OpenAI-compatible endpoints (not required for local/Ollama/fallback) |
| `ATLAS_VECTOR_INDEX` | *(empty)* | Optional MongoDB Atlas `$vectorSearch` index name; falls back automatically to in-memory cosine similarity when empty or on local MongoDB |

### Back-Filling Existing Articles
To generate embeddings for articles already in MongoDB in batches:
```bash
cd backend
npm run reindex:embeddings
# Optional flags:
node scripts/reindex-embeddings.js --batch-size=25 --force
```

---

## Pluggable LLM Layer, Abstractive Summaries & RAG Assistant

AI NewsHub runs completely offline with zero API keys by default (`LLM_PROVIDER=none`), and can be upgraded at any time by configuring a local **Ollama**, **OpenAI-compatible**, or **Anthropic** provider in `backend/.env`.

### API Endpoints
- `POST /api/v1/assistant/summarize` — Generates `short`, `medium`, `detailed`, `eli12` (*Explain like I'm 12*), or `bullets` (*Bullet takeaways*) summaries with automatic extractive fallback on `'none'`, timeout, or provider error.
- `POST /api/v1/assistant/chat` — Embedding-based RAG Q&A returning grounded answers with structured `citations` (`newsId`, `title`, `source`).
- `POST /api/v1/assistant/chat/stream` — Server-Sent Events (`text/event-stream`) streaming of RAG assistant answers (`event: meta`, `event: chunk`, `event: done`).
- `GET /api/v1/assistant/llm/status?userId=<id>` — Reports active LLM provider/model, supported summary modes, and the reader's remaining daily quota.

### Optional Configuration (`.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `LLM_PROVIDER` | `none` | Provider backend: `none`, `ollama`, `openai` (OpenAI-compatible), or `anthropic` |
| `LLM_MODEL` | *(provider default)* | Model name (`llama3.2:3b` for Ollama, `gpt-4o-mini` for OpenAI, `claude-3-5-haiku-latest` for Anthropic) |
| `LLM_BASE_URL` | *(provider default)* | Optional custom base URL (`http://127.0.0.1:11434`, `https://api.openai.com/v1`, `https://api.anthropic.com`, or local vLLM/LM Studio) |
| `LLM_API_KEY` | *(empty)* | Optional API key for OpenAI-compatible or Anthropic endpoints |
| `LLM_DAILY_QUOTA` | `30` | Maximum live LLM calls per user per UTC day (`LlmQuota` collection; cache hits do not consume quota) |
| `LLM_TIMEOUT_MS` | `20000` | Provider request timeout in milliseconds before falling back to extractive logic |
| `LLM_CACHE_TTL_DAYS` | `7` | MongoDB TTL retention window for prompt+model response caching (`LlmCache`) |
| `ENABLE_LLM_ENTITIES` | `true` | Enrich rule/gazetteer NER & topics with the configured LLM when `LLM_PROVIDER != none` |

---

## Entity & Topic Intelligence, Trending Engine & Local News

- `GET /api/v1/trending?window=24h|7d&limit=<1..30>` — Computes time-decayed trending topics and entities (exponential half-life velocity scoring with `rising` / `steady` / `cooling` status; optional `state`/`city` filters).
- `GET /api/v1/entities/:name?limit=<1..50>` — Returns entity profile metadata, daily sentiment trend, co-occurring entities, and matching articles.
- `GET /api/v1/entities/locations` — Returns the India-focused gazetteer (states and cities including **Bengaluru**, **Mysuru**, **Mangaluru**, and **Hubballi**).
- `GET /api/v1/news?state=<state>&city=<city>&topic=<topic>&entity=<entity>` & `GET /api/v1/recommendations/:userId?localOnly=true&state=<state>&city=<city>` — Geo-filtered and locally boosted feeds powered by `user.preferences.location`.

---

## Fact-Checking, Corroboration & Source Reputation

### API Endpoints
- `GET /api/v1/news/:newsId/fact-check` — Returns the full explainable credibility report: 6-factor weighted breakdown (`clickbait`, `sourceRep`, `corroboration`, `sensationalLanguage`, `missingAttribution`, `factCheckHits`; weights sum to `1.00`), extracted checkable claims with per-claim publisher corroboration counts, matched fact-checks, image/URL/publish-date integrity checks, and any pinned editorial override.
- `POST /api/v1/news/:newsId/fact-check/override` *(Editor/Admin RBAC)* — Pins a credibility verdict and audit note on an article, recording actor ID/name/role, timestamp, and append-only audit `history[]`.
- `DELETE /api/v1/news/:newsId/fact-check/override` *(Editor/Admin RBAC)* — Clears an active override and restores the computed credibility score while preserving audit history.
- `POST /api/v1/publishers/reputation/recompute` *(Editor/Admin RBAC)* — Runs the `Publisher.reputation` (`0–100`) recalculation job immediately (also runs automatically nightly via scheduler).

### Optional Configuration (`.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `FACTCHECK_API_KEY` | *(empty)* | Optional Google Fact Check Tools API key; automatically falls back offline to the seeded local `FactChecks` collection when empty or unreachable |
| `ENABLE_REPUTATION_SCHEDULER` | `true` | Enables the nightly background publisher reputation job |
| `REPUTATION_INTERVAL_HOURS` | `24` | Interval in hours between scheduled `Publisher.reputation` recalculations |

---

## Multilingual Support, Regional RSS Feeds & Voice Features

### API Endpoints
- `GET /api/v1/assistant/transliterate?q=<query>` — Expands phonetic Latin queries (e.g., `bengaluru`, `mysuru metro`) into matching Kannada and Indian regional scripts.
- `POST /api/v1/assistant/translate` — Translates an article into `kn`, `hi`, `ta`, `te`, `mr`, `bn`, or `en` using the persistent MongoDB `Translations` cache (returns `cached: true` on subsequent calls without re-translating).
- `GET /api/v1/news?keyword=bengaluru&language=kn` & `GET /api/v1/news/semantic-search?q=...&languages=en,kn` — Language-filtered keyword, semantic, and hybrid search with automatic phonetic transliteration expansion.
- `GET /api/v1/recommendations/:userId` — Automatically filters recommendations by `user.preferences.readingLanguages` (override with `?language=<code>`, `?languages=en,kn`, or `?allLanguages=true`).
- `POST /api/v1/publishers` — Register custom regional RSS feeds (`name`, `rssUrl`, `language`, `category`) alongside the seeded regional feeds in `backend/data/regionalFeeds.js`.

### Optional Configuration (`.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `LIBRETRANSLATE_URL` | *(empty)* | Optional self-hosted LibreTranslate endpoint; automatically falls back to built-in offline regional translation + MongoDB `Translations` cache |

---

## Multi-Channel Notifications (Web Push, Email, Telegram & In-App)

> **Optional Live Transport Packages:** AI NewsHub runs out of the box with zero external dependencies or API keys using structured console/offline fallbacks. To enable live SMTP email delivery (`nodemailer`) and live browser VAPID Web Push (`web-push`) in production, install them on demand: `cd backend && npm install --no-save nodemailer web-push`.

### API Endpoints
- **Web Push (VAPID)**:
  - `GET /api/v1/push/vapid-public-key` — Returns VAPID availability and public key for browser `pushManager.subscribe`.
  - `POST /api/v1/push/subscribe` — Stores/updates a per-device push subscription (`PushSubscriptions` collection).
  - `POST /api/v1/push/unsubscribe` — Removes a device subscription by `endpoint` or `deviceId`.
  - `GET /api/v1/push/subscriptions/:userId` — Lists active registered devices for a reader.
- **Preferences, Center & One-Click Unsubscribe**:
  - `GET /api/v1/notifications/:userId?unreadOnly=true&category=...` — Fetches in-app notification center items.
  - `PATCH /api/v1/notifications/:userId/read` & `PATCH /api/v1/notifications/:userId/:notificationId/read` — Mark all or toggle single notification read/unread.
  - `GET` / `PUT /api/v1/notifications/:userId/preferences` — Read or update channel × category matrix, quiet hours (`startHour`, `endHour`, `timezone`), and `maxPerDay` cap.
  - `POST /api/v1/notifications/:userId/test` & `POST /api/v1/notifications/:userId/digest/send` — Dispatch test alerts or on-demand personalized digests.
  - `GET` / `POST /api/v1/notifications/unsubscribe?token=<signed>` — Validates HMAC-signed token and disables targeted notification channel/category in one click.
- **Telegram Bot**:
  - `GET /api/v1/telegram/status/:userId` — Returns bot configuration and account link status.
  - `POST /api/v1/telegram/link-token` — Generates a short-lived signed `/start <token>` linking command.
  - `DELETE /api/v1/telegram/unlink/:userId` — Unlinks a reader's Telegram chat.
  - `POST /api/v1/telegram/webhook` — Receives Telegram webhook updates for `/start <token>`, `/digest`, `/search <query>`, and `/help`.

### Optional Configuration (`.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | *(empty)* | Optional Web Push VAPID key pair (`npx web-push generate-vapid-keys`); falls back to local dev outbox when unset |
| `VAPID_SUBJECT` | `mailto:admin@ainewshub.local` | VAPID contact subject URI |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | *(empty / 587)* | Optional Nodemailer SMTP credentials; falls back to Ethereal (`EMAIL_USE_ETHEREAL=true`) or structured console outbox in dev |
| `TELEGRAM_BOT_TOKEN` | *(empty)* | Optional Telegram Bot API token; falls back cleanly to offline outbox when unset |
| `TELEGRAM_WEBHOOK_SECRET` | *(empty)* | Optional secret validated against `X-Telegram-Bot-Api-Secret-Token` on webhook requests |
| `TELEGRAM_BOT_USERNAME` | `AINewsHubBot` | Bot username used for generating `https://t.me/...` deep links |

---

## Model C Recommendation Engine, Diversity Control & Evaluation Harness

### API Endpoints
- `GET /api/v1/recommendations/:userId?algorithm=C&explore=<0..1>` — Ranks articles using the user's time-decayed embedding `interestProfile`, re-ranks via **MMR** according to the **Familiar ↔ Explore** slider (`explore`), returns `perspectiveBalance` metrics, and annotates cards with `"Because you read ..."` and `"Trending in your city"` reasons.
- `POST /api/v1/interactions/implicit` — Records batched implicit signals (`dwell`, `scroll`, `tts_listen`, `share`, up to 50 events/batch) and incrementally updates `User.interestProfile` and per-arm dwell metrics.
- `GET /api/v1/recommendations/:userId/onboarding` & `POST /api/v1/recommendations/:userId/onboarding` — Serves 10 MMR-diversified calibration cards + topic/publisher/language options and builds the initial `User.interestProfile` from swipe decisions.
- `GET /api/v1/admin/evaluation?k=5` *(Admin/Editor RBAC)* — Runs the offline RecSys evaluation comparing **Model A**, **Model B**, and **Model C** (`Precision@k`, `Recall@k`, `NDCG@k`, `Coverage`, `Diversity`), also surfaced in `GET /api/v1/admin/overview` and the Admin & Ops UI.

### CLI Evaluation Harness
```bash
cd backend
npm run eval:recsys
# Optional flags:
node scripts/evaluate-recsys.js --k=5 --json
```

### Optional Configuration (`.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `RECSYS_HALF_LIFE_DAYS` | `14` | Exponential time-decay half-life (in days) for weighting historical interactions in `User.interestProfile` |

---

## Premium Reading Experience (Readability, Highlights, Collections & Share Cards)

> **Optional Readability Engine Packages:** `readabilityService.js` includes a built-in zero-dependency HTML readability fallback out of the box. To enable Mozilla's DOM parser (`@mozilla/readability` + `jsdom`), install them on demand: `cd backend && npm install --no-save @mozilla/readability jsdom`.

### API Endpoints
- **Full-Text Extraction & Share Card**:
  - `GET /api/v1/reading/articles/:newsId/fulltext` — Extracts clean full text, lead image, byline, and reading time using `@mozilla/readability` + `jsdom` (with SSRF protection and offline fallback), caching the result in `News.fullText`.
  - `GET /api/v1/reading/articles/:newsId/share-card.svg` — Generates an SVG summary card (headline + summary + credibility badge); the UI also renders high-DPI `1200×630` PNG cards via HTML5 `<canvas>`.
  - `GET /api/v1/reading/queue/:userId` — Returns the user's unread read-later queue with total estimated reading minutes (`"You have X min of reading"`).
- **Highlights & Notes (`Annotations`)**:
  - `GET /api/v1/annotations/:userId?newsId=<id>`, `POST /api/v1/annotations`, `PATCH /api/v1/annotations/:annotationId`, `DELETE /api/v1/annotations/:annotationId` — Color highlights (`yellow`, `green`, `blue`, `pink`, `purple`) and notes with strict owner-only permissions (`403` on cross-user writes) and cross-device/offline sync via `/api/v1/sync/:userId`.
  - `GET /api/v1/annotations/:userId/export?format=md|pdf` — Exports all reader highlights and notes as Markdown or PDF.
- **Collections / Folders (`Collections`)**:
  - `GET /api/v1/collections/:userId`, `POST /api/v1/collections`, `PATCH /api/v1/collections/:collectionId`, `DELETE /api/v1/collections/:collectionId` — Manage named reading folders and public/private visibility.
  - `POST /api/v1/collections/:collectionId/items`, `DELETE /api/v1/collections/:collectionId/items/:newsId`, `PATCH /api/v1/collections/:collectionId/reorder` — Add/remove stories and persist drag-and-drop order.
  - `GET /api/v1/collections/public/:slug` — Public shareable collection view (private collections strictly return `404`).
  - `GET /api/v1/collections/:collectionId/export?format=md|pdf&userId=<id>` — Downloads collection articles + owner highlights as Markdown or PDF.

---

## Authentication Hardening, OAuth, Passkeys, Personal API Keys & Audit Logs

> **Optional Passkeys Package:** WebAuthn/Passkeys endpoints gracefully report unavailable until `@simplewebauthn/server` is installed on demand: `cd backend && npm install --no-save @simplewebauthn/server`.

### API Endpoints
- **CSRF & Core Auth**:
  - `GET /api/v1/auth/csrf-token` — Issues/refreshes the `ainewshub_csrf` double-submit token cookie (`X-CSRF-Token` required on all cookie-authenticated writes).
  - `POST /api/v1/auth/login` — Enforces progressive delay + account lockout (`423 Locked`), optional mandatory admin 2FA, TOTP/backup-code challenges (`requiresTwoFactor: true`), and suspicious new-device email alerts.
- **Two-Factor Authentication (TOTP)**:
  - `POST /api/v1/auth/2fa/setup` — Generates a Base32 secret, `otpauth://` URI, and offline SVG QR data URL.
  - `POST /api/v1/auth/2fa/verify` — Verifies a 6-digit code and returns 8 single-use backup codes (stored hashed at rest).
  - `POST /api/v1/auth/2fa/disable` — Disables 2FA after verifying a current TOTP or backup code.
- **OAuth / OIDC (Google & GitHub)**:
  - `GET /api/v1/auth/oauth/providers`, `GET /api/v1/auth/oauth/:provider/start`, `GET|POST /api/v1/auth/oauth/:provider/callback` — Signed-state OAuth login with verified-email-only account linking.
- **WebAuthn / Passkeys (Optional)**:
  - `POST /api/v1/auth/passkeys/register/options`, `POST /api/v1/auth/passkeys/register/verify`, `POST /api/v1/auth/passkeys/login/options`, `POST /api/v1/auth/passkeys/login/verify`.
- **Trusted Devices & Personal API Keys**:
  - `GET /api/v1/auth/devices`, `DELETE /api/v1/auth/devices/:deviceHash` — Inspect and revoke trusted devices.
  - `GET /api/v1/auth/api-keys`, `POST /api/v1/auth/api-keys`, `DELETE /api/v1/auth/api-keys/:keyId` — Create scoped (`read`/`write`) API keys with per-key rate limits (pass via `X-API-Key` or `Authorization: Bearer anh_...`).
- **Security Audit Logs**:
  - `GET /api/v1/admin/audit-logs?action=...&status=...` *(Admin/Editor RBAC)* — Query security & admin audit trail.
  - `GET /api/v1/admin/audit-logs/export` *(Admin/Editor RBAC)* — Download filtered audit log as CSV (formula-injection safe).

### Optional Configuration (`.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `REQUIRE_ADMIN_2FA` | `false` | Require TOTP 2FA on login for all `admin` accounts |
| `AUTH_MAX_FAILED_ATTEMPTS` | `5` | Consecutive failed sign-in attempts before account lockout (`423 Locked`) |
| `AUTH_LOCKOUT_MINUTES` | `15` | Lockout duration in minutes |
| `AUDIT_LOG_TTL_DAYS` | `90` | MongoDB TTL index retention period for `AuditLogs` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | *(empty)* | Optional Google OAuth/OIDC credentials |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_REDIRECT_URI` | *(empty)* | Optional GitHub OAuth credentials |
| `WEBAUTHN_RP_ID`, `WEBAUTHN_RP_NAME` | `localhost` / `AI NewsHub` | Relying Party identity for optional WebAuthn Passkeys |

---

## Analytics, Automated Moderation, Feature Flags & Content Takedown Suite

### API Endpoints
- **Analytics Aggregation Pipelines (`Admin/Editor RBAC`)**:
  - `GET /api/v1/admin/analytics/overview?from=YYYY-MM-DD&to=YYYY-MM-DD` — Combined executive summary.
  - `GET /api/v1/admin/analytics/active-users`, `/cohorts`, `/top`, `/segments`, `/funnel` — Individual MongoDB aggregation pipelines for DAU/WAU/MAU, weekly retention cohorts, top articles/publishers/topics, language & region splits, session length, and the `view -> summary -> read -> share` funnel.
  - `GET /api/v1/admin/analytics/export?from=...&to=...` — Formula-injection-safe CSV export.
- **Automated Comment Moderation, Shadow-Ban & Appeals**:
  - `POST /api/v1/social/comments/:commentId/appeal` — Comment author appeals an auto-hidden comment.
  - `GET /api/v1/admin/moderation/queue`, `POST /api/v1/admin/moderation/appeals/:commentId` — Inspect moderation queue and approve/reject appeals.
  - `PATCH /api/v1/admin/users/:userId/shadow-ban` — Stealth shadow-ban toggle (comments remain visible only to the banned author and staff).
- **Publisher Quality Dashboard & Auto-Disabled Feed Recovery**:
  - `GET /api/v1/admin/publishers/quality` — Success rate, average latency, duplicate rate, error logs, consecutive failures, and reputation history trend.
  - `POST /api/v1/admin/publishers/:publisherId/re-enable` — Re-enable an auto-disabled RSS feed and reset failure counters.
- **Feature Flags**:
  - `GET /api/v1/flags/evaluate?userId=...` — Client evaluation endpoint backing `isEnabled(flagKey)` in `frontend/js/featureFlags.js`.
  - `GET /api/v1/admin/flags`, `POST /api/v1/admin/flags`, `PATCH /api/v1/admin/flags/:key`, `DELETE /api/v1/admin/flags/:key` — Manage percentage rollouts and role targeting.
- **Weekly Admin Reports & Content Takedowns**:
  - `POST /api/v1/admin/reports/weekly/send` — Trigger weekly admin email report immediately (also scheduled automatically).
  - `GET /api/v1/admin/takedowns`, `POST /api/v1/admin/takedown/:newsId`, `POST /api/v1/admin/takedown/:newsId/restore` — Unpublish/flag or restore articles with SSE + cache invalidation + Tombstone propagation.
  - `GET /api/v1/sync/tombstones?since=<ISO>` — Tombstone feed synced by `frontend/sw.js` and `frontend/js/offline.js` to purge unpublished articles from offline caches.

### Optional Configuration (`.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `MODERATION_AUTO_HIDE_THRESHOLD` | `0.7` | Toxicity/profanity/spam threshold (`0..1`) above which comments are auto-hidden |
| `ENABLE_LLM_MODERATION` | `false` | Optional LLM toxicity classification when `LLM_PROVIDER != none` (falls back to 7-language local rules) |
| `RSS_MAX_CONSECUTIVE_FAILURES` | `5` | Consecutive ingestion failures before auto-disabling a publisher RSS feed and notifying admins |
| `ENABLE_WEEKLY_ADMIN_REPORT` | `true` | Enables the scheduled weekly admin executive email summary |
| `WEEKLY_REPORT_INTERVAL_HOURS` | `168` | Interval in hours (`168` = 7 days) between scheduled weekly admin email reports |

---

## Horizontal Scaling, Caching, Queues & Load Testing

> **Optional Redis & BullMQ Packages:** AI NewsHub runs cleanly out of the box with zero external brokers using its bounded in-memory LRU cache, local retry/DLQ job queue, and single-instance SSE bus. To enable distributed Redis caching/Pub-Sub and BullMQ queues in multi-replica deployments, install them on demand: `cd backend && npm install --no-save ioredis bullmq` and set `REDIS_URL=redis://redis:6379`.

### API Endpoints & CLI Scripts
- **Keyset (Cursor) Pagination**:
  - `GET /api/v1/news?paginated=true&limit=20` → returns `{ items, nextCursor, hasMore, limit }` + `X-Next-Cursor` header; pass `?cursor=<nextCursor>` for subsequent pages (zero `skip()`).
  - `GET /api/v1/social/comments/:newsId?paginated=true&limit=25` → keyset-paginated comments.
- **Queues & Cache Operations (`Admin RBAC`)**:
  - `GET /api/v1/admin/queues` — Reports queue driver (`bullmq` / `local-fallback`), per-queue waiting/active/retrying/completed/dead-letter counts, distributed cache stats, and SSE EventBus mode.
  - `POST /api/v1/admin/queues/:queueName/retry-dlq` — Replays failed dead-letter jobs.
  - `POST /api/v1/admin/cache/invalidate` — Tag-based cache invalidation (`feeds`, `trending`, `digests`, `translations`, `search`, `news`).
- **Tuning & Asset Hashing CLI**:
  - `cd backend && npm run db:explain` — Runs `.explain("executionStats")` across hot feed, breaking, comment, and analytics queries.
  - `cd backend && npm run build:assets` — Generates content-hashed static assets in `frontend/dist-assets/` and `frontend/asset-manifest.json` served with `Cache-Control: public, max-age=31536000, immutable`.

### Horizontal Scale-Out Test (`3` Replicas behind Nginx + Redis)
```bash
# 1. Start MongoDB + Redis + 3 App Replicas + Nginx load balancer on http://localhost:8080
docker compose up -d --build --scale app=3

# 2. Verify health & replica load balancing
curl -i http://localhost:8080/api/v1/health

# 3. Run k6 load tests (record p50/p95/p99 & error rate in loadtest/REPORT_TEMPLATE.md)
k6 run -e BASE_URL=http://localhost:8080 loadtest/feed.k6.js
k6 run -e BASE_URL=http://localhost:8080 loadtest/search.k6.js
k6 run -e BASE_URL=http://localhost:8080 loadtest/sse.k6.js
```

### Optional Configuration (`.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `REDIS_URL` | *(empty)* | Optional Redis URI (`redis://127.0.0.1:6379`) powering distributed cache, BullMQ queues, and SSE Pub/Sub fan-out |
| `CACHE_MAX_ENTRIES` | `500` | Maximum entries held in the in-memory LRU fallback cache |
| `CACHE_DEFAULT_TTL_SECONDS` | `60` | Default cache TTL when no per-namespace TTL is specified |
| `QUEUE_MAX_ATTEMPTS` | `3` | Maximum retry attempts before routing a failed background job to the Dead-Letter Queue |
| `QUEUE_BACKOFF_MS` | `1000` | Base exponential backoff delay in milliseconds for background queue retries |
| `ENABLE_COMPRESSION` | `true` | Enables zero-dependency Node `zlib` Brotli (`br`) and `gzip` HTTP response compression |

---

## Developer Ecosystem (OpenAPI 3.1, Public API Plans, Webhooks, Feeds, Widgets, Newsletters & SDK)

### API Endpoints
- **OpenAPI 3.1 & Self-Hosted Swagger UI**:
  - `GET /api/docs` — Interactive, self-hosted, CSP-safe Swagger UI explorer.
  - `GET /api/docs/openapi.json` & `GET /api/v1/openapi.json` — Downloadable OpenAPI 3.1.0 specification.
- **Public API Tier, Usage Dashboard & Webhooks**:
  - `GET /api/v1/developer/usage?userId=...` — Per-key plan (`free` / `pro`), minute/daily quota counters, and recent endpoints (every API-key request returns `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `X-RateLimit-Plan`).
  - `GET` / `POST /api/v1/developer/webhooks`, `DELETE /api/v1/developer/webhooks/:webhookId`, `GET /api/v1/developer/webhooks/:webhookId/deliveries`, `POST /api/v1/developer/webhooks/:webhookId/test` — SSRF-checked HTTPS webhooks signed with `X-AINewsHub-Signature: t=<ts>,v1=<hmac-sha256>`.
- **Output Feeds (RSS 2.0, Atom 1.0, JSON Feed 1.1)**:
  - `GET /api/v1/feeds/latest.{rss,atom,json}`
  - `GET /api/v1/feeds/topic/:topic.{rss,atom,json}`
  - `GET /api/v1/feeds/entity/:name.{rss,atom,json}`
  - `GET /api/v1/feeds/collection/:slug.{rss,atom,json}` *(public collections only; private returns `404`)*
- **Embeddable Widgets**:
  - **Shadow DOM Script**: `<div class="ainewshub-widget" data-mode="latest" data-theme="light" data-limit="5"></div><script src="/widget/ainewshub-widget.js" defer></script>`
  - **CSP-Safe Iframe**: `<iframe src="/widget/embed.html?mode=trending&theme=light&limit=5" width="360" height="420"></iframe>`
- **Topic Newsletter Builder**:
  - `POST /api/v1/newsletters/subscribe`, `GET /api/v1/newsletters/confirm?token=...`, `GET /api/v1/newsletters/unsubscribe?token=...` — Double opt-in topic subscriptions with strictly opt-in open/click tracking.
  - `GET` / `POST /api/v1/newsletters/templates`, `GET /api/v1/newsletters/templates/:id/preview`, `POST /api/v1/newsletters/templates/:id/send` *(Admin/Editor RBAC)*.
- **SDK & Examples**:
  - `sdk/ainewshub.js` (`AINewsHubClient`), `sdk/examples/curl-examples.sh`, and `sdk/examples/python_example.py`.

### Optional Configuration (`.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `API_FREE_RATE_LIMIT_PER_MIN` / `API_PRO_RATE_LIMIT_PER_MIN` | `60` / `600` | Per-minute rate limits for Free vs Pro API keys |
| `API_FREE_DAILY_QUOTA` / `API_PRO_DAILY_QUOTA` | `1000` / `50000` | Daily request quotas for Free vs Pro API keys |
| `WEBHOOK_MAX_ATTEMPTS` | `3` | Retry attempts with exponential backoff for webhook deliveries |
| `WEBHOOK_TIMEOUT_MS` | `5000` | Per-attempt outbound HTTP timeout for webhook deliveries |

---

## Production Operations, Observability, Deployment & CHAOS Resilience

- **Health & Prometheus Metrics**:
  - `GET /healthz` — Liveness probe (`200 OK` whenever event loop is responsive).
  - `GET /readyz` — Readiness probe (`200 OK` when MongoDB is up, `503` when DB is down; surfaces Redis LRU fallback & queue status).
  - `GET /metrics` & `GET /api/v1/metrics` — Prometheus `0.0.4` scrape endpoint (HTTP latency histograms, SSE connections, queue depth, LLM calls, cache hit ratio).
- **Guides & Runbooks**:
  - [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) — Render (`render.yaml`), Railway (`railway.json`), Kubernetes (`k8s/`), MongoDB Atlas & `$vectorSearch` setup, and verified backup/restore commands.
  - [docs/CHAOS_CHECKLIST.md](./docs/CHAOS_CHECKLIST.md) — Verified graceful degradation matrix for MongoDB, Redis, LLM provider, SMTP, and S3 outages.
  - [CHANGELOG.md](./CHANGELOG.md) — Full version history (automated via `.releaserc.json`).

### Optional Configuration (`.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | *(empty)* | Optional OpenTelemetry OTLP HTTP trace exporter URL (`npm install --no-save @opentelemetry/sdk-node @opentelemetry/exporter-trace-otlp-http`) |
| `OTEL_SERVICE_NAME` | `ai-newshub` | Service name reported to OpenTelemetry |
| `SENTRY_DSN` / `SENTRY_ENVIRONMENT` | *(empty)* / `production` | Optional Sentry error reporting DSN (`npm install --no-save @sentry/node`) |
| `ENABLE_BACKUP_SCHEDULER` / `BACKUP_INTERVAL_HOURS` | `false` / `24` | Enables scheduled MongoDB SHA-256 verified backups |
| `BACKUP_RETENTION_DAYS` | `14` | Automatic pruning threshold for old local backup files |
| `BACKUP_S3_BUCKET`, `BACKUP_S3_REGION`, `BACKUP_S3_PREFIX` | *(empty)* | Optional S3 backup upload (`npm install --no-save @aws-sdk/client-s3`) |

---

## Standalone Windows Installation (`.exe`)

Build the standalone Windows portable app and self-extracting installer:
```bash
cd backend
npm run build:exe
```
Outputs in `installer/`:
- `installer/AI-NewsHub-Setup.exe` — Installs to `%LOCALAPPDATA%\AI-NewsHub`, creates Desktop & Start Menu shortcuts, and launches the app.
- `installer/AI-NewsHub-Portable/AI-NewsHub.exe` — Standalone executable (no Node.js required on target machine; requires MongoDB).

---

## Testing, Coverage, Contract & E2E Suites

```bash
cd backend
npm test
npm run test:coverage
npm run test:contract
npm run security:check
npm audit

# Optional Playwright end-to-end tests (with server running on :5000):
cd ..
npx playwright test --config=e2e/playwright.config.js
```

---

## Release History

- **`v3.14.0`** (`feat/production-grade`): Production-grade hardening — Prometheus `/metrics` (HTTP latency histograms, SSE connections, queue depth, LLM calls, cache hit ratio), `AsyncLocalStorage` `X-Request-Id` / W3C `X-Trace-Id` log propagation, optional OpenTelemetry OTLP & Sentry (`observabilityService.js`); `/healthz` & `/readyz` probes wired into non-root `Dockerfile` & `docker-compose.yml`; coverage threshold script (`npm run test:coverage` + `.c8rc.json`), fixture mutation factory (`tests/helpers/factory.js`), OpenAPI contract tests (`contract.test.js`), Playwright E2E suite (`e2e/`), and `productionGrade.test.js`; GitHub Actions Node 22/24 matrix + Docker Trivy scan + GHCR tag push + CodeQL + Dependabot + semantic-release (`CHANGELOG.md`); Render (`render.yaml`), Railway (`railway.json`), Kubernetes manifests (`k8s/`), `docs/DEPLOYMENT.md` (Atlas notes), scheduled SHA-256 backups + retention + S3 + `restore.js --dry-run`, and `docs/CHAOS_CHECKLIST.md`.
- **`v3.13.0`** (`feat/developer-ecosystem`): Full developer ecosystem — OpenAPI 3.1.0 spec (`openapiService.js`) served at `/api/docs/openapi.json` & self-hosted CSP-safe Swagger UI (`/api/docs`, `frontend/docs/`); Public API `free`/`pro` usage plans with `X-RateLimit-*` headers & Usage Dashboard (`GET /api/v1/developer/usage`); HMAC-SHA256 signed HTTPS webhooks (`Webhook`, `WebhookDelivery`, `webhookService.js`) with SSRF protection, exponential-backoff retries & delivery logs for `article.breaking`, `cluster.updated`, and `digest.ready`; per-topic, per-entity & per-public-collection RSS 2.0, Atom 1.0 & JSON Feed 1.1 output feeds (`feedExportService.js`); embeddable themeable Shadow DOM `<script>` & CSP-safe `<iframe>` widgets (`frontend/widget/`); privacy-respecting double-opt-in Topic Newsletter Builder with admin template editor, preview, unsubscribe & opt-in open/click tracking (`newsletterService.js`); JS SDK (`sdk/ainewshub.js`) + curl & Python examples; Developer Portal UI (`devPortal.js`); and `developerEcosystem.test.js`.
- **`v3.12.0`** (`feat/horizontal-scaling`): Horizontal scaling & performance optimization — optional Redis (`REDIS_URL`) + bounded in-memory LRU cache with TTL & tag-based invalidation (`cacheService.js`) wired across feeds, trending, digests, translations & search; optional BullMQ + local retry/DLQ job queue (`queueService.js`) for RSS, embeddings, translation, digests & notifications with `GET /api/v1/admin/queues` + DLQ replay UI; Redis Pub/Sub adapter for multi-replica SSE alerts (`eventBus.js`); MongoDB compound/text/partial indexes + `.explain()` CLI (`explain-queries.js`) + O(1) keyset cursor pagination (`utils/pagination.js`) on feeds & comments; native `zlib` Brotli/Gzip compression + ETag `304` + hashed immutable static asset manifest (`httpOptimize.js`, `build-static-manifest.js`); Nginx reverse proxy (`nginx/nginx.conf`) + Redis/Nginx multi-replica `docker-compose.yml` (`--scale app=3`); k6 load test suite (`loadtest/{feed,search,sse}.k6.js` + `REPORT_TEMPLATE.md`); and `scaling.test.js`.
- **`v3.11.0`** (`feat/analytics-moderation-suite`): Executive analytics & moderation suite — MongoDB aggregation pipelines (`adminAnalyticsService.js`) for DAU/WAU/MAU, weekly retention cohorts, top articles/publishers/topics, language/region splits, session lengths, and `view -> summary -> read -> share` conversion funnel (`GET /api/v1/admin/analytics/*` + CSV export); dependency-free SVG Admin Dashboard (`adminSuiteRenderer.js`) with date-range picker; automated 7-language comment moderation (`moderationService.js`, optional LLM, auto-hide threshold, stealth shadow-ban, and author appeal workflow); Publisher Quality Dashboard with auto-disable after N consecutive RSS failures + admin alerts; deterministic percentage-rollout & role-targeted Feature Flags (`FeatureFlag`, `featureFlagService.js`, `isEnabled()`); scheduled weekly admin email reports (`reportService.js`, `weeklyAdminReport` templates); Content Takedown workflow with cache invalidation, SSE broadcast, and Service Worker / offline vault Tombstone sync (`Tombstone`, `takedownService.js`, `GET /api/v1/sync/tombstones`, `syncTombstonesFromServer`); and `analyticsModeration.test.js`.
- **`v3.10.0`** (`feat/auth-security-hardening`): Hardened authentication & security suite — RFC 6238 TOTP 2FA (`totpService.js`) with offline SVG QR code, SHA-256 hashed single-use backup codes & optional `REQUIRE_ADMIN_2FA`, Google/GitHub OAuth/OIDC with verified-email-only account linking (`oauthService.js`), optional WebAuthn/Passkeys (`webauthnService.js` via `@simplewebauthn/server`), progressive-delay account lockout & suspicious new-device email alerts + Trusted Devices manager (`lockoutService.js`, `suspiciousLogin` templates), double-submit CSRF protection (`csrfDoubleSubmitGuard`, `ainewshub_csrf` + `X-CSRF-Token`), hashed scoped Personal API Keys with per-key rate limits (`ApiKey`, `apiKeyService.js`), TTL-governed Security Audit Log with Admin filter UI & CSV export (`AuditLog`, `auditService.js`), strengthened `Permissions-Policy`/`COOP`/`CORP`/`Referrer-Policy` headers, `npm run security:check` + Gitleaks CI secret scanning, and `authHardening.test.js`.
- **`v3.9.0`** (`feat/pwa-a11y-performance`): Full PWA upgrade (`manifest.webmanifest`, `192×192`/`512×512`/maskable PNG & SVG icons, install prompt banner `pwa.js`, standalone `offline.html`), versioned Service Worker strategies (`swStrategies.js` — Cache-First static, Stale-While-Revalidate feeds, Background Sync replay for offline bookmarks/reactions/comments/feedback), mobile-first UX (`mobileUx.js` — 8-tab bottom navigation, swipe-right bookmark / swipe-left not-interested cards, pull-to-refresh, infinite scroll with skeleton loaders), WCAG 2.2 AA accessibility (`keyboard.js` — `j`/`k`/`s`/`o`/`/`/`?` shortcuts + help modal, `<dialog>` focus restore, `aria-live="assertive"` SSE alerts, skip links, High-Contrast theme, Dyslexia-friendly font mode), dynamic `import()` lazy-loading + responsive lazy images, non-blocking Lighthouse CI (`lighthouserc.json` + `.github/workflows/ci.yml`), and `pwaA11y.test.js`.
- **`v3.8.0`** (`feat/premium-reading-experience`): Full-text readability extraction (`readabilityService.js` with `@mozilla/readability` + `jsdom`, reused SSRF guard, offline fallback & `News.fullText` cache), distraction-free Reader Mode UI (`readerMode.js` — font family/size/spacing/width, Light/Sepia/Dark themes, scroll progress bar), color highlights & notes (`Annotation` model with strict owner-only enforcement, offline cache & cross-device sync), drag-and-drop Collections/Folders with privacy-enforced public shareable slugs (`Collection` model, `collections.js`), Read-Later queue with total estimated reading minutes, Markdown & PDF 1.4 export (`exportService.js`), HTML5 Canvas PNG + SVG shareable summary cards (`shareCard.js`), and `reading.test.js`.
- **`v3.7.0`** (`feat/model-c-recsys`): Model C recommendation engine with time-decayed per-user embedding interest vector (`User.interestProfile`, incremental updates), batched implicit signal tracking (`POST /api/v1/interactions/implicit`, `implicitTracker.js`), cold-start onboarding + 10-card **"Swipe to Teach"** calibration (`onboarding.js`), MMR diversity re-ranking with **Familiar ↔ Explore** slider, **Perspective Balance** meter, `"Because you read X"` / `"Trending in your city"` explainability, offline evaluation harness (`evaluate-recsys.js` + `evaluationService.js` + Admin Console view), deterministic 3-arm A/B/C bucketing with CTR + dwell lift reporting, and `modelC.test.js`.
- **`v3.6.0`** (`feat/multichannel-notifications`): Multi-channel notifications with VAPID Web Push (`pushService.js`, `PushSubscription`, `/api/v1/push/subscribe` & `/unsubscribe`, `sw.js` `push` & `notificationclick`), Nodemailer email service (`mailService.js`) with Ethereal/console dev fallback and HTML + plain-text templates (`backend/templates/`), optional Telegram Bot webhook (`telegramService.js` — `/start <token>`, `/digest`, `/search <query>`, breaking alerts), per-user channel × category preference matrix, timezone-aware quiet hours, `maxPerDay` cap, HMAC-signed one-click unsubscribe links, deduplicating & retrying dispatcher (`notificationDispatcher.js` + `NotificationDelivery`), dedicated Notification Settings tab + upgraded In-App Notification Center UI, and `notifications.test.js`.
- **`v3.5.0`** (`feat/multilingual-support`): Automatic language detection (`languageService.js` — Unicode scripts + Devanagari Hindi/Marathi disambiguation + n-gram fallback) stored in `News.language`, seeded regional RSS feeds (`regionalFeeds.js`) for Kannada/Hindi/Tamil/Telugu/Marathi/Bengali + custom feed registration, persistent MongoDB `Translation` cache, cross-lingual embedding clustering, `User.preferences.readingLanguages` auto-filtering, 7-language UI localization (`frontend/js/i18n/{en,kn,hi,ta,te,mr,bn}.json` + `t()` + language switcher), Web Speech Recognition voice search (`voice.js`), hands-free **Read My Digest (Top 5)** TTS queue, phonetic transliteration (`bengaluru` → `ಬೆಂಗಳೂರು`), and `multilingual.test.js`.
- **`v3.4.0`** (`feat/fact-checking-reputation`): Checkable claim extraction (`claimService.js`), optional Google Fact Check Tools API + local `FactChecks` offline fallback, cross-source publisher corroboration, nightly `Publisher.reputation` job, shortened URL / domain-mismatch / publish-date checks, expandable **"Why this score?"** 6-factor bar panel, RBAC Editor/Admin verdict overrides with audit history, and `factCheck.test.js`.
- **`v3.3.0`** (`feat/entity-topic-intelligence`): Named Entity Extraction (`PERSON`/`ORG`/`LOCATION`/`EVENT`) with India-focused gazetteer (incl. Bengaluru, Mysuru, Mangaluru, Hubballi), TF-IDF topic modeling & subtopics, exponential time-decayed trending engine (`24h`/`7d`), Entity Pages with sentiment trend & co-occurring entities, Local News mode ("Near me / My city"), Trending ticker & Entity modal UI, and `intelligence.test.js`.
- **`v3.2.0`** (`feat/pluggable-llm-rag`): Pluggable LLM layer (Ollama, OpenAI-compatible, Anthropic, `none` fallback), abstractive summarization (`short`, `medium`, `detailed`, `eli12`, `bullets`), embedding-backed RAG assistant with clickable citation chips & SSE streaming, 7-day `LlmCache` TTL, per-user daily quota (`LlmQuota`), admin LLM usage metrics, prompt-injection defense, and `llm.test.js`.
- **`v3.1.0`** (`feat/semantic-search`): Semantic & hybrid vector search (`@xenova/transformers` / OpenAI-compatible / Ollama / offline fallback), optional Atlas `$vectorSearch`, embedding-backed related articles & clustering, `reindex-embeddings.js` batch CLI, Semantic toggle & "More like this" UI, and `semanticSearch.test.js`.
- **`v3.0.0`** (`feat/ai-ecosystem-v3`): Multi-length summaries, 7-language translation, Web Speech TTS, AI digests & assistant, credibility/bias auditing, RSS scheduler, SSE breaking alerts, scrypt auth + RBAC + GDPR, Docker, CI, and Windows `.exe` installer.
- **`v2.0.0`** (`feat/modular-ui-security`): Modular architecture, UI/UX overhaul, security hardening, automated tests, and Windows installer builder.
- **`v1.0.0`**: Baseline initial repository state.

See [MONGODB_COMMANDS.md](./MONGODB_COMMANDS.md) for MongoDB aggregation shell commands.
