import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";

/**
 * Build an allowlist of trusted local and configured origins.
 */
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

/**
 * Apply hardened HTTP security headers (CSP, clickjacking, CORP, COOP, Permissions-Policy).
 */
export function createSecurityHeadersMiddleware() {
  const helmetMiddleware = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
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

  return function securityHeaders(req, res, next) {
    res.setHeader("Permissions-Policy", "camera=(), geolocation=(), microphone=()");
    helmetMiddleware(req, res, next);
  };
}

/**
 * Reject suspicious cross-site non-navigational requests using Fetch Metadata headers.
 */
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

/**
 * Create strict CORS middleware allowing only trusted origins.
 */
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
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type"],
    maxAge: 600
  });
}

/**
 * Create API rate limiters to protect read and write endpoints.
 */
export function createRateLimiters() {
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests, please try again shortly." }
  });

  const writeLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many write requests, please slow down." }
  });

  return { apiLimiter, writeLimiter };
}
