# AI NewsHub — Personalized News Aggregation & Recommendation System

A modular, security-hardened, MongoDB-powered AI news aggregation and personalized recommendation platform built with **Node.js**, **Express**, **MongoDB/Mongoose**, and **vanilla ES Modules**.

---

## Key Features

- **Explainable AI Recommendations**:
  - Automatic NLP-style categorization (`Technology`, `Business`, `Sports`, `Science`, `Health`, `Education`, `General`).
  - Keyword extraction, reading-time estimation, and tone detection (`Positive`, `Analytical`, `Neutral`).
  - Transparent **AI Match Score Breakdown** showing exact points from user interests, keyword overlap, reading history (capped against spam), and recency.
- **Modern Accessible UI/UX**:
  - **5 Dedicated Views**: `For You` (personalized feed + category filter + hide-read toggle), `Explore All` (search, category, and sort), `Bookmarks`, `Reading History`, and `Analytics`.
  - **Native `<dialog>` Modals**: Quick Read article preview, Publish News form with live validation, Reader Profile & Interest editor, Create Reader flow, and Delete Confirmation dialog.
  - **System-Aware Dark & Light Themes**: Follows OS `color-scheme` by default with manual override and cross-tab sync.
  - **Accessible Toast Notifications**: Top-layer `popover="manual"` notifications with screen-reader announcements (`aria-live`).
- **MongoDB Aggregation Analytics**:
  - Category distribution (`<progress>` visualization), most engaged articles (`$lookup` enriched with titles), trending AI keywords (`$unwind`), and per-reader engagement stats.
- **Security Hardening**:
  - Strict `Content-Security-Policy` (`script-src 'self'`, `style-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`).
  - Zero inline event handlers or inline style attributes.
  - ReDoS-safe regex escaping (`escapeRegExp`), MongoDB operator stripping (`$`, `.`), strict `http:`/`https:` URL validation, Fetch Metadata cross-site guards, CORS allowlisting, and rate limiting.
- **Standalone Windows `.exe` Distribution**:
  - One-command Node 22 Single Executable Application (SEA) builder generating `AI-NewsHub.exe` and `AI-NewsHub-Setup.exe`.

---

## Modular Project Structure

```text
news_recommendation_system/
├── backend/
│   ├── config/
│   │   ├── db.js                  # MongoDB connection & graceful shutdown
│   │   └── env.js                 # Environment & runtime path resolution (source + .exe)
│   ├── controllers/
│   │   ├── analyticsController.js
│   │   ├── interactionController.js
│   │   ├── newsController.js
│   │   ├── recommendationController.js
│   │   └── userController.js
│   ├── data/
│   │   └── seedData.js            # Shared demo users, articles, and interactions
│   ├── middleware/
│   │   ├── errorHandler.js        # Centralized JSON 404 & error responses
│   │   ├── security.js            # Helmet CSP, Fetch Metadata, CORS, rate limiters
│   │   └── validate.js            # ReDoS, URL, ID, email, and Mongo operator guards
│   ├── models/
│   │   ├── Interaction.js
│   │   ├── News.js
│   │   └── User.js
│   ├── routes/
│   │   ├── analyticsRoutes.js
│   │   ├── interactionRoutes.js
│   │   ├── newsRoutes.js
│   │   ├── recommendationRoutes.js
│   │   └── userRoutes.js
│   ├── scripts/
│   │   ├── build-exe.js           # Standalone Windows .exe & installer builder
│   │   ├── installer-entry.js     # Self-extracting Windows installer entry
│   │   └── seed.js                # CLI & auto-seed helper
│   ├── services/
│   │   ├── newsService.js         # Optional NewsAPI integration with deduplication
│   │   └── recommendationService.js
│   ├── tests/
│   │   ├── ai.test.js             # AI scoring & categorization unit tests
│   │   ├── api.integration.test.js# End-to-end API + MongoDB integration tests
│   │   └── security.test.js       # Security headers, input validation, CSP checks
│   ├── utils/
│   │   └── ai.js                  # Categorization, keyword extraction, explainable scoring
│   ├── app.js                     # Express app factory (testable without port binding)
│   ├── server.js                  # Entry point (DB + auto-seed + HTTP + SEA browser launch)
│   ├── package.json
│   └── .env.example
├── frontend/
│   ├── css/
│   │   ├── tokens.css             # Light/dark color tokens & forced-colors support
│   │   ├── base.css               # Typography, reset, focus rings, reduced-motion
│   │   ├── layout.css             # Responsive grids, header, sticky tabs, footer
│   │   └── components.css         # Cards, modals, forms, progress bars, toasts
│   ├── js/
│   │   ├── renderers/
│   │   │   ├── analyticsRenderer.js
│   │   │   └── newsRenderer.js
│   │   ├── api.js                 # Centralized Fetch API client
│   │   ├── main.js                # App initialization, tabs, event delegation
│   │   ├── modals.js              # Native <dialog> controllers & form validation
│   │   ├── sanitize.js            # HTML escaping, URL sanitization, date formatting
│   │   ├── state.js               # Client state container
│   │   ├── theme-init.js          # Synchronous FOUC-prevention helper
│   │   ├── theme.js               # Theme toggle & cross-tab sync
│   │   └── toast.js               # Accessible popover="manual" toast manager
│   └── index.html
├── installer/                     # Generated by `npm run build:exe` (ignored by Git)
│   ├── AI-NewsHub-Setup.exe
│   └── AI-NewsHub-Portable/
├── MONGODB_COMMANDS.md
└── README.md
```

