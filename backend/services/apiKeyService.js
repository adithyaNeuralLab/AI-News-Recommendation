import crypto from "crypto";
import ApiKey, { API_KEY_PLANS, API_KEY_SCOPES } from "../models/ApiKey.js";
import User from "../models/User.js";

// Per-key sliding-window rate limiter buckets: keyId -> [timestampsMs]
const keyRateBuckets = new Map();

export function getApiPlanLimits() {
  const freePerMin = Math.max(5, Number.parseInt(process.env.API_FREE_RATE_LIMIT_PER_MIN || "60", 10) || 60);
  const proPerMin = Math.max(60, Number.parseInt(process.env.API_PRO_RATE_LIMIT_PER_MIN || "600", 10) || 600);
  const freeDaily = Math.max(50, Number.parseInt(process.env.API_FREE_DAILY_QUOTA || "1000", 10) || 1000);
  const proDaily = Math.max(500, Number.parseInt(process.env.API_PRO_DAILY_QUOTA || "50000", 10) || 50000);

  return {
    free: { plan: "free", rateLimitPerMinute: freePerMin, dailyQuota: freeDaily },
    pro: { plan: "pro", rateLimitPerMinute: proPerMin, dailyQuota: proDaily }
  };
}

export function resetApiKeyRateLimits() {
  keyRateBuckets.clear();
}

export function hashApiKey(rawKey) {
  return crypto.createHash("sha256").update(String(rawKey || "")).digest("hex");
}

