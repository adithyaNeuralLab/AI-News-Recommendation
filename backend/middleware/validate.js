/**
 * Escape special regular expression characters to prevent ReDoS attacks.
 */
export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Ensure input is a plain string, trim whitespace, and enforce maximum length.
 */
export function sanitizeString(value, maxLength = 500) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

/**
 * Validate an external HTTP/HTTPS URL and reject dangerous schemes (javascript:, data:, file:).
 */
export function sanitizeHttpUrl(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === "#") return "#";

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validate identifier format for userId and newsId.
 */
export function isValidId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{2,64}$/.test(value);
}

/**
 * Validate standard email address syntax.
 */
export function isValidEmail(value) {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) && value.trim().length <= 160;
}

/**
 * Parse a bounded positive integer from query parameters.
 */
export function parsePositiveInt(value, fallback, min = 1, max = 100) {
  const num = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(num) || num < min) return fallback;
  return Math.min(num, max);
}

/**
 * Recursively strip MongoDB query operator keys (starting with '$' or containing '.').
 */
export function stripMongoOperators(input) {
  if (Array.isArray(input)) {
    return input.map(stripMongoOperators);
  }
  if (input && typeof input === "object" && !(input instanceof Date)) {
    const cleaned = {};
    for (const [key, val] of Object.entries(input)) {
      if (key.startsWith("$") || key.includes(".")) continue;
      cleaned[key] = stripMongoOperators(val);
    }
    return cleaned;
  }
  return input;
}

/**
 * Express middleware that sanitizes req.body and req.query against Mongo operator injection.
 */
export function sanitizeRequestMiddleware(req, _res, next) {
  if (req.body && typeof req.body === "object") {
    req.body = stripMongoOperators(req.body);
  }
  if (req.query && typeof req.query === "object") {
    req.query = stripMongoOperators(req.query);
  }
  next();
}
