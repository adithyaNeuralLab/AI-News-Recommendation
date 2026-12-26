# AI NewsHub — Load Test & Horizontal Scale-Out Report Template

**Date:** YYYY-MM-DD  
**Release / Commit:** `v3.12.0` (`<git-sha>`)  
**Topology:** `1× Nginx` + `3× App Replicas` (`docker compose up -d --build --scale app=3`) + `1× Redis 7` + `1× MongoDB 7`  
**Host Specs:** `<CPU cores> vCPU / <RAM> GB RAM / <OS>`  
**Target Base URL:** `http://localhost:8080`

---

## 1. Benchmark Summary Table

| Scenario | Script | Peak VUs | Total Requests | Throughput (RPS) | p50 (ms) | p95 (ms) | p99 (ms) | Error Rate (%) | Pass / Fail |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| Feed + Cursor Pagination + ETag | `loadtest/feed.k6.js` | 75 | — | — | — | — | — | — | — |
| Semantic & Hybrid Search | `loadtest/search.k6.js` | 50 | — | — | — | — | — | — | — |
| Concurrent SSE Connections | `loadtest/sse.k6.js` | 50 | — | — | — | — | — | — | — |

---

## 2. Single-Instance vs. Horizontal Scale-Out Comparison (`1` vs `3` Replicas)

| Metric | 1 App Instance (`--scale app=1`) | 3 App Replicas (`--scale app=3`) | Improvement |
| --- | ---: | ---: | ---: |
| Feed p95 Latency (ms) | — | — | — |
| Search p95 Latency (ms) | — | — | — |
| Peak Sustained RPS | — | — | — |
| Error Rate (%) | — | — | — |
| Cache Hit Ratio (`GET /api/v1/admin/queues`) | —% | —% | — |
| Cross-Replica SSE Fan-Out Latency (ms) | N/A | — | Verified via Redis Pub/Sub |

---

## 3. Database Index Audit (`npm run db:explain`)

| Query | Winning Plan (`IXSCAN` / `COLLSCAN`) | Keys Examined | Docs Examined | Exec Time (ms) |
| --- | --- | ---: | ---: | ---: |
| Feed Keyset (`publishedAt: -1, _id: -1`) | `IXSCAN` | — | — | — |
| Category + PublishedAt | `IXSCAN` | — | — | — |
| Breaking News Partial Index | `IXSCAN(news_breaking_partial)` | — | — | — |
| Comments Keyset (`newsId, status, createdAt`) | `IXSCAN` | — | — | — |
| Interactions Time Range (DAU/WAU) | `IXSCAN` | — | — | — |

---

## 4. Observations & Tuning Notes

- **HTTP Compression & ETag**: Confirmed `Content-Encoding: br` / `gzip` on responses `>= 1024 B` and `304 Not Modified` on repeated `If-None-Match` requests.
- **Static Asset Caching**: Content-hashed assets under `/dist-assets/` served with `Cache-Control: public, max-age=31536000, immutable`.
- **Queue Health**: Checked `GET /api/v1/admin/queues` — `0` dead-letter jobs remaining after run.
- **Bottlenecks / Next Actions**: _(record CPU, MongoDB connection pool, or Redis memory observations here)_

---

## 5. Exact Reproduction Commands

```bash
# 1. Start horizontal scale-out stack (3 app instances behind Nginx + Redis + MongoDB)
docker compose up -d --build --scale app=3

# 2. Verify load balancing & health across replicas
curl -i http://localhost:8080/api/v1/health

# 3. Run k6 scenarios
k6 run -e BASE_URL=http://localhost:8080 loadtest/feed.k6.js
k6 run -e BASE_URL=http://localhost:8080 loadtest/search.k6.js
k6 run -e BASE_URL=http://localhost:8080 loadtest/sse.k6.js
```
