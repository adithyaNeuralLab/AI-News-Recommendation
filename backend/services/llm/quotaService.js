import mongoose from "mongoose";
import LlmQuota from "../../models/LlmQuota.js";
import { metrics } from "../../utils/metrics.js";

export const DEFAULT_DAILY_LLM_QUOTA = 30;

const memoryQuotaStore = new Map();

export class QuotaExceededError extends Error {
  constructor(quota) {
    super(`Daily LLM quota exceeded (${quota.used}/${quota.limit}). Resets at ${quota.resetAt}.`);
    this.name = "QuotaExceededError";
    this.code = "LLM_QUOTA_EXCEEDED";
    this.status = 429;
    this.quota = quota;
  }
}

export function getTodayUtcKey(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(now = new Date()) {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return next.toISOString();
}

export function getConfiguredDailyQuota(overrideLimit) {
  const raw = overrideLimit ?? process.env.LLM_DAILY_QUOTA ?? DEFAULT_DAILY_LLM_QUOTA;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : DEFAULT_DAILY_LLM_QUOTA;
}

function normalizeUserId(userId) {
  const clean = String(userId || "anonymous").trim().slice(0, 64);
  return clean || "anonymous";
}

function isDbConnected() {
  return mongoose.connection && mongoose.connection.readyState === 1;
}

export function resetInMemoryQuota() {
  memoryQuotaStore.clear();
}

/**
 * Inspect current quota usage for a user without consuming a call.
 */
export async function getQuotaStatus(userId, { limit } = {}) {
  const uid = normalizeUserId(userId);
  const maxLimit = getConfiguredDailyQuota(limit);
  const date = getTodayUtcKey();
  const resetAt = getNextUtcMidnightIso();

  let used = 0;
  if (isDbConnected()) {
    const doc = await LlmQuota.findOne({ userId: uid, date }).lean();
    used = doc?.count || 0;
  } else {
    used = memoryQuotaStore.get(`${uid}:${date}`) || 0;
  }

  return {
    userId: uid,
    date,
    used,
    limit: maxLimit,
    remaining: Math.max(0, maxLimit - used),
    resetAt
  };
}

/**
 * Atomically check and consume 1 daily LLM call from the user's quota.
 * Throws QuotaExceededError (HTTP 429) if the user has reached their daily cap.
 */
export async function checkAndConsumeQuota(userId, { limit } = {}) {
  const uid = normalizeUserId(userId);
  const maxLimit = getConfiguredDailyQuota(limit);
  const date = getTodayUtcKey();
  const resetAt = getNextUtcMidnightIso();

  if (isDbConnected()) {
    // Ensure document exists without incrementing past limit
    try {
      await LlmQuota.updateOne(
        { userId: uid, date },
        {
          $setOnInsert: {
            userId: uid,
            date,
            count: 0,
            expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
          }
        },
        { upsert: true }
      );
    } catch (err) {
      // Ignore concurrent upsert duplicate key race (code 11000)
      if (err?.code !== 11000) throw err;
    }

    const updated = await LlmQuota.findOneAndUpdate(
      { userId: uid, date, count: { $lt: maxLimit } },
      { $inc: { count: 1 } },
      { new: true }
    ).lean();

    if (!updated) {
      const current = await LlmQuota.findOne({ userId: uid, date }).lean();
      const quota = {
        userId: uid,
        date,
        used: current?.count ?? maxLimit,
        limit: maxLimit,
        remaining: 0,
        resetAt
      };
      metrics.recordLlmQuotaRejected();
      throw new QuotaExceededError(quota);
    }

    return {
      allowed: true,
      userId: uid,
      date,
      used: updated.count,
      limit: maxLimit,
      remaining: Math.max(0, maxLimit - updated.count),
      resetAt
    };
  }

  const key = `${uid}:${date}`;
  const current = memoryQuotaStore.get(key) || 0;
  if (current >= maxLimit) {
    const quota = {
      userId: uid,
      date,
      used: current,
      limit: maxLimit,
      remaining: 0,
      resetAt
    };
    metrics.recordLlmQuotaRejected();
    throw new QuotaExceededError(quota);
  }

  const nextUsed = current + 1;
  memoryQuotaStore.set(key, nextUsed);
  return {
    allowed: true,
    userId: uid,
    date,
    used: nextUsed,
    limit: maxLimit,
    remaining: Math.max(0, maxLimit - nextUsed),
    resetAt
  };
}

/**
 * List today's per-user LLM quota usage for the Admin & Ops console.
 */
export async function getDailyUsageSummary() {
  const date = getTodayUtcKey();
  const limit = getConfiguredDailyQuota();

  if (isDbConnected()) {
    const docs = await LlmQuota.find({ date }).sort({ count: -1 }).limit(50).lean();
    return {
      date,
      dailyLimit: limit,
      activeUsers: docs.length,
      totalUsedToday: docs.reduce((sum, d) => sum + (d.count || 0), 0),
      users: docs.map(d => ({
        userId: d.userId,
        used: d.count,
        limit,
        remaining: Math.max(0, limit - d.count)
      }))
    };
  }

  const users = [];
  for (const [key, count] of memoryQuotaStore.entries()) {
    const [uid, d] = key.split(":");
    if (d === date) {
      users.push({ userId: uid, used: count, limit, remaining: Math.max(0, limit - count) });
    }
  }
  users.sort((a, b) => b.used - a.used);
  return {
    date,
    dailyLimit: limit,
    activeUsers: users.length,
    totalUsedToday: users.reduce((sum, u) => sum + u.used, 0),
    users
  };
}
