# AI NewsHub v4.0 — Intelligent Multilingual News & Multimedia Ecosystem

[![CI](https://img.shields.io/badge/CI-GitHub%20Actions-2088FF?logo=githubactions&logoColor=white)](.github/workflows/ci.yml)
[![Version](https://img.shields.io/badge/release-v4.0.0-1d4ed8)](CHANGELOG.md)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![MongoDB](https://img.shields.io/badge/MongoDB-7%2B%20%2F%20Atlas-47A248?logo=mongodb&logoColor=white)](MONGODB_COMMANDS.md)
[![License](https://img.shields.io/badge/license-MIT-0f766e)](CONTRIBUTING.md)

**AI NewsHub v4.0** is a production-grade, privacy-first, full-stack news intelligence platform built with **Node.js 22**, **Express**, **MongoDB/Mongoose**, and a **vanilla ES Modules PWA frontend** — designed to boot in seconds with **zero external API keys required** (`docker compose up`) while seamlessly scaling up with optional LLMs, embeddings, Redis, BullMQ, Piper TTS, OpenTelemetry, Sentry, and Kubernetes.

---

## Key Capabilities (v4.0.0)

### 1. AI Intelligence, Semantic Search & Pluggable LLMs
- **Semantic & Hybrid Vector Search**: Local `@xenova/transformers` (`all-MiniLM-L6-v2`) or OpenAI/Ollama embeddings with deterministic offline fallback, optional MongoDB Atlas `$vectorSearch`, hybrid ranking (`0.6` semantic + `0.4` keyword), and embedding-powered **Related Articles**.
- **Pluggable LLM Layer**: Switch seamlessly between `none` (zero-key offline extractive fallback), `ollama`, `openai` (OpenAI-compatible), and `anthropic` via env vars. Includes **7-day MongoDB `LlmCache`**, per-user daily quotas, **prompt-injection defense** (`<<<UNTRUSTED_ARTICLE_START>>>` delimiters + instruction stripping), abstractive summaries (`short`, `medium`, `detailed`, `Explain like I'm 12`, `Bullet takeaways`), and a **streaming SSE RAG Assistant** with clickable source citation chips.
- **Named Entity, Topic & Local News Intelligence**: Rule/gazetteer + optional LLM extraction (`PERSON`, `ORG`, `LOCATION`, `EVENT`) with an India-focused gazetteer (states & cities including Bengaluru, Mysuru, Mangaluru, Hubballi), TF-IDF subtopics, time-decayed **Trending Engine (`24h`/`7d`)**, **Entity Profile Modals**, and **"Near me / My city"** local feed boosting.

### 2. Multimedia, Explainers, Wrapped & Gamification v2 *(New in v4.0)*
- **Podcast-Style Audio Briefings**: Generates a structured daily audio briefing (`Intro`, `5 Stories`, `Outro`) via LLM or deterministic local broadcast prose, played in a **persistent bottom mini-player** across all tabs with clickable chapter markers, **Sleep Timer** (`5m`/`15m`/`30m`), **Media Session API** background controls, downloadable timestamped transcript, and an optional server-side **Piper TTS** hook (`TTS_PROVIDER=piper`).
- **Video / YouTube News**: Add YouTube channel Atom RSS feeds (`https://www.youtube.com/feeds/videos.xml?channel_id=...`), auto-parse `<yt:videoId>`, watch inside privacy-enhanced **`youtube-nocookie.com`** embeds (strict minimal CSP `frame-src`), inspect transcripts, and summarize video transcripts with one click.
- **Story Explainers**: Cached per story cluster (`ClusterExplainer`) with **Background**, **Key Players**, **Timeline**, and **What to Watch Next** — automatically regenerated whenever new articles join the cluster.
- **Personal Weekly Wrapped & Year in News**: Reading volume, top topics, bias & perspective balance score, languages read, streak, reader persona, and a **1200×630 shareable PNG Wrapped Card** rendered via HTML5 Canvas.
- **Gamification v2**: Live weekly challenges, **3 new badge families** (**Fact-Checker**, **Polyglot**, **Explorer**), and **strictly opt-in, privacy-safe Leagues & Leaderboards** (`Bronze`/`Silver`/`Gold`/`Platinum`, alias-only, zero PII).

### 3. Credibility, Multilingual & Personalized Recommendations
- **Explainable Fake-News & Bias Auditing**: Checkable claim extraction, Google Fact Check API + offline `FactCheck` collection fallback, cross-source corroboration, nightly `Publisher.reputation`, URL/date integrity checks, expandable 6-factor **"Why this score?"** breakdown, and RBAC **Editor Overrides**.
- **7-Language Multilingual Support**: Automatic script/n-gram language detection (`en`, `kn`, `hi`, `ta`, `te`, `mr`, `bn`), regional RSS feeds, persistent MongoDB `Translation` cache, cross-lingual clustering, complete 7-language UI localization (`t()`), Web Speech voice search, Top-5 hands-free digest TTS, and phonetic transliteration.
- **Model C Recommendation Engine**: Exponentially time-decayed user embedding vectors, batched implicit signals (dwell, scroll depth, TTS listens, shares), 10-card swipe cold-start onboarding, **Maximal Marginal Relevance (MMR)** diversity slider (`Familiar <-> Explore`), **Perspective Balance** meter, 3-arm A/B/C bucketing, and an offline `Precision@k`/`Recall@k`/`NDCG@k` evaluation harness.

### 4. Premium Reading, Accessible PWA & Multi-Channel Notifications
- **Premium Reading Experience**: SSRF-protected `@mozilla/readability` full-text extraction cached in `News.fullText`, distraction-free Reader Mode (font family/size/spacing/width + light/sepia/dark), cross-device/offline **Highlights & Notes**, drag-and-drop **Collections** (public/private shareable slugs), Read-Later queue, Markdown/PDF export, and Canvas/SVG shareable summary cards.
- **Full Accessible PWA (WCAG 2.2 AA)**: `manifest.webmanifest`, install prompt, versioned Service Worker (`v4.0`) with Cache-First static, Stale-While-Revalidate feeds, Background Sync queue, mobile bottom nav + swipe gestures + pull-to-refresh + infinite scroll, keyboard shortcuts (`j`/`k`/`s`/`o`/`/`/`?`), High-Contrast & Dyslexia-friendly font modes, and lazy dynamic `import()`.
- **Multi-Channel Notifications**: VAPID Web Push, Nodemailer HTML/plain-text email templates (with console/Ethereal dev fallback), optional Telegram Bot webhook, per-channel/category preference matrix, timezone quiet hours, daily caps, signed one-click unsubscribe links, and deduplicating retry queue.

### 5. Enterprise Security, Moderation, Scaling, Developer Ecosystem & Production Ops
- **Hardened Auth & Security**: `scrypt` password hashing, HttpOnly HMAC session cookies, **TOTP 2FA** (offline QR + hashed single-use backup codes), **Google & GitHub OAuth** with verified-email linking, optional **WebAuthn Passkeys**, account lockout + suspicious login email alerts + Trusted Devices, double-submit **CSRF** + Fetch Metadata, scoped **Personal API Keys**, TTL **Audit Logs** with CSV export, strict CSP, and Gitleaks CI.
- **Analytics & Moderation Suite**: MongoDB aggregation pipelines (DAU/WAU/MAU, cohorts, funnel, segments), dependency-free SVG Admin Dashboard, automated 7-language comment moderation + shadow-ban + appeals, Publisher Quality Dashboard with auto-disable, deterministic **Feature Flags** (`isEnabled()`), weekly admin email summaries, and **Content Takedown Tombstones** propagated via SSE & SW.
- **Horizontal Scaling & Developer Ecosystem**: Optional Redis + bounded LRU cache with tag invalidation, optional BullMQ + local retry/DLQ queues, Redis Pub/Sub SSE EventBus, keyset cursor pagination, native Brotli/Gzip compression + ETag `304`, Nginx reverse proxy (`docker compose up --scale app=3`), k6 load tests (`/loadtest`), self-hosted CSP-safe **OpenAPI 3.1 Swagger UI (`/api/docs`)**, Free/Pro API usage plans (`X-RateLimit-*`), HMAC-SHA256 SSRF-checked **Webhooks**, per-topic/entity/collection **RSS/Atom/JSON Output Feeds**, Shadow DOM & iframe **Embeddable Widgets**, double opt-in **Newsletter Builder**, and tiny JS/curl/Python **SDK** (`sdk/ainewshub.js`).
- **Production Observability & Deployment**: Prometheus `/metrics`, `/healthz` & `/readyz`, request/trace ID log correlation, optional OpenTelemetry & Sentry, Node coverage thresholds + Playwright E2E + OpenAPI contract tests, CodeQL + Trivy + Dependabot CI/CD, Render/Railway/Kubernetes manifests (`k8s/`), SHA-256 verified scheduled backups with optional S3 upload & `restore.js --dry-run`, CHAOS checklist, and Windows single-executable `.exe` builder.

---

## Architecture Overview

```mermaid
flowchart TB
  subgraph Clients["Clients & Integrations"]
    PWA["Browser PWA (Vanilla ESM + Service Worker v4.0)"]
    WIDGET["Embeddable Widget (Shadow DOM / Iframe)"]
    SDK["JS / Python / curl SDK + RSS/Atom/JSON Readers"]
  end

  subgraph Edge["Edge / Reverse Proxy"]
    NGINX["Nginx Reverse Proxy (HTTP/2, SSE buffering off, Static Cache)"]
  end

  subgraph AppCluster["Horizontally Scaled Node.js 22 Express Cluster"]
    API["Express /api/v1 Routers + Helmet CSP + CSRF + Rate Limiter"]
    AI["AI Layer: Embeddings + Pluggable LLM + NLP + Explainers + Audio Briefing"]
    RECS["Model A/B/C RecSys + MMR + Fact-Checker + Moderation + Gamification v2"]
    JOBS["Background Queues (BullMQ or Local Retry/DLQ) & RSS/YouTube Scheduler"]
    OBS["Observability: /healthz, /readyz, /metrics (Prometheus), Request IDs"]
  end

  subgraph Data["Core & Optional Infrastructure"]
    MONGO[("MongoDB 7+ / Atlas (24 Collections, Compound/Text/Vector Indexes)")]
    REDIS[("Optional Redis (Cache + BullMQ + SSE Pub/Sub)")]
    OPT["Optional External Providers: Ollama / OpenAI / Anthropic / Piper TTS / SMTP / S3 / OTEL"]
  end

  PWA --> NGINX
  WIDGET --> NGINX
  SDK --> NGINX
  NGINX --> API
  API --> AI
  API --> RECS
  API --> JOBS
  API --> OBS
  AI --> MONGO
  RECS --> MONGO
  JOBS --> MONGO
  API -. "falls back to in-memory LRU & EventEmitter" .-> REDIS
  AI -. "zero-key offline fallbacks" .-> OPT
```

---

## Quick Start (Zero API Keys Required)

### Option A: One-Command Docker Compose (Recommended)
A fresh clone boots with MongoDB, auto-seeded multilingual articles + sample YouTube video news, and **zero external API keys**:

```bash
git clone https://github.com/adithyaNeuralLab/AI-News-Recommendation.git
cd AI-News-Recommendation
docker compose up --build
```

Open **http://localhost:5000** (or **http://localhost:8080** via Nginx when running scaled mode):
- Web App: `http://localhost:5000`
- Interactive API Docs (OpenAPI 3.1): `http://localhost:5000/api/docs`
- Liveness / Readiness / Prometheus Metrics: `/healthz`, `/readyz`, `/metrics`

To test horizontal scaling (3 Node replicas behind Nginx + Redis):
```bash
docker compose up --build --scale app=3
```

### Option B: Local Node.js 22 Development
```bash
cd backend
cp .env.example .env
npm ci
npm run seed   # optional; server also auto-seeds on first boot when DB is empty
npm run dev
```

---

## Screenshots (Placeholders)

> Add captured screenshots to `docs/screenshots/` to populate the gallery below:

| View | Preview |
|---|---|
| **For You Feed, Trending Ticker & Persistent Podcast Mini-Player** | `![AI NewsHub v4.0 Feed](docs/screenshots/01-feed-and-audio-player.png)` |
| **Article Modal with YouTube Nocookie Embed, Transcript & Why-This-Score** | `![Video News & Fact-Check](docs/screenshots/02-video-and-factcheck.png)` |
| **Story Explainer (Background / Key Players / Timeline / Watch Next)** | `![Story Explainer](docs/screenshots/03-story-explainer.png)` |
| **Weekly Wrapped Shareable Card, Challenges & Opt-In Leagues** | `![Wrapped & Gamification v2](docs/screenshots/04-wrapped-and-leagues.png)` |
| **Admin Analytics, Moderation, Publisher Quality & OpenAPI Docs** | `![Admin & Developer Portal](docs/screenshots/05-admin-and-docs.png)` |

---

## Project Structure

```text
news_recommendation_system/
├── backend/
│   ├── config/                # db.js, env.js
│   ├── controllers/           # Modular REST/SSE controllers (incl. multimediaController.js)
│   ├── data/                  # seedData.js, regionalFeeds.js, indiaGazetteer.js, profanityLists.js
│   ├── middleware/            # auth.js, security.js (CSP/CSRF/RateLimit), validate.js, httpOptimize.js, requestContext.js
│   ├── models/                # 24 Mongoose schemas (News, User, ClusterExplainer, Interaction, Publisher, ...)
│   ├── routes/                # Versioned /api/v1 & /api routers (incl. multimediaRoutes.js)
│   ├── scripts/               # seed.js, reindex-embeddings.js, evaluate-recsys.js, backup.js, restore.js, build-exe.js, explain-queries.js
│   ├── services/              # AI, LLM (llm/), embeddings, videoService, audioBriefingService, explainerService, wrappedService, gamificationService, recsys, notifications, webhooks, feeds, observability
│   ├── templates/             # Email HTML/text & newsletter templates
│   ├── tests/                 # 16 Node native test suites + contract tests + fixture factories
│   ├── utils/                 # ai.js (NLP), logger.js, metrics.js
│   ├── .env.example           # Every environment variable documented with zero-key defaults
│   ├── app.js & server.js     # Express factory & lifecycle entrypoint
├── frontend/
│   ├── css/                   # tokens.css, base.css, layout.css, components.css
│   ├── docs/                  # Self-hosted CSP-safe Swagger/OpenAPI UI (/api/docs)
│   ├── icons/                 # PWA icons (SVG, 192, 512, maskable)
│   ├── js/                    # Vanilla ESM modules (audioPlayer.js, wrapped.js, modals.js, main.js, api.js, swStrategies.js, i18n/{en,kn,hi,ta,te,mr,bn}.json, renderers/)
│   ├── widget/                # Embeddable Shadow DOM script & CSP-safe iframe widget
│   ├── index.html, offline.html, manifest.webmanifest, sw.js
├── sdk/                       # Tiny JS client (ainewshub.js) + curl & Python examples
├── e2e/                       # Playwright end-to-end test suite
├── loadtest/                  # k6 feed, search & SSE load-test scripts + report template
├── k8s/                       # Kubernetes Deployment, Service, Ingress, HPA, ConfigMap, Secret templates
├── nginx/                     # Reverse proxy config for scaled multi-replica deployments
├── docs/                      # API_QUICK_REFERENCE.md, DEPLOYMENT.md, CHAOS_CHECKLIST.md
├── .github/workflows/         # ci.yml (matrix + coverage + Trivy + GHCR + Lighthouse + Gitleaks), codeql.yml
├── Dockerfile, docker-compose.yml, render.yaml, railway.json
├── CHANGELOG.md, CONTRIBUTING.md, SECURITY.md, MONGODB_COMMANDS.md
```

---

## Testing, Quality & Build Commands

```bash
# Run full Node native test suite (16 suites, unit + integration + contract + security)
cd backend
npm test

# Run with coverage thresholds (lines >= 55%, branches >= 45%, functions >= 50%)
npm run test:coverage

# Run OpenAPI 3.1 contract tests
npm run test:contract

# Run v4.0 Multimedia, Explainers, Wrapped & Gamification v2 tests
node --test tests/v4Multimedia.test.js

# Run security & dependency audit
npm run security:check
npm audit --omit=dev

# Run Playwright End-to-End suite (requires running app + Playwright installed)
npx playwright test

# Run k6 load tests against http://localhost:5000
k6 run loadtest/feed.k6.js

# Build standalone Windows .exe + AI-NewsHub-Setup.exe (run on Windows with Node 22)
cd backend && npm run build:exe
```

---

## Environment Variables

Every external integration is **100% optional** and controlled via `backend/.env` (see [`backend/.env.example`](backend/.env.example) for the complete list):

| Category | Key Variables | Zero-Key Default |
|---|---|---|
| Core & Database | `PORT`, `MONGODB_URI`, `CLIENT_URL`, `AUTO_SEED` | `5000`, `mongodb://127.0.0.1:27017/NewsRecommendationDB` |
| Embeddings | `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL`, `EMBEDDING_URL`, `EMBEDDING_DIMENSION`, `ATLAS_VECTOR_INDEX` | `local` (deterministic fallback offline) |
| Pluggable LLM | `LLM_PROVIDER`, `LLM_MODEL`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_DAILY_QUOTA`, `LLM_CACHE_TTL_DAYS` | `none` (extractive & deterministic local synthesis) |
| Audio TTS (v4.0) | `TTS_PROVIDER`, `PIPER_TTS_URL`, `PIPER_VOICE` | `browser` (Web Speech API + Media Session) |
| Fact-Check & RSS | `FACTCHECK_API_KEY`, `NEWS_API_KEY`, `ENABLE_RSS_SCHEDULER`, `RSS_MAX_CONSECUTIVE_FAILURES` | Offline local `FactCheck` seed & safe RSS |
| Auth & Security | `SESSION_SECRET`, `COOKIE_SECURE`, `REQUIRE_ADMIN_2FA`, `GOOGLE_CLIENT_ID`, `GITHUB_CLIENT_ID`, `WEBAUTHN_RP_ID` | Dev secret, local scrypt + TOTP 2FA |
| Notifications | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `SMTP_HOST`, `TELEGRAM_BOT_TOKEN` | Console/Ethereal dev preview & In-App alerts |
| Scaling & Ops | `REDIS_URL`, `ENABLE_BULLMQ`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `SENTRY_DSN`, `BACKUP_S3_BUCKET` | In-memory LRU, local retry/DLQ, local JSON backups |

---

## Documentation Index

- **[API Quick Reference](docs/API_QUICK_REFERENCE.md)** — Summary of all `/api/v1` endpoints, auth, rate limits, and curl examples
- **[Deployment Guide](docs/DEPLOYMENT.md)** — Docker Compose, Render, Railway, Kubernetes (`k8s/`), and MongoDB Atlas setup
- **[CHAOS & Resilience Checklist](docs/CHAOS_CHECKLIST.md)** — Graceful degradation behavior when MongoDB, Redis, or LLM is unavailable
- **[MongoDB Commands & Collections](MONGODB_COMMANDS.md)** — All 24 collections, indexes, and aggregation pipelines
- **[Changelog](CHANGELOG.md)** — Full version history from `v3.0.0` to `v4.0.0`
- **[Contributing Guide](CONTRIBUTING.md)** & **[Security Policy](SECURITY.md)**
