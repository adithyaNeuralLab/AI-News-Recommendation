#!/usr/bin/env bash
# AI NewsHub Developer API — curl Examples
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:5000}"
API_KEY="${AINEWSHUB_API_KEY:-anh_live_your_key_here}"

# 1. Fetch latest news with keyset cursor pagination and inspect X-RateLimit-* headers
curl -i -H "X-API-Key: ${API_KEY}" \
  "${BASE_URL}/api/v1/news?paginated=true&limit=10"

# 2. Run semantic search
curl -s -H "X-API-Key: ${API_KEY}" \
  "${BASE_URL}/api/v1/news/semantic-search?q=rising+fuel+costs&limit=5"

# 3. Fetch per-topic RSS 2.0, Atom 1.0, or JSON Feed 1.1
curl -s "${BASE_URL}/api/v1/feeds/topic/Technology.rss"
curl -s "${BASE_URL}/api/v1/feeds/entity/Bengaluru.atom"
curl -s "${BASE_URL}/api/v1/feeds/latest.json"

# 4. Register an HTTPS webhook (requires write-scoped API key)
curl -s -X POST "${BASE_URL}/api/v1/developer/webhooks" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: ${API_KEY}" \
  -d '{"name":"Breaking Desk Hook","url":"https://hooks.example.com/ainewshub","events":["article.breaking","digest.ready"]}'

# 5. Download OpenAPI 3.1 specification
curl -s "${BASE_URL}/api/docs/openapi.json" -o openapi.json
