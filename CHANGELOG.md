# Changelog

All notable changes to **AI NewsHub** follow Semantic Versioning and Conventional Commits (compatible with `.releaserc.json` / `semantic-release`).

## [4.0.0] - 2026-12-29
### Added
- **Podcast-Style Daily Audio Briefings**: `audioBriefingService.js` generates structured daily scripts (`Intro`, `5 Stories`, `Outro`) via LLM or deterministic local broadcast prose with chapter timestamps, downloadable transcript, persistent cross-tab mini-player (`audioPlayer.js`), sleep timer (`5m`/`15m`/`30m`), **Media Session API** background playback controls, and optional server-side **Piper TTS** hook (`TTS_PROVIDER=piper`, `PIPER_TTS_URL`, `PIPER_VOICE`).
- **Video & YouTube News**: YouTube channel Atom RSS ingestion (`<yt:videoId>` / `<media:description>` parsing in `rssService.js`), `videoService.js` registration & transcript summarization, privacy-enhanced `youtube-nocookie.com` embeds with minimal CSP `frame-src` update, and a pre-seeded sample video news article (`N119`).
- **Cached Story Explainers**: `ClusterExplainer` Mongoose model and `explainerService.js` generating **Background**, **Key Players**, **Timeline**, and **What to Watch Next** per story cluster — cached in MongoDB and automatically regenerated whenever the cluster grows.
- **Personal Weekly Wrapped & Year in News**: `wrappedService.js` and `wrapped.js` delivering 7-day / 365-day reading stats, top beats, bias balance score, languages read, reader persona, streak, badges, and a downloadable `1200×630` Canvas PNG share card.
- **Gamification v2**: Live weekly challenges, **3 new badge families** (**Fact-Checker**, **Polyglot**, **Explorer**), ISO-week XP tracking, and strictly opt-in, privacy-safe **Leagues & Leaderboards** (`Bronze`/`Silver`/`Gold`/`Platinum`, alias-only, zero PII).
- **Documentation & Polish**: Rewritten v4.0 `README.md` with Mermaid architecture diagram and screenshot placeholders, `CONTRIBUTING.md`, `SECURITY.md`, `docs/API_QUICK_REFERENCE.md`, expanded 24-collection `MONGODB_COMMANDS.md`, full `.env.example` parity (`EMBEDDING_DIMENSION` + Piper TTS vars), and `backend/tests/v4Multimedia.test.js`.

## [3.14.0] - 2026-12-28
### Added
- **Observability**: Prometheus `/metrics` endpoint (HTTP latency histograms, SSE active connections, queue depth, LLM call outcomes, cache hit ratio), `AsyncLocalStorage` `X-Request-Id` / W3C `X-Trace-Id` log propagation, optional OpenTelemetry OTLP exporter, and optional Sentry error capture.
- **Health Endpoints**: Kubernetes/Docker `/healthz` (liveness) and `/readyz` (MongoDB, Redis, queue readiness) wired into `Dockerfile` `HEALTHCHECK` and `docker-compose.yml`.
- **Testing & Contract Verification**: Node coverage threshold script (`npm run test:coverage`) + `.c8rc.json`, fixture mutation factory (`tests/helpers/factory.js`), OpenAPI 3.1 contract tests (`tests/contract.test.js`), Playwright E2E suite (`e2e/`), and `productionGrade.test.js`.
- **CI/CD & Supply-Chain Security**: Node `22` + `24` CI matrix, Docker build + Trivy vulnerability scan + GHCR tag push, CodeQL workflow, Dependabot config, and semantic-release config.
- **Deployment & Ops**: Render Blueprint (`render.yaml`), Railway config (`railway.json`), full Kubernetes manifests (`k8s/`), MongoDB Atlas & Deployment guide (`docs/DEPLOYMENT.md`), scheduled backups with retention + optional S3 upload + verified `restore.js --dry-run`, and CHAOS resilience runbook (`docs/CHAOS_CHECKLIST.md`).

## [3.13.0] - 2026-12-27
### Added
- OpenAPI 3.1.0 spec + self-hosted CSP-safe Swagger UI (`/api/docs`), Free/Pro API plans with `X-RateLimit-*` headers & Usage Dashboard, HMAC-SHA256 signed SSRF-protected webhooks, per-topic/entity/collection RSS/Atom/JSON output feeds, Shadow DOM & iframe embeddable widgets, double opt-in Topic Newsletter Builder, and JS/curl/Python SDK.

