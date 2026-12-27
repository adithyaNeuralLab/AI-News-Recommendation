import { AsyncLocalStorage } from "async_hooks";
import crypto from "crypto";

export const requestContextStorage = new AsyncLocalStorage();

export function getRequestContext() {
  return requestContextStorage.getStore() || {};
}

function parseOrCreateTraceId(traceparentHeader = "") {
  const parts = String(traceparentHeader || "").trim().split("-");
  if (parts.length === 4 && /^[0-9a-f]{32}$/i.test(parts[1])) {
    return parts[1].toLowerCase();
  }
  return crypto.randomBytes(16).toString("hex");
}

/**
 * Propagate X-Request-Id and W3C Trace Context across async boundaries and structured logs.
 */
export function requestContextMiddleware(req, res, next) {
  const incomingId = String(req.headers["x-request-id"] || "").trim();
  const requestId = incomingId && /^[A-Za-z0-9._-]{4,128}$/.test(incomingId)
    ? incomingId
    : crypto.randomUUID();
  const traceId = parseOrCreateTraceId(req.headers.traceparent);

  req.requestId = requestId;
  req.traceId = traceId;
  res.setHeader("X-Request-Id", requestId);
  res.setHeader("X-Trace-Id", traceId);

  requestContextStorage.run({ requestId, traceId }, () => next());
}
