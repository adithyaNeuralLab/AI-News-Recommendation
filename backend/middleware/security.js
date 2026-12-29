import crypto from "crypto";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { parseCookies } from "../services/authService.js";

export const CSRF_COOKIE_NAME = "ainewshub_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

export function buildAllowedOrigins(clientUrl, port) {
  const origins = new Set([
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`
  ]);

  if (clientUrl) {
    for (const entry of clientUrl.split(",")) {
      const trimmed = entry.trim();
      if (trimmed) origins.add(trimmed);
    }
  }

  return origins;
}

export function createSecurityHeadersMiddleware() {
  const helmetMiddleware = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        fontSrc: ["'self'"],
        frameSrc: ["'self'", "https://www.youtube-nocookie.com"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: null
      }
    },
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    crossOriginResourcePolicy: { policy: "same-origin" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    xFrameOptions: { action: "deny" },
    strictTransportSecurity: false
  });

  const widgetEmbedHelmet = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["*"],
        upgradeInsecureRequests: null
      }
    },
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    crossOriginResourcePolicy: { policy: "cross-origin" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    xFrameOptions: false,
    strictTransportSecurity: false
  });

  return function securityHeaders(req, res, next) {
    res.setHeader(
      "Permissions-Policy",
      "camera=(), geolocation=(), microphone=(self), payment=(), usb=(), interest-cohort=()"
    );
    // Allow CSP-safe iframe embedding ONLY for the dedicated /widget/embed.html endpoint
    if (req.path === "/widget/embed.html" || req.path.startsWith("/widget/")) {
      return widgetEmbedHelmet(req, res, next);
    }
    return helmetMiddleware(req, res, next);
  };
}

/**
 * Issue a readable double-submit CSRF cookie alongside an authenticated session.
 */
export function issueCsrfCookie(res, token = crypto.randomBytes(24).toString("hex")) {
  const isProd = process.env.NODE_ENV === "production";
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false,
    sameSite: "lax",
    secure: isProd,
    path: "/"
  });
  return token;
}

export function clearCsrfCookie(res) {
  res.clearCookie(CSRF_COOKIE_NAME, { path: "/" });
}

/**
 * Double-submit CSRF protection for cookie-authenticated state-changing requests
 * (in addition to Fetch Metadata). API-key-authenticated requests are exempt.
 */
export function csrfDoubleSubmitGuard(req, res, next) {
  const method = String(req.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return next();
  }

  // Only enforce double-submit CSRF when authenticated via session cookie (not Bearer/API-key)
  if (!req.authSession || req.authApiKey) {
    return next();
  }

  // Allow login/register/oauth/logout bootstrap endpoints to proceed cleanly
  const reqPath = String(req.path || "");
  if (
    reqPath.endsWith("/auth/login") ||
    reqPath.endsWith("/auth/register") ||
    reqPath.includes("/auth/oauth/")
  ) {
    return next();
  }

  const cookies = parseCookies(req.headers.cookie || "");
  const cookieToken = String(cookies[CSRF_COOKIE_NAME] || "").trim();
  const headerToken = String(req.headers[CSRF_HEADER_NAME] || "").trim();

  if (!cookieToken || !headerToken) {
    return res.status(403).json({ message: "CSRF token missing for cookie-authenticated write request" });
  }

  const cBuf = Buffer.from(cookieToken, "utf8");
  const hBuf = Buffer.from(headerToken, "utf8");
  if (cBuf.length !== hBuf.length || !crypto.timingSafeEqual(cBuf, hBuf)) {
    return res.status(403).json({ message: "CSRF token mismatch" });
  }

  return next();
}

export function fetchMetadataGuard(req, res, next) {
  res.setHeader("Vary", "Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site");

  const site = req.get("Sec-Fetch-Site");
  const mode = req.get("Sec-Fetch-Mode");
  const dest = req.get("Sec-Fetch-Dest");

  if (!site) return next();
  if (["same-origin", "same-site", "none"].includes(site)) return next();

  if (
    site === "cross-site" &&
    mode === "navigate" &&
    req.method === "GET" &&
    !["object", "embed"].includes(dest)
  ) {
    return next();
  }

  return res.status(403).json({ message: "Cross-site request blocked by Fetch Metadata policy" });
}

export function createCorsMiddleware(clientUrl, port) {
  const allowedOrigins = buildAllowedOrigins(clientUrl, port);

  return cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error("CORS origin not allowed"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token", "X-API-Key", "Authorization"],
    maxAge: 600
  });
}

export function createRateLimiters() {
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 800,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests, please try again shortly." }
  });

  const writeLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 150,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many write requests, please slow down." }
  });

  return { apiLimiter, writeLimiter };
}