function utcDateKey(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/**
 * Create a scoped personal API key with plan-based quotas (`free` or `pro`).
 * Hashed at rest; raw secret is returned ONCE.
 */
export async function createPersonalApiKey({
  userId,
  name,
  plan = "free",
  scopes = ["read"],
  rateLimitPerMinute = null
}) {
  const cleanPlan = API_KEY_PLANS.includes(String(plan || "").toLowerCase())
    ? String(plan).toLowerCase()
    : "free";
  const planSpec = getApiPlanLimits()[cleanPlan];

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

  const requestedRate =
    rateLimitPerMinute !== null && rateLimitPerMinute !== undefined && rateLimitPerMinute !== ""
      ? Number.parseInt(String(rateLimitPerMinute), 10)
      : planSpec.rateLimitPerMinute;
  const boundedRate = Math.max(
    5,
    Math.min(planSpec.rateLimitPerMinute, Number.isFinite(requestedRate) ? requestedRate : planSpec.rateLimitPerMinute)
  );

  const created = await ApiKey.create({
    keyId: `KEY${Date.now()}${Math.floor(Math.random() * 1000)}`,
    userId,
    name: String(name || "Personal API Key").trim().slice(0, 80),
    prefix,
    keyHash,
    plan: cleanPlan,
    scopes: cleanScopes,
    rateLimitPerMinute: boundedRate,
    dailyQuota: planSpec.dailyQuota,
    usage: { totalRequests: 0, todayDate: utcDateKey(), todayRequests: 0, lastEndpoint: "" }
  });

  return {
    keyId: created.keyId,
    name: created.name,
    prefix: created.prefix,
    plan: created.plan,
    scopes: created.scopes,
    rateLimitPerMinute: created.rateLimitPerMinute,
    dailyQuota: created.dailyQuota,
    createdAt: created.createdAt,
    apiKey: rawSecret
  };
}

export async function listUserApiKeys(userId) {
  return ApiKey.find({ userId })
    .select("keyId userId name prefix plan scopes rateLimitPerMinute dailyQuota usage lastUsedAt revoked revokedAt createdAt")
    .sort({ createdAt: -1 })
    .lean();
}

export async function getUserApiUsageSummary(userId) {
  const keys = await listUserApiKeys(userId);
  const today = utcDateKey();
  let totalRequests = 0;
  let todayRequests = 0;

  const formattedKeys = keys.map(k => {
    const u = k.usage || {};
    const keyToday = u.todayDate === today ? Number(u.todayRequests || 0) : 0;
    const keyTotal = Number(u.totalRequests || 0);
    const dailyQuota = Number(k.dailyQuota || 1000);
    totalRequests += keyTotal;
    todayRequests += keyToday;
    return {
      keyId: k.keyId,
      name: k.name,
      prefix: k.prefix,
      plan: k.plan || "free",
      scopes: k.scopes || ["read"],
      rateLimitPerMinute: k.rateLimitPerMinute || 60,
      dailyQuota,
      todayRequests: keyToday,
      remainingToday: Math.max(0, dailyQuota - keyToday),
      totalRequests: keyTotal,
      lastEndpoint: u.lastEndpoint || "",
      lastUsedAt: k.lastUsedAt || null,
      revoked: Boolean(k.revoked)
    };
  });

  return {
    userId,
    date: today,
    plans: getApiPlanLimits(),
    activeKeyCount: formattedKeys.filter(k => !k.revoked).length,
    totalRequests,
    todayRequests,
    keys: formattedKeys
  };
}

export async function revokePersonalApiKey({ userId, keyId }) {
  const updated = await ApiKey.findOneAndUpdate(
    { keyId, userId },
    { $set: { revoked: true, revokedAt: new Date() } },
    { new: true }
  )
    .select("keyId name prefix plan revoked revokedAt")
    .lean();
  return updated;
}

/**
 * Pure per-key 60-second sliding-window rate check returning RFC-friendly reset timestamp.
 */
export function checkApiKeyRateLimit(keyId, limitPerMinute = 60, nowMs = Date.now()) {
  const windowMs = 60 * 1000;
  const list = (keyRateBuckets.get(keyId) || []).filter(ts => nowMs - ts < windowMs);
  const oldest = list.length ? list[0] : nowMs;
  const resetEpochSeconds = Math.ceil((oldest + windowMs) / 1000);

  if (list.length >= limitPerMinute) {
    keyRateBuckets.set(keyId, list);
    return {
      allowed: false,
      remaining: 0,
      limit: limitPerMinute,
      resetEpochSeconds,
      retryAfterSeconds: Math.max(1, resetEpochSeconds - Math.floor(nowMs / 1000))
    };
  }
  list.push(nowMs);
  keyRateBuckets.set(keyId, list);
  return {
    allowed: true,
    remaining: limitPerMinute - list.length,
    limit: limitPerMinute,
    resetEpochSeconds,
    retryAfterSeconds: 0
  };
}

/**
 * Verify incoming API key, check per-minute & daily plan quotas, enforce scope (`read` vs `write`),
 * and update usage metrics + `lastUsedAt`.
 */
export async function verifyApiKeyRequest(rawKey, requiredScope = "read", endpoint = "") {
  const keyStr = String(rawKey || "").trim();
  if (!keyStr.startsWith("anh_")) {
    return { valid: false, status: 401, message: "Invalid API key format" };
  }

  const keyHash = hashApiKey(keyStr);
  const keyDoc = await ApiKey.findOne({ keyHash }).lean();
  if (!keyDoc || keyDoc.revoked) {
    return { valid: false, status: 401, message: "API key is invalid or revoked" };
  }

  const plan = keyDoc.plan || "free";
  const rate = checkApiKeyRateLimit(keyDoc.keyId, keyDoc.rateLimitPerMinute);
  rate.plan = plan;
  if (!rate.allowed) {
    return { valid: false, status: 429, message: "API key per-minute rate limit exceeded", rate };
  }

  const today = utcDateKey();
  const prevToday = keyDoc.usage?.todayDate === today ? Number(keyDoc.usage?.todayRequests || 0) : 0;
  const dailyQuota = Number(keyDoc.dailyQuota || getApiPlanLimits()[plan].dailyQuota);
  if (prevToday >= dailyQuota) {
    return {
      valid: false,
      status: 429,
      message: `API key daily plan quota (${dailyQuota}/day on ${plan} plan) exceeded`,
      rate: { ...rate, remaining: 0 }
    };
  }

  const scopes = Array.isArray(keyDoc.scopes) ? keyDoc.scopes : ["read"];
  if (!scopes.includes(requiredScope)) {
    return {
      valid: false,
      status: 403,
      message: `API key lacks required '${requiredScope}' scope`,
      rate
    };
  }

  const user = await User.findOne({ userId: keyDoc.userId }).lean();
  if (!user) {
    return { valid: false, status: 401, message: "API key owner account not found" };
  }

  const nextTodayCount = prevToday + 1;
  await ApiKey.updateOne(
    { keyId: keyDoc.keyId },
    {
      $set: {
        lastUsedAt: new Date(),
        "usage.todayDate": today,
        "usage.todayRequests": nextTodayCount,
        "usage.lastEndpoint": String(endpoint || "").slice(0, 160)
      },
      $inc: { "usage.totalRequests": 1 }
    }
  ).catch(() => {});

  return {
    valid: true,
    apiKey: keyDoc,
    user,
    rate: {
      ...rate,
      dailyLimit: dailyQuota,
      dailyRemaining: Math.max(0, dailyQuota - nextTodayCount)
    }
  };
}
