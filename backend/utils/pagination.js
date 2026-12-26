import mongoose from "mongoose";

/**
 * Encode a keyset pagination cursor into a compact URL-safe base64url token.
 */
export function encodeCursor({ v, id, t = "date" }) {
  if (id === undefined || id === null || id === "") return "";
  const payload = { v, id: String(id), t };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/**
 * Decode a base64url keyset cursor. Returns null for empty, malformed, or tampered tokens.
 */
export function decodeCursor(token) {
  if (!token || typeof token !== "string") return null;
  if (token.length > 300 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object" || !parsed.id) return null;
    if (parsed.t === "date") {
      const dt = new Date(parsed.v);
      if (Number.isNaN(dt.getTime())) return null;
      return { v: dt, id: String(parsed.id), t: "date" };
    }
    if (parsed.t === "number") {
      const num = Number(parsed.v);
      if (!Number.isFinite(num)) return null;
      return { v: num, id: String(parsed.id), t: "number" };
    }
    return { v: String(parsed.v ?? ""), id: String(parsed.id), t: "string" };
  } catch {
    return null;
  }
}

function resolveIdValue(rawId, idField) {
  if (idField === "_id" && mongoose.Types.ObjectId.isValid(rawId)) {
    return new mongoose.Types.ObjectId(rawId);
  }
  return rawId;
}

/**
 * Build a deterministic MongoDB keyset predicate using a primary sort field
 * and a unique tie-breaker field (handles duplicate timestamps cleanly).
 */
export function buildKeysetFilter({
  sortField = "publishedAt",
  direction = -1,
  cursorToken = "",
  idField = "_id"
} = {}) {
  const decoded = decodeCursor(cursorToken);
  if (!decoded) return null;

  const op = direction >= 0 ? "$gt" : "$lt";
  const tieId = resolveIdValue(decoded.id, idField);

  return {
    $or: [
      { [sortField]: { [op]: decoded.v } },
      { [sortField]: decoded.v, [idField]: { [op]: tieId } }
    ]
  };
}

/**
 * Slice a `limit + 1` query result into `{ items, nextCursor, hasMore, limit }`.
 */
export function finalizeCursorPage(
  docs = [],
  { limit = 20, sortField = "publishedAt", idField = "_id", valueType = "date" } = {}
) {
  const hasMore = docs.length > limit;
  const items = hasMore ? docs.slice(0, limit) : docs;
  let nextCursor = null;

  if (hasMore && items.length > 0) {
    const last = items[items.length - 1];
    const rawVal = sortField.split(".").reduce((acc, k) => acc?.[k], last);
    const encodedVal =
      valueType === "date" && rawVal ? new Date(rawVal).toISOString() : rawVal;
    nextCursor = encodeCursor({
      v: encodedVal,
      id: last[idField] ?? last._id,
      t: valueType
    });
  }

  return { items, nextCursor, hasMore, limit };
}
