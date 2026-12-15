# AI NewsHub v3.1 — Intelligent News Aggregation, Semantic Search & Recommendation Ecosystem

A modular, security-hardened, MongoDB-powered intelligent news ecosystem built with **Node.js 22**, **Express**, **MongoDB/Mongoose**, **Service Workers**, and **vanilla ES Modules**.

---

## Core Capabilities (v3.1)

### AI & NLP Intelligence
- **Semantic & Hybrid Vector Search**: Local embeddings via `@xenova/transformers` (`Xenova/all-MiniLM-L6-v2`) by default, with optional OpenAI-compatible or Ollama providers (`EMBEDDING_PROVIDER`, `EMBEDDING_URL`, `EMBEDDING_MODEL`) and a deterministic offline fallback so the app runs with zero API keys. Supports in-memory cosine similarity search, optional MongoDB Atlas `$vectorSearch` (`ATLAS_VECTOR_INDEX`), and **Hybrid** ranking (`0.6 semantic + 0.4 keyword`).
- **Related Articles & Story Clustering**: Automatic embedding generation on seed, RSS ingest, NewsAPI fetch, and article publish powers a **Related Articles** section in the article reader modal, **More like this** discovery on every card, and embedding-augmented Jaccard story clustering (`CL-*`) with chronological story evolution timelines and side-by-side comparison tables.
- **Multi-Length AI Summarization**: Instant `Short`, `Medium`, and `Detailed` extractive summaries with key takeaways.
- **Regional Multi-Language Translation**: Built-in translation for **English**, **Kannada (ಕನ್ನಡ)**, **Hindi (हिन्दी)**, **Tamil (தமிழ்)**, **Telugu (తెలుగు)**, **Marathi (मराठी)**, and **Bengali (বাংলা)** (with optional `LIBRETRANSLATE_URL` bridge).
- **Text-to-Speech (TTS) Audio Player**: Browser Web Speech API playback with Play/Pause/Stop, language-matched voices, and adjustable speeds (`0.75x`, `1.0x`, `1.25x`, `1.5x`, `2.0x`).
- **AI Daily Digests**: Personalized Morning Briefings and Evening Catch-Up digests tailored to reader interests.
- **Conversational AI News Assistant**: Context-grounded Q&A assistant to summarize stories, verify credibility, and compare coverage across publishers.
- **Sentiment & Emotion Analysis**: Polarity (`Positive`, `Negative`, `Neutral`, `Analytical`) plus emotion tags (`Optimism`, `Concern`, `Urgency`, `Curiosity`, `Trust`).
- **Fake News & Bias Auditing**: Automated clickbait/credibility scoring (`Verified`, `Corroborated`, `Needs Review`, `Low Credibility`) and bias neutrality framing (`Factual / Neutral`, `Slight Framing`, `Opinion / Editorial`).

### Personalization, Social & Real-Time Features
- **Hybrid Recommendations & A/B Testing**: Combines Content-Based (`Model A`) and Hybrid Collaborative + Content (`Model B`) ranking with A/B CTR analytics.
- **Feedback Loop**: `Relevant`, `Fewer Like This`, `Not Interested`, and `Block Publisher` controls actively adapt recommendations.
- **Advanced & Semantic Search**: Toggleable **Semantic** vector search, **Hybrid (Semantic + Keyword)** blending, **More like this** card button, plus filters for publisher, author, date range, category, and sorting (`Hybrid`, `Relevance`, `Newest`, `Oldest`, `Credibility`, `Title`).
- **Social Engagement & Gamification**: Threaded comments, reactions (`Insightful`, `Agree`, `Surprising`, `Concern`), content reporting, daily reading goals, streaks, XP, and unlockable badges.
- **Breaking News Alerts (SSE)**: Real-time Server-Sent Events (`/api/v1/events/stream`) push breaking banners and notifications.
- **Offline Reading & Cross-Device Sync**: Service Worker (`sw.js`) + offline article vault and MongoDB bookmark/preference sync (`/api/v1/sync/:userId`).

### Ingestion, Administration, Security & Operations
- **Publishers & Scheduled RSS Sync**: Follow/unfollow trusted publishers, parse RSS 2.0/Atom feeds with SSRF checks, exponential-backoff retries, and background scheduling.
- **Account Privacy & RBAC**: `scrypt` password hashing, HMAC-signed `HttpOnly` session cookies, email verification & password reset tokens, active session revocation, role-based access (`reader`, `editor`, `admin`), and GDPR JSON export / account deletion.
- **Admin & Ops Console**: Role management, reported comment moderation queue, live metrics (`/api/v1/monitoring/metrics`), and MongoDB JSON backups (`npm run backup`).
- **Production Deployment**: `Dockerfile`, `docker-compose.yml`, GitHub Actions CI (`.github/workflows/ci.yml`), structured JSON logging, and API versioning (`/api/v1` + `/api`).

