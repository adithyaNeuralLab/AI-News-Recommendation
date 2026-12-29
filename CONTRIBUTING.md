# Contributing to AI NewsHub

Thank you for helping improve **AI NewsHub**! This guide covers local setup, architectural conventions, security standards, and pull request expectations.

## 1. Local Development Setup

**Prerequisites**: Node.js `>= 22.0.0`, MongoDB `>= 7.0` (or Docker Desktop).

```bash
git clone https://github.com/adithyaNeuralLab/AI-News-Recommendation.git
cd AI-News-Recommendation
cd backend
cp .env.example .env
npm ci
npm run seed
npm run dev
```

Or boot everything (zero API keys required) with Docker:
```bash
docker compose up --build
```

## 2. Architecture & Coding Conventions

- **Layered backend structure**: `routes -> controllers -> services -> models`. All new API routes must be versioned under `/api/v1` (and mounted on `/api` for backward compatibility).
- **Zero-API-key offline fallback**: Every external provider (LLM, Embeddings, Piper TTS, Redis, BullMQ, SMTP, Telegram, OAuth, S3, OTEL, Sentry) MUST be optional, controlled by env vars documented in `backend/.env.example`, and gracefully fall back locally so `docker compose up` works with zero keys.
- **Strict Frontend Security & CSP**:
  - Use vanilla ES Modules under `frontend/js/` (no inline `<script>` tags).
  - Never add inline event handlers (`onclick=`, `onerror=`, etc.) or inline `style="..."` attributes in HTML or JS template literals — always use CSS classes in `frontend/css/`.
  - Escape all untrusted text via `escapeHtml()` and validate URLs via `sanitizeHttpUrl()` from `frontend/js/sanitize.js`.
- **Input validation & MongoDB hygiene**: Sanitize inputs via `backend/middleware/validate.js` and rely on `sanitizeRequestMiddleware` to block MongoDB `$` / `.` operator injection.
- **Accessibility**: Maintain WCAG 2.2 AA compliance (semantic landmarks, ARIA labels on icon buttons, keyboard navigation, `prefers-reduced-motion` support).

## 3. Branching & Pull Requests

1. Branch off `develop`:
   ```bash
   git checkout develop
   git checkout -b feat/<short-topic>
   ```
2. Follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
3. Include Node native tests in `backend/tests/*.test.js` for every new feature or bug fix.
4. Run the full verification suite before opening a PR:
   ```bash
   cd backend
   npm test
   npm run test:coverage
   npm run test:contract
   npm run security:check
   ```
5. Update `backend/.env.example`, `backend/services/openapiService.js`, and relevant docs (`README.md`, `docs/API_QUICK_REFERENCE.md`, `MONGODB_COMMANDS.md`) whenever endpoints, env vars, or collections change.
