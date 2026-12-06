/**
 * Return JSON 404 for unknown API endpoints.
 */
export function apiNotFoundHandler(req, res) {
  res.status(404).json({
    message: `API route not found: ${req.method} ${req.originalUrl}`
  });
}

/**
 * Centralized Express error handler that avoids leaking stack traces in production.
 */
export function errorHandler(err, _req, res, _next) {
  if (err?.message === "CORS origin not allowed") {
    return res.status(403).json({ message: "Origin not allowed by CORS policy" });
  }

  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Malformed JSON request payload" });
  }

  const status = Number.isInteger(err?.status) ? err.status : 500;
  const isProd = process.env.NODE_ENV === "production";
  const message = status >= 500 && isProd
    ? "Internal server error"
    : (err?.message || "Unexpected server error");

  return res.status(status).json({ message });
}
