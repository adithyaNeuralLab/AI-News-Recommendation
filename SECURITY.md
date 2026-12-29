# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `4.0.x` | Yes (Active) |
| `3.14.x` | Security fixes only |
| `< 3.14.0` | No — please upgrade to `v4.0.0` |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, report vulnerabilities privately via GitHub Security Advisories on the repository:
- Go to **Security → Advisories → Report a vulnerability** on `adithyaNeuralLab/AI-News-Recommendation`.
- Include steps to reproduce, affected endpoints/files, potential impact, and any suggested remediation.

We aim to acknowledge reports within **48 hours** and provide a remediation plan or patch within **7 days** for confirmed high-severity issues.

## Built-In Security Controls (v4.0.0)

- **Authentication & Sessions**: `scrypt` password hashing with per-user salts, HMAC-signed `HttpOnly` + `SameSite=Lax` cookies, TOTP 2FA with hashed single-use backup codes, optional mandatory admin 2FA, OAuth verified-email account linking, optional WebAuthn Passkeys, progressive account lockout, and suspicious-login alerts.
- **CSRF & Browser Hardening**: Double-submit `X-CSRF-Token` validation for cookie-authenticated writes, Fetch Metadata (`Sec-Fetch-*`) guard, strict Helmet CSP (`script-src 'self'`, `style-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, minimal `frame-src 'self' https://www.youtube-nocookie.com`), `Permissions-Policy`, COOP/CORP, and strict `Referrer-Policy`.
- **SSRF & Prompt-Injection Defense**: Shared external URL validator blocking private/loopback/metadata IP ranges on RSS feeds, readability fetches, and webhook destinations; untrusted article delimiters + prompt-injection pattern stripping before LLM calls.
- **Auditing & Supply Chain**: Immutable TTL `AuditLog` with CSV export, scoped hashed `ApiKey`s with per-plan rate limits, automated CI checks (Gitleaks secret scanning, CodeQL, Trivy container scan, Dependabot, `npm audit`, and `check-dependencies.js`).
