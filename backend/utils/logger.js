import { getRequestContext } from "../middleware/requestContext.js";

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function currentMinLevel() {
  const name = (process.env.LOG_LEVEL || "info").toLowerCase();
  return LEVELS[name] ?? LEVELS.info;
}

function writeLog(level, message, meta = {}) {
  if ((LEVELS[level] ?? 20) < currentMinLevel()) return;
  const ctx = getRequestContext();
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
    ...(ctx.traceId ? { traceId: ctx.traceId } : {}),
    ...meta
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (msg, meta) => writeLog("debug", msg, meta),
  info: (msg, meta) => writeLog("info", msg, meta),
  warn: (msg, meta) => writeLog("warn", msg, meta),
  error: (msg, meta) => writeLog("error", msg, meta)
};

/**
 * Structured HTTP request logging middleware (skips noisy health polling in test env).
 */
export function requestLoggerMiddleware(metrics) {
  return function requestLogger(req, res, next) {
    const start = performance.now();
    res.on("finish", () => {
      const durationMs = Number((performance.now() - start).toFixed(2));
      if (metrics) metrics.recordRequest(res.statusCode, durationMs);
      if (process.env.NODE_ENV !== "test") {
        logger.info("http_request", {
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs
        });
      }
    });
    next();
  };
}
