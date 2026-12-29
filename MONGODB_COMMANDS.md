# MongoDB Commands & Collections Reference (AI NewsHub v4.0)

Connect with `mongosh`:

```bash
mongosh "mongodb://127.0.0.1:27017/NewsRecommendationDB"
```

## 1. All 24 Collections in v4.0.0

```javascript
use NewsRecommendationDB
show collections
```

| Collection | Purpose |
|---|---|
| `users` | Reader accounts, RBAC roles, preferences, India local geo, Model C `interestProfile`, TOTP 2FA/OAuth/Passkeys, Gamification v2 (`weeklyXp`, `leagueTier`, `leagueOptIn`, `displayAlias`) |
| `news` | Articles, embeddings, entities, topics, geo, 6-factor credibility, `fullText` readability cache, `media` (YouTube `videoId`/`embedUrl`/transcript), moderation status |
| `interactions` | Explicit (`read`, `like`, `bookmark`, `share`) and implicit (`dwell`, `scroll`, `tts_listen`) events with A/B/C arm |
| `publishers` | Trusted & regional RSS/YouTube feeds, credibility & nightly `reputation`, `ingestionHealth` (latency, error logs, auto-disable) |
| `comments` | Threaded reader discussions, reactions, 7-language toxicity scores, shadow-ban & appeal workflow |
| `feedbacks` | Reader thumbs-up/down & issue reports feeding recommendation & reputation loops |
| `sessions` | HMAC-hashed active sessions & trusted device metadata |
| `notifications` | In-app breaking, digest, reply & system alerts |
| `notificationdeliveries` | Deduplicated multi-channel delivery ledger & retry queue (Web Push, Email, Telegram, In-App) |
| `pushsubscriptions` | Per-device VAPID Web Push endpoints & encryption keys |
| `factchecks` | Local/seeded verified fact-check claims (offline fallback for Google Fact Check API) |
| `translations` | Persistent `(newsId, targetLang)` translation cache across all 7 languages |
| `annotations` | Cross-device & offline reader highlights and notes |
| `collections` | Ordered reading folders with optional public shareable slugs |
| `llmcaches` | SHA-256 `(prompt + model)` LLM response cache with 7-day TTL index |
| `auditlogs` | TTL-retained security & moderation audit trail (logins, role changes, overrides, takedowns) |
| `apikeys` | Hashed personal API keys (`free`/`pro` plan, read/write scopes, rate/daily counters) |
| `featureflags` | Percentage rollout & role-targeted feature flags |
| `tombstones` | Content takedown tombstones synced by Service Workers to purge offline caches |
| `webhooks` | User-registered SSRF-validated HTTPS webhooks (`article.breaking`, `cluster.updated`, `digest.ready`) |
| `webhookdeliveries` | HMAC-SHA256 webhook delivery attempts, status codes & retry backoff logs |
| `newslettersubscriptions` | Double opt-in topic newsletter subscribers with opt-in tracking flags |
| `newslettertemplates` | Admin-authored newsletter templates & campaign send history |
| `clusterexplainers` | Cached Story Explainers (`background`, `keyPlayers`, `timeline`, `whatToWatchNext`) auto-regenerated when `articleCount` grows |

## 2. Core Inspection Queries

```javascript
// Inspect users & Gamification v2 opt-in leagues
db.users.find({}, { userId: 1, name: 1, role: 1, "gamification.xp": 1, "gamification.leagueTier": 1, "gamification.leagueOptIn": 1 }).pretty()

// Inspect latest articles + video news items
db.news.find({ "media.type": "video" }, { newsId: 1, title: 1, "media.videoId": 1, "media.embedUrl": 1 }).pretty()

// Inspect cached Story Explainers
db.clusterexplainers.find({}, { clusterId: 1, title: 1, articleCount: 1, provider: 1, generatedAt: 1 }).pretty()

// Inspect active takedown tombstones & feature flags
db.tombstones.find().sort({ createdAt: -1 }).limit(10).pretty()
db.featureflags.find({}, { key: 1, enabled: 1, rolloutPercentage: 1, targetRoles: 1 }).pretty()

// Inspect security audit logs & API keys (never stores plaintext secrets)
db.auditlogs.find().sort({ timestamp: -1 }).limit(10).pretty()
db.apikeys.find({}, { keyId: 1, prefix: 1, plan: 1, scopes: 1, totalRequests: 1 }).pretty()
```

## 3. Useful Aggregation Pipelines

### News Count by Category & Language
```javascript
db.news.aggregate([
  { $match: { moderationStatus: { $ne: "unpublished" } } },
  { $group: { _id: { category: "$category", language: "$language" }, count: { $sum: 1 } } },
  { $sort: { count: -1 } }
])
```

### Most Engaged Articles (Last 7 Days)
```javascript
db.interactions.aggregate([
  { $match: { timestamp: { $gte: new Date(Date.now() - 7 * 86400000) } } },
  { $group: { _id: "$newsId", engagements: { $sum: 1 }, totalDwellSec: { $sum: "$durationSeconds" } } },
  { $sort: { engagements: -1 } },
  { $limit: 10 }
])
```

### Opt-In Privacy-Safe League Standings
```javascript
db.users.aggregate([
  { $match: { "gamification.leagueOptIn": true } },
  { $project: { _id: 0, alias: "$gamification.displayAlias", tier: "$gamification.leagueTier", weeklyXp: "$gamification.weeklyXp", xp: "$gamification.xp" } },
  { $sort: { weeklyXp: -1, xp: -1 } }
])
```

### Verify Query Plan & Indexes
```javascript
db.news.getIndexes()
db.news.find({ category: "Technology", moderationStatus: "approved" }).sort({ publishedAt: -1 }).explain("executionStats")
```
