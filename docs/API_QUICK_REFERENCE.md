# AI NewsHub v4.0 — API Quick Reference

All endpoints are served under **`/api/v1`** (and aliased under `/api` for backward compatibility). Interactive OpenAPI 3.1 documentation is live at **`GET /api/docs`** and downloadable at **`GET /api/docs/openapi.json`**.

## Authentication & Rate Limits

- **Session Cookie**: Sign in via `POST /api/v1/auth/login` (sets `HttpOnly` session cookie + `ainewshub_csrf` cookie). Include `X-CSRF-Token: <cookie>` on write requests.
- **Public / Personal API Key**: Send `X-API-Key: anh_live_...` or `Authorization: Bearer anh_live_...`. Responses include `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `X-RateLimit-Plan` (`free` or `pro`).

## Endpoint Summary

| Group | Method & Path | Description |
|---|---|---|
| **System & Ops** | `GET /healthz` / `GET /readyz` | Liveness & dependency readiness (MongoDB, Redis, Queues) |
| | `GET /metrics` | Prometheus scrape metrics (latency histograms, SSE, LLM, cache, queues) |
| | `GET /api/v1/health`, `GET /api/v1/monitoring/metrics` | JSON health & runtime metrics snapshot |
| | `GET /api/v1/flags/evaluate?userId=...` | Evaluate deterministic percentage/role feature flags |
| **News & Search** | `GET /api/v1/news` | List/filter news (supports `sort=hybrid\|semantic`, `paginated=true&cursor=...`) |
| | `GET /api/v1/news/semantic-search?q=...&mode=hybrid` | Vector semantic & hybrid (`0.6` semantic + `0.4` keyword) search |
| | `GET /api/v1/news/:newsId/related` | Semantically related articles |
| | `GET /api/v1/news/:newsId/fact-check` | 6-factor credibility breakdown, claims, corroboration & URL checks |
| | `POST /api/v1/news/:newsId/fact-check/override` | Editor/Admin pinned credibility verdict with audit log |
| **Multimedia (v4.0)** | `GET /api/v1/multimedia/audio-briefing/:userId` | Podcast-style daily briefing (`Intro` + 5 stories + `Outro`) & chapters |
| | `GET /api/v1/multimedia/audio-briefing/:userId/transcript` | Download timestamped plain-text briefing transcript |
| | `POST /api/v1/multimedia/audio-briefing/synthesize` | Optional Piper server-side TTS (falls back to browser TTS) |
| | `GET /api/v1/multimedia/videos` | List YouTube / video news items (`youtube-nocookie.com` embed URLs) |
| | `POST /api/v1/multimedia/youtube/channel` | Register a YouTube channel Atom RSS feed (`UC...`) |
| | `POST /api/v1/multimedia/videos/:newsId/summarize` | Summarize video transcript via LLM or extractive fallback |
| | `GET /api/v1/multimedia/explainers/:clusterId` | Cached Story Explainer (auto-regenerates when cluster grows) |
| | `GET /api/v1/multimedia/wrapped/:userId?period=weekly\|yearly` | Personal Weekly Wrapped / Year in News stats & share-card data |
| | `GET /api/v1/multimedia/gamification/:userId` | Weekly challenges, Fact-Checker/Polyglot/Explorer badges & league tier |
| | `PATCH /api/v1/multimedia/gamification/:userId/league-opt-in` | Opt in/out of alias-only leaderboard |
| | `GET /api/v1/multimedia/leaderboard?league=All` | Strictly opt-in, privacy-safe alias leaderboard |
| **Intelligence** | `GET /api/v1/trending?window=24h\|7d` | Time-decayed trending topics & entities |
| | `GET /api/v1/entities/:name` | Entity profile, sentiment trend, co-occurring entities & articles |
| **Recommendations** | `GET /api/v1/recommendations/:userId?explore=0.3` | Model A/B/C recommendations with MMR & Perspective Balance |
| | `POST /api/v1/interactions/implicit` | Batched dwell, scroll depth, TTS listen & share signals |
| **AI Assistant** | `POST /api/v1/assistant/summarize` | Abstractive/extractive summary (`short`, `medium`, `detailed`, `eli12`, `bullets`) |
| | `POST /api/v1/assistant/chat/stream` | Streaming SSE RAG Q&A with clickable citations |
| | `POST /api/v1/assistant/translate` | Cached 7-language translation (`en,kn,hi,ta,te,mr,bn`) |
| **Reading & Social** | `GET /api/v1/reading/articles/:newsId/fulltext` | SSRF-safe Readability extraction cached in `News.fullText` |
| | `GET/POST /api/v1/reading/annotations` | Cross-device highlights & notes |
| | `GET/POST /api/v1/reading/collections` | Drag-and-drop folders, public slugs, Markdown/PDF export |
| | `GET/POST /api/v1/social/comments/:newsId` | Cursor-paginated comments with 7-language moderation & appeals |
| **Developer Ecosystem** | `GET /api/v1/developer/usage` | Per-key API usage & plan dashboard |
| | `GET/POST /api/v1/developer/webhooks` | Register HMAC-SHA256 signed, SSRF-checked HTTPS webhooks |
| | `GET /api/v1/feeds/{latest\|topic/:t\|entity/:n\|collection/:s}.{rss\|atom\|json}` | RSS 2.0, Atom 1.0, and JSON Feed 1.1 output feeds |
| | `POST /api/v1/newsletters/subscribe` | Double opt-in topic newsletter subscription |
| **Admin & Ops** | `GET /api/v1/admin/analytics/overview` | DAU/WAU/MAU, cohorts, funnel & language/region analytics |
| | `GET /api/v1/admin/publishers/quality` | Publisher ingestion success rate, latency & auto-disable logs |
| | `GET /api/v1/admin/queues` | BullMQ / local DLQ queue status & cache hit ratio |
| | `POST /api/v1/admin/articles/:newsId/takedown` | Unpublish/flag article & emit SSE/SW tombstone |
| | `GET /api/v1/admin/audit-logs` | Filtered security & moderation audit logs (+ `/export` CSV) |

## Quick `curl` Examples

```bash
# Semantic / hybrid search
curl "http://localhost:5000/api/v1/news/semantic-search?q=rising+fuel+costs&mode=hybrid&limit=5"

# Podcast-style daily audio briefing
curl "http://localhost:5000/api/v1/multimedia/audio-briefing/U101?period=morning"

# Story Explainer for a cluster
curl "http://localhost:5000/api/v1/multimedia/explainers/CL-AI-ENTERPRISE"

# Weekly Wrapped report
curl "http://localhost:5000/api/v1/multimedia/wrapped/U101?period=weekly"

# RSS 2.0 output feed for Technology
curl "http://localhost:5000/api/v1/feeds/topic/Technology.rss"
```
