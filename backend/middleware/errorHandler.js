import { captureException } from "../services/observabilityService.js";
import { logger } from "../utils/logger.js";

/**
 * Return JSON 404 for unknown API endpoints.
 */
export function apiNotFoundHandler(req, res) {
  res.status(404).json({
    message: `API route not found: ${req.method} ${req.originalUrl}`,
    requestId: req.requestId || ""
  });
}

/**
 * Centralized Express error handler that avoids leaking stack traces in production
 * and forwards unexpected 5xx exceptions to optional Sentry integration.
 */
export function errorHandler(err, req, res, _next) {
  if (err?.message === "CORS origin not allowed") {
    return res.status(403).json({ message: "Origin not allowed by CORS policy", requestId: req?.requestId || "" });
  }

  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Malformed JSON request payload", requestId: req?.requestId || "" });
  }

  const status = Number.isInteger(err?.status) ? err.status : 500;
  if (status >= 500) {
    captureException(err, { requestId: req?.requestId, path: req?.originalUrl, method: req?.method });
    if (process.env.NODE_ENV !== "test") {
      logger.error("unhandled_server_error", { status, error: err?.message, path: req?.originalUrl });
    }
  }

  const isProd = process.env.NODE_ENV === "production";
  const message = status >= 500 && isProd
    ? "Internal server error"
    : (err?.message || "Unexpected server error");

  return res.status(status).json({ message, requestId: req?.requestId || "" });
}