## [3.12.0] - 2026-12-26
### Added
- Optional Redis + bounded in-memory LRU cache with tag invalidation, optional BullMQ + local retry/DLQ queues (`GET /api/v1/admin/queues`), Redis Pub/Sub SSE EventBus, MongoDB compound/text/partial indexes + `explain-queries.js`, keyset cursor pagination, native `zlib` Brotli/Gzip compression + ETag `304`, Nginx reverse proxy + scaled `docker-compose.yml`, and k6 load tests (`/loadtest`).

## [3.11.0] - 2026-12-25
### Added
- MongoDB aggregation analytics suite (DAU/WAU/MAU, cohorts, funnel, segments), dependency-free SVG Admin Dashboard, automated 7-language comment moderation + appeals + shadow-ban, Publisher Quality Dashboard with auto-disable, deterministic Feature Flags + `isEnabled()`, weekly admin email reports, and Content Takedown Tombstone sync.

## [3.10.0] - 2026-12-24
### Added
- TOTP 2FA with offline QR & hashed single-use backup codes, Google/GitHub OAuth with verified-email linking, optional WebAuthn Passkeys, account lockout + suspicious login email alerts + Trusted Devices, double-submit CSRF protection, Personal Scoped API Keys, TTL Security Audit Log + CSV export, and Gitleaks CI scanning.

## [3.9.0] - 2026-12-23
### Added
- Full PWA (`manifest.webmanifest`, install prompt, offline fallback, Background Sync, SWR/Cache-First SW strategies), mobile-first bottom nav/swipe/pull-to-refresh/infinite scroll, WCAG 2.2 AA keyboard shortcuts + High-Contrast + Dyslexia font, dynamic `import()` lazy loading, and Lighthouse CI.

## [3.8.0] - 2026-12-22
### Added
- Full-text readability extraction, distraction-free Reader Mode, color highlights & notes (`Annotation`), drag-and-drop public/private Collections, Read-Later queue, Markdown/PDF export, and Canvas PNG/SVG shareable summary cards.

## [3.7.0] - 2026-12-21
### Added
- Model C recommendation engine (time-decayed embedding interest vector, batched implicit signals, 10-card onboarding calibration, MMR diversity slider, Perspective Balance meter, offline evaluation harness, 3-arm A/B/C lift reporting).

## [3.6.0] - 2026-12-20
### Added
- Multi-channel notifications (VAPID Web Push, Nodemailer email templates, Telegram Bot webhook, preference matrix, quiet hours, signed one-click unsubscribe, deduplicating retry dispatcher).

## [3.5.0] - 2026-12-19
### Added
- Automatic 7-language detection, regional RSS feeds, persistent MongoDB translation cache, cross-lingual clustering, full 7-language UI i18n, Web Speech voice search, Top-5 hands-free digest TTS, and phonetic transliteration.

## [3.4.0] - 2026-12-18
### Added
- Checkable claim extraction, Google Fact Check API + offline local fallback, cross-source corroboration, nightly `Publisher.reputation`, expandable 6-factor score breakdown UI, URL/image checks, and RBAC editor overrides.

## [3.3.0] - 2026-12-17
### Added
- Named Entity Recognition + India gazetteer, TF-IDF topic modeling, time-decayed Trending engine (`24h`/`7d`), Entity Pages, and Local News ("Near me / My city") mode.

## [3.2.0] - 2026-12-16
### Added
- Pluggable LLM layer (Ollama, OpenAI-compatible, Anthropic, `none`), abstractive summaries (`eli12`, `bullets`), streaming RAG assistant with clickable citations, 7-day `LlmCache`, daily user quotas, and prompt-injection defense.

## [3.1.0] - 2026-12-15
### Added
- Semantic & hybrid vector search (`@xenova/transformers` / OpenAI / Ollama / offline fallback), Atlas `$vectorSearch` path, embedding-backed related articles, and `reindex-embeddings.js`.

## [3.0.0] - 2026-12-14
### Added
- AI NewsHub v3.0 core ecosystem (extractive summaries, translation, TTS, digests, assistant, credibility/bias auditing, RSS scheduler, SSE alerts, scrypt auth, RBAC, GDPR, Docker, CI, Windows `.exe` builder).
