# AI NewsHub v3.0 — Intelligent News Aggregation, Fact-Checking & Recommendation Ecosystem

A modular, security-hardened, MongoDB-powered intelligent news ecosystem built with **Node.js 22**, **Express**, **MongoDB/Mongoose**, **Service Workers**, and **vanilla ES Modules**.

---

## Core Capabilities (v3.0)

### AI & NLP Intelligence
- **Multi-Length AI Summarization**: Instant `Short`, `Medium`, and `Detailed` extractive summaries with key takeaways.
- **Regional Multi-Language Translation**: Built-in translation for **English**, **Kannada (ಕನ್ನಡ)**, **Hindi (हिन्दी)**, **Tamil (தமிழ்)**, **Telugu (తెలుగు)**, **Marathi (मराठी)**, and **Bengali (বাংলা)** (with optional `LIBRETRANSLATE_URL` bridge).
- **Text-to-Speech (TTS) Audio Player**: Browser Web Speech API playback with Play/Pause/Stop, language-matched voices, and adjustable speeds (`0.75x`, `1.0x`, `1.25x`, `1.5x`, `2.0x`).
- **AI Daily Digests**: Personalized Morning Briefings and Evening Catch-Up digests tailored to reader interests.
- **Conversational AI News Assistant**: Context-grounded Q&A assistant to summarize stories, verify credibility, and compare coverage across publishers.
- **Sentiment & Emotion Analysis**: Polarity (`Positive`, `Negative`, `Neutral`, `Analytical`) plus emotion tags (`Optimism`, `Concern`, `Urgency`, `Curiosity`, `Trust`).
- **Fake News & Bias Auditing**: Automated clickbait/credibility scoring (`Verified`, `Corroborated`, `Needs Review`, `Low Credibility`) and bias neutrality framing (`Factual / Neutral`, `Slight Framing`, `Opinion / Editorial`).
- **Duplicate Clustering, Story Timelines & Comparison**: Jaccard similarity clustering groups multi-publisher reports (`CL-*`), rendering chronological story evolution timelines and side-by-side comparison tables.

### Personalization, Social & Real-Time Features
- **Hybrid Recommendations & A/B Testing**: Combines Content-Based (`Model A`) and Hybrid Collaborative + Content (`Model B`) ranking with A/B CTR analytics.
- **Feedback Loop**: `Relevant`, `Fewer Like This`, `Not Interested`, and `Block Publisher` controls actively adapt recommendations.
- **Advanced Search**: Semantic keyword matching plus filters for publisher, author, date range, category, and sorting (`Relevance`, `Newest`, `Oldest`, `Credibility`, `Title`).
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
│   │   └── seed.js                # CLI & auto-seed helper
│   ├── services/                  # AI clustering, translation, assistant, digest, RSS scheduler, SSE eventBus, auth, gamification
│   ├── tests/                     # Node native test suites (ai, security, api.integration, ecosystem)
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
   ```
   ```powershell
   Copy-Item .env.example .env
   ```
3. **Seed & Run**:
   ```bash
   npm run seed
   npm run dev
   ```
4. Open **http://localhost:5000**.

### Docker Compose
```bash
docker compose up --build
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

See [MONGODB_COMMANDS.md](./MONGODB_COMMANDS.md) for MongoDB aggregation shell commands.