---

## Modular Project Structure

```text
news_recommendation_system/
├── .github/workflows/ci.yml       # Automated CI test & security audit workflow
├── Dockerfile                     # Production container image
├── docker-compose.yml             # App + MongoDB multi-container stack
├── backend/
│   ├── config/
│   │   ├── db.js                  # MongoDB connection & graceful shutdown
│   │   └── env.js                 # Environment & runtime path resolution (source + .exe)
│   ├── controllers/               # Route handlers (auth, news, users, assistant, social, publishers, admin, sync, analytics)
│   ├── data/seedData.js           # Shared demo publishers, users, clustered news, comments & notifications
│   ├── middleware/
│   │   ├── auth.js                # Session cookie parser & RBAC role guards
│   │   ├── errorHandler.js        # Centralized JSON 404 & error handler
│   │   ├── security.js            # Helmet CSP (worker-src 'self'), Fetch Metadata, CORS, rate limiters
│   │   └── validate.js            # ReDoS, URL, ID, email, and Mongo operator sanitization
│   ├── models/                    # Mongoose schemas (User, News, Interaction, Publisher, Comment, Feedback, Session, Notification)
│   ├── routes/                    # Versioned API route definitions
│   ├── scripts/
│   │   ├── backup.js              # Timestamped MongoDB JSON backup utility
│   │   ├── build-exe.js           # Node 22 SEA Windows .exe & installer builder
│   │   ├── installer-entry.js     # Self-extracting Windows installer entry
│   │   ├── reindex-embeddings.js  # Batched embedding back-fill CLI for existing articles
│   │   └── seed.js                # CLI & auto-seed helper (with automatic embeddings)
│   ├── services/                  # Embeddings, semantic/hybrid search, AI clustering, translation, assistant, digest, RSS scheduler, SSE eventBus, auth, gamification
│   ├── tests/                     # Node native test suites (ai, security, api.integration, ecosystem, semanticSearch)
│   ├── utils/                     # NLP analyzer, structured JSON logger, monitoring metrics
│   ├── app.js                     # Express app factory (/api/v1 & /api)
│   └── server.js                  # Entry point (DB + auto-seed + RSS scheduler + HTTP)
├── frontend/
│   ├── css/                       # Modular CSS (tokens, base, layout, components)
│   ├── js/
│   │   ├── renderers/             # newsRenderer, analyticsRenderer, ecosystemRenderer
│   │   ├── api.js                 # Centralized v1 API client
│   │   ├── assistant.js           # AI Conversational Assistant & article discussion
│   │   ├── authModal.js           # Sign-in, registration, sessions, GDPR export/delete
│   │   ├── main.js                # App bootstrap, 8-tab navigation, event delegation
│   │   ├── modals.js              # Native <dialog> controllers & validation
│   │   ├── offline.js             # Service Worker registration & offline vault
│   │   ├── realtime.js            # SSE breaking alerts client
│   │   ├── sanitize.js            # HTML escaping & URL scheme sanitization
│   │   ├── state.js               # Client state store
│   │   ├── theme-init.js          # Synchronous FOUC-prevention helper
│   │   ├── theme.js               # Light/dark/system theme controller
│   │   ├── toast.js               # Accessible popover="manual" notifications
│   │   └── tts.js                 # Web Speech API audio player
│   ├── sw.js                      # Offline Service Worker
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

## Testing & Security Audit

```bash
cd backend
npm test
npm audit
```

---

## Release History

- **`v3.1.0`** (`feat/semantic-search`): Semantic & hybrid vector search (`@xenova/transformers` / OpenAI-compatible / Ollama / offline fallback), optional Atlas `$vectorSearch`, embedding-backed related articles & clustering, `reindex-embeddings.js` batch CLI, Semantic toggle & "More like this" UI, and `semanticSearch.test.js`.
- **`v3.0.0`** (`feat/ai-ecosystem-v3`): Multi-length summaries, 7-language translation, Web Speech TTS, AI digests & assistant, credibility/bias auditing, RSS scheduler, SSE breaking alerts, scrypt auth + RBAC + GDPR, Docker, CI, and Windows `.exe` installer.
- **`v2.0.0`** (`feat/modular-ui-security`): Modular architecture, UI/UX overhaul, security hardening, automated tests, and Windows installer builder.
- **`v1.0.0`**: Baseline initial repository state.

See [MONGODB_COMMANDS.md](./MONGODB_COMMANDS.md) for MongoDB aggregation shell commands.
