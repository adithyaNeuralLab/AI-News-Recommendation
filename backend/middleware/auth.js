import User from "../models/User.js";
import { getSessionFromRequest } from "../services/authService.js";
import { verifyApiKeyRequest } from "../services/apiKeyService.js";
import { isValidId, sanitizeString } from "./validate.js";

function extractApiKeyHeader(req) {
  const direct = String(req.headers["x-api-key"] || "").trim();
  if (direct) return direct;
  const auth = String(req.headers.authorization || "").trim();
  if (auth.toLowerCase().startsWith("bearer anh_")) {
    return auth.slice(7).trim();
  }
  return "";
}

/**
 * Attach authenticated user from either:
 *   (1) Personal API key (X-API-Key or Authorization: Bearer anh_...) with read/write scope + per-key rate limits
 *   (2) HMAC-signed HttpOnly session cookie
 */
export async function attachAuthContext(req, res, next) {
  try {
    const rawApiKey = extractApiKeyHeader(req);
    if (rawApiKey) {
      const method = String(req.method || "GET").toUpperCase();
      const requiredScope = method === "GET" || method === "HEAD" || method === "OPTIONS" ? "read" : "write";
      const verified = await verifyApiKeyRequest(rawApiKey, requiredScope, `${method} ${req.path}`);

      if (verified.rate) {
        res.setHeader("X-RateLimit-Limit", String(verified.rate.limit));
        res.setHeader("X-RateLimit-Remaining", String(verified.rate.remaining));
        res.setHeader("X-RateLimit-Reset", String(verified.rate.resetEpochSeconds));
        if (verified.rate.plan) res.setHeader("X-RateLimit-Plan", String(verified.rate.plan));
        res.setHeader("X-API-Key-RateLimit-Limit", String(verified.rate.limit));
        res.setHeader("X-API-Key-RateLimit-Remaining", String(verified.rate.remaining));
        if (!verified.valid && verified.status === 429 && verified.rate.retryAfterSeconds) {
          res.setHeader("Retry-After", String(verified.rate.retryAfterSeconds));
        }
      }

      if (!verified.valid) {
        return res.status(verified.status || 401).json({ message: verified.message });
      }

      req.authUser = verified.user;
      req.authApiKey = verified.apiKey;
      return next();
    }

    const auth = await getSessionFromRequest(req);
    if (auth) {
      req.authUser = auth.user;
      req.authSession = auth.session;
    }
  } catch {
    // Non-blocking for anonymous requests
  }
  return next();
}

/**
 * Require a valid authenticated session cookie or API key.
 */
export function requireAuth(req, res, next) {
  if (!req.authUser) {
    return res.status(401).json({ message: "Authentication required. Sign in via Account & Privacy." });
  }
  return next();
}

/**
 * Enforce Role-Based Access Control (supports signed-in session, API key, OR active demo admin/editor profile when acting locally).
 */
export function requireRole(...allowedRoles) {
  return async function roleGuard(req, res, next) {
    if (req.authUser) {
      if (allowedRoles.includes(req.authUser.role)) return next();
      return res.status(403).json({ message: "Insufficient permissions for this role" });
    }

    const demoUserId = sanitizeString(req.query.actorUserId || req.body?.actorUserId || "", 64);
    if (isValidId(demoUserId)) {
      const user = await User.findOne({ userId: demoUserId }).lean();
      if (user && allowedRoles.includes(user.role)) {
        req.authUser = user;
        return next();
      }
    }

    return res.status(403).json({ message: "Editor or Admin role required" });
  };
}
