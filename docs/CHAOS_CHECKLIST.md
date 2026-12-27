# AI NewsHub — CHAOS Engineering & Graceful Degradation Checklist

This runbook defines expected system behavior, HTTP responses, telemetry signals, and operator verification steps when critical dependencies fail.

---

## 1. MongoDB Outage / Network Partition

| Check | Expected Behavior | How to Verify |
| --- | --- | --- |
| **Process Stability** | Express process does **not** crash or exit on transient MongoDB disconnect. | Monitor container restarts (`0` unexpected restarts). |
| **Liveness (`/healthz`)** | Continues returning **`200 OK`** (`{ status: "alive" }`) so orchestrators do not thrash-restart healthy processes during a DB failover. | `curl -i http://localhost:5000/healthz` |
| **Readiness (`/readyz`)** | Immediately returns **`503 Service Unavailable`** (`{ ready: false, status: "not_ready", checks: { mongodb: "down" } }`) so Kubernetes/Nginx stops routing traffic to pods without DB connectivity. | `curl -i http://localhost:5000/readyz` |
| **Prometheus (`/metrics`)** | Remains **`200 OK`** exposing latency, 5xx counts, SSE connections, and cache stats. | `curl -s http://localhost:5000/metrics \| head` |
| **Client PWA Resilience** | Service Worker (`sw.js`) serves cached feeds (`FEED_CACHE` stale-while-revalidate), offline article vault (`localStorage`), and queues bookmarks/reactions/comments via IndexedDB Background Sync until MongoDB recovers. | Toggle offline / stop MongoDB; verify Saved & Offline tab renders vault. |

---

## 2. Redis Outage (`REDIS_URL` Configured but Unreachable)

| Check | Expected Behavior | How to Verify |
| --- | --- | --- |
| **Readiness (`/readyz`)** | Returns **`200 OK`** with `status: "degraded"` and `checks.redis: "degraded_lru_fallback"` (app stays online). | Stop Redis container (`docker compose stop redis`) and hit `/readyz`. |
| **Caching (`cacheService.js`)** | Transparently falls back to bounded in-memory **`LruCache`** with TTL & tag invalidation; `redisStats.errors` increments and structured warnings log with `requestId`. | Hit `GET /api/v1/news` twice; confirm `200 OK` and LRU hits increment in `/metrics`. |
| **Background Queues (`queueService.js`)** | Falls back to in-process **`LocalJobQueue`** with exponential backoff retries & Dead-Letter Queue (`GET /api/v1/admin/queues` reports `driver: "local-fallback"`). | Check `GET /api/v1/admin/queues`. |
| **SSE Alerts (`eventBus.js`)** | Continues delivering breaking alerts and takedowns to all clients connected to the local replica (`mode: "local"`). Cross-replica fan-out resumes automatically once Redis returns. | Publish breaking article; verify local SSE banner fires. |

---

## 3. External LLM Provider Down / Timeout / Quota Exceeded

| Check | Expected Behavior | How to Verify |
| --- | --- | --- |
| **Summarization (`summarizationService.js`)** | On timeout (`LLM_TIMEOUT_MS`), HTTP 5xx, or `ECONNREFUSED`, automatically falls back to deterministic local extractive summarization (`fallback: true`, HTTP `200`). | Point `LLM_BASE_URL` to closed port; call `POST /api/v1/assistant/summarize`. |
| **RAG Assistant (`ragService.js`)** | Falls back to grounded local extractive synthesis with clickable source citation chips (`fallback: true`) without hanging SSE streams. | Send question in AI Assistant modal while Ollama/OpenAI is unreachable. |
| **Entity & Topic Intelligence (`entityService.js`)** | Falls back to rule-based NER + India gazetteer + TF-IDF topics with zero latency spike. | Publish article with `LLM_PROVIDER=openai` and invalid key; verify entities & geo still populate. |
| **Comment Moderation (`moderationService.js`)** | Falls back to 7-language local profanity/toxicity/spam rules so abusive comments are still auto-hidden reliably. | Post test abusive comment with `ENABLE_LLM_MODERATION=true` and unreachable LLM. |
| **Metrics Visibility** | `ainewshub_llm_calls_total{outcome="fallback"}` and `quota_rejected` increment in `/metrics` and Admin Ops dashboard. | `curl -s http://localhost:5000/metrics \| grep llm_calls` |

---

## 4. Optional External Services Down (SMTP, Fact Check API, Telegram, S3)

- **SMTP (`mailService.js`)**: Falls back to structured console outbox (never blocks registration, alerts, or weekly reports).
- **Google Fact Check API (`factCheckService.js`)**: Falls back to local MongoDB `FactChecks` collection.
- **S3 Backup Upload (`backup.js`)**: Retains verified local SHA-256 backup snapshot on disk and logs `backup_s3_upload_failed_local_retained`.
- **OpenTelemetry / Sentry (`observabilityService.js`)**: Degrades silently to `X-Request-Id` / `X-Trace-Id` headers and JSON console logs.