---

## Prerequisites

- **Node.js 22+** (required for `node --test` and building SEA `.exe`)
- **MongoDB 6+** running locally at `mongodb://127.0.0.1:27017` (or MongoDB Atlas URI)
- **npm**

---

## Quick Start (Local Development)

1. **Install dependencies**

   ```bash
   cd backend
   npm install
   ```

2. **Configure environment**

   ```powershell
   Copy-Item .env.example .env
   ```

   Default `.env`:
   ```env
   PORT=5000
   MONGODB_URI=mongodb://127.0.0.1:27017/news_recommendation
   NEWS_API_KEY=
   CLIENT_URL=http://localhost:5000
   AUTO_SEED=true
   NODE_ENV=development
   ```

3. **Seed demo data**

   ```bash
   npm run seed
   ```

4. **Start the server**

   ```bash
   npm run dev
   ```

5. Open **http://localhost:5000** in your browser.

---

## Standalone Windows Installation (`.exe`)

Build the standalone Windows portable app and self-extracting installer:

```bash
cd backend
npm run build:exe
```

This generates `installer/` containing:
- `installer/AI-NewsHub-Setup.exe` — Installs to `%LOCALAPPDATA%\AI-NewsHub`, creates Desktop and Start Menu shortcuts, and launches the app.
- `installer/AI-NewsHub-Portable/AI-NewsHub.exe` — Portable executable (no Node.js installation required on target Windows machines; requires MongoDB running).

---

## Testing & Security Verification

Run all unit, integration, and security tests (requires local MongoDB running):

```bash
cd backend
npm test
npm audit
```

---

## REST API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | API & MongoDB connection health status |
| `GET` | `/api/users` | List all reader profiles |
| `GET` | `/api/users/:userId` | Get a single reader profile |
| `POST` | `/api/users` | Create a new reader profile |
| `PATCH` | `/api/users/:userId` | Update reader name, email, or interests |
| `GET` | `/api/news` | Filter (`category`, `keyword`, `sort`, `limit`, `page`) |
| `GET` | `/api/news/:newsId` | Get a single article |
| `POST` | `/api/news` | Publish article with AI categorization & keywords |
| `DELETE` | `/api/news/:newsId` | Delete article and cascade its interactions |
| `POST` | `/api/news/fetch/live` | Import live headlines (when `NEWS_API_KEY` is set) |
| `POST` | `/api/interactions` | Record or toggle (`read`, `like`, `bookmark`, `share`) |
| `DELETE` | `/api/interactions` | Remove interaction |
| `GET` | `/api/interactions/:userId` | Enriched reading & engagement history |
| `GET` | `/api/recommendations/:userId` | Ranked personalized articles with AI score breakdown |
| `GET` | `/api/analytics/categories` | Article counts grouped by category |
| `GET` | `/api/analytics/popular` | Top engaged articles joined with article metadata |
| `GET` | `/api/analytics/keywords` | Trending AI-extracted keywords |
| `GET` | `/api/analytics/user/:userId` | Active reader action & topic breakdown |

See [MONGODB_COMMANDS.md](./MONGODB_COMMANDS.md) for direct MongoDB shell aggregation examples.
