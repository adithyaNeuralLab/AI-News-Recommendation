import crypto from "crypto";
import ApiKey, { API_KEY_SCOPES } from "../models/ApiKey.js";
import User from "../models/User.js";

// Per-key sliding-window rate limiter buckets: keyId -> [timestampsMs]
const keyRateBuckets = new Map();

export function resetApiKeyRateLimits() {
  keyRateBuckets.clear();
}

export function hashApiKey(rawKey) {
  return crypto.createHash("sha256").update(String(rawKey || "")).digest("hex");
}

/**
 * Create a scoped personal API key (hashed at rest; raw secret returned ONCE).
 */
export async function createPersonalApiKey({
  userId,
  name,
  scopes = ["read"],
  rateLimitPerMinute = 60
}) {
  const cleanScopes = Array.from(
    new Set(
      (Array.isArray(scopes) ? scopes : ["read"])
        .map(s => String(s || "").trim().toLowerCase())
        .filter(s => API_KEY_SCOPES.includes(s))
    )
  );
  if (cleanScopes.length === 0) cleanScopes.push("read");

  const rawSecret = `anh_live_${crypto.randomBytes(20).toString("hex")}`;
  const prefix = rawSecret.slice(0, 16);
  const keyHash = hashApiKey(rawSecret);
  const boundedRate = Math.max(5, Math.min(600, Number.parseInt(String(rateLimitPerMinute), 10) || 60));

  const created = await ApiKey.create({
    keyId: `KEY${Date.now()}${Math.floor(Math.random() * 1000)}`,
    userId,
    name: String(name || "Personal API Key").trim().slice(0, 80),
    prefix,
    keyHash,
    scopes: cleanScopes,
    rateLimitPerMinute: boundedRate
  });

  return {
    keyId: created.keyId,
    name: created.name,
    prefix: created.prefix,
    scopes: created.scopes,
    rateLimitPerMinute: created.rateLimitPerMinute,
    createdAt: created.createdAt,
    apiKey: rawSecret
  };
}

export async function listUserApiKeys(userId) {
  return ApiKey.find({ userId })
    .select("keyId userId name prefix scopes rateLimitPerMinute lastUsedAt revoked revokedAt createdAt")
    .sort({ createdAt: -1 })
    .lean();
}

export async function revokePersonalApiKey({ userId, keyId }) {
  const updated = await ApiKey.findOneAndUpdate(
    { keyId, userId },
    { $set: { revoked: true, revokedAt: new Date() } },
    { new: true }
  )
    .select("keyId name prefix revoked revokedAt")
    .lean();
  return updated;
}

/**
 * Pure per-key 60-second sliding-window rate check.
 */
export function checkApiKeyRateLimit(keyId, limitPerMinute = 60, nowMs = Date.now()) {
  const windowMs = 60 * 1000;
  const list = (keyRateBuckets.get(keyId) || []).filter(ts => nowMs - ts < windowMs);
  if (list.length >= limitPerMinute) {
    keyRateBuckets.set(keyId, list);
    return { allowed: false, remaining: 0, limit: limitPerMinute };
  }
  list.push(nowMs);
  keyRateBuckets.set(keyId, list);
  return { allowed: true, remaining: limitPerMinute - list.length, limit: limitPerMinute };
}

/**
 * Verify incoming API key, check scope (`read` vs `write`), enforce per-key rate limit, and update `lastUsedAt`.
 */
export async function verifyApiKeyRequest(rawKey, requiredScope = "read") {
  const keyStr = String(rawKey || "").trim();
  if (!keyStr.startsWith("anh_")) {
    return { valid: false, status: 401, message: "Invalid API key format" };
  }

  const keyHash = hashApiKey(keyStr);
  const keyDoc = await ApiKey.findOne({ keyHash }).lean();
  if (!keyDoc || keyDoc.revoked) {
    return { valid: false, status: 401, message: "API key is invalid or revoked" };
  }

  const rate = checkApiKeyRateLimit(keyDoc.keyId, keyDoc.rateLimitPerMinute);
  if (!rate.allowed) {
    return { valid: false, status: 429, message: "API key rate limit exceeded", rate };
  }

  const scopes = Array.isArray(keyDoc.scopes) ? keyDoc.scopes : ["read"];
  if (!scopes.includes(requiredScope)) {
    return {
      valid: false,
      status: 403,
      message: `API key lacks required '${requiredScope}' scope`
    };
  }

  const user = await User.findOne({ userId: keyDoc.userId }).lean();
  if (!user) {
    return { valid: false, status: 401, message: "API key owner account not found" };
  }

  await ApiKey.updateOne({ keyId: keyDoc.keyId }, { $set: { lastUsedAt: new Date() } }).catch(() => {});

  return {
    valid: true,
    apiKey: keyDoc,
    user,
    rate
  };
}
