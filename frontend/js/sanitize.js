/**
 * Escape untrusted text before inserting into HTML markup.
 */
export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Validate external URLs and allow only HTTP/HTTPS schemes (or '#').
 */
export function sanitizeHttpUrl(value) {
  if (typeof value !== "string") return "#";
  const trimmed = value.trim();
  if (!trimmed || trimmed === "#") return "#";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return "#";
  } catch {
    return "#";
  }
}

/**
 * Format ISO timestamps into a readable local date/time string.
 */
export function formatDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "Unknown date";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}
