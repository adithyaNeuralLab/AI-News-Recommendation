import crypto from "crypto";
import mongoose from "mongoose";
import User from "../models/User.js";
import Notification from "../models/Notification.js";
import NotificationDelivery from "../models/NotificationDelivery.js";
import { loadConfig } from "../config/env.js";
import { sendWebPushToUser } from "./pushService.js";
import { sendBreakingAlertEmail, sendDigestEmail } from "./mailService.js";
import { sendTelegramBreakingAlert, sendTelegramDigest } from "./telegramService.js";
import { generateUserDigest } from "./digestService.js";
import { broadcastEvent } from "./eventBus.js";
import { logger } from "../utils/logger.js";

export const NOTIFICATION_CHANNELS = ["inApp", "push", "email", "telegram"];
export const NOTIFICATION_CATEGORIES = ["breaking", "digest", "replies", "followed"];

export const DEFAULT_NOTIFICATION_PREFS = Object.freeze({
  channels: {
    inApp: { breaking: true, digest: true, replies: true, followed: true },
    push: { breaking: true, digest: false, replies: true, followed: true },
    email: { breaking: false, digest: true, replies: false, followed: false },
    telegram: { breaking: true, digest: true, replies: false, followed: true }
  },
  quietHours: {
    enabled: false,
    startHour: 22,
    endHour: 7,
    timezone: "Asia/Kolkata"
  },
  maxPerDay: 10,
  telegram: {
    chatId: "",
    username: "",
    linkedAt: null
  }
});

// In-memory fallback stores for unit testing / DB-disconnected mode & retry queue
const memoryDedupeSet = new Set();
const memoryRetryQueue = [];
let retryTimer = null;
let customChannelSenders = {};

export function setChannelSenderOverride(channel, fn) {
  if (typeof fn === "function") {
    customChannelSenders[channel] = fn;
  } else {
    delete customChannelSenders[channel];
  }
}

export function resetDispatcherState() {
  memoryDedupeSet.clear();
  memoryRetryQueue.length = 0;
  customChannelSenders = {};
}

export function getRetryQueueSnapshot() {
  return memoryRetryQueue.map(item => ({ ...item }));
}

function isDbConnected() {
  return mongoose.connection?.readyState === 1;
}

function getSigningSecret() {
  return loadConfig().sessionSecret || "ai-newshub-notif-secret";
}

/**
 * Normalize and merge user notification preferences safely.
 */
export function normalizeNotificationPreferences(input = {}, existing = {}) {
  const baseChannels = {};
  for (const ch of NOTIFICATION_CHANNELS) {
    baseChannels[ch] = {};
    for (const cat of NOTIFICATION_CATEGORIES) {
      const incomingVal = input?.channels?.[ch]?.[cat];
      const existingVal = existing?.channels?.[ch]?.[cat];
      const defaultVal = DEFAULT_NOTIFICATION_PREFS.channels[ch][cat];
      baseChannels[ch][cat] =
        typeof incomingVal === "boolean"
          ? incomingVal
          : (typeof existingVal === "boolean" ? existingVal : defaultVal);
    }
  }

  const rawQh = input?.quietHours || {};
  const exQh = existing?.quietHours || {};
  const startHour = Number.isInteger(Number(rawQh.startHour))
    ? Math.max(0, Math.min(23, Number(rawQh.startHour)))
    : (Number.isInteger(Number(exQh.startHour)) ? Number(exQh.startHour) : DEFAULT_NOTIFICATION_PREFS.quietHours.startHour);
  const endHour = Number.isInteger(Number(rawQh.endHour))
    ? Math.max(0, Math.min(23, Number(rawQh.endHour)))
    : (Number.isInteger(Number(exQh.endHour)) ? Number(exQh.endHour) : DEFAULT_NOTIFICATION_PREFS.quietHours.endHour);

  const tzCandidate = String(rawQh.timezone || exQh.timezone || DEFAULT_NOTIFICATION_PREFS.quietHours.timezone).trim();
  let timezone = DEFAULT_NOTIFICATION_PREFS.quietHours.timezone;
  if (tzCandidate) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tzCandidate }).format(new Date());
      timezone = tzCandidate;
    } catch {
      timezone = "UTC";
    }
  }

  const rawMax = input?.maxPerDay ?? existing?.maxPerDay ?? DEFAULT_NOTIFICATION_PREFS.maxPerDay;
  const maxPerDay = Math.max(1, Math.min(100, Number.parseInt(String(rawMax), 10) || 10));

  return {
    channels: baseChannels,
    quietHours: {
      enabled: typeof rawQh.enabled === "boolean"
        ? rawQh.enabled
        : Boolean(exQh.enabled ?? DEFAULT_NOTIFICATION_PREFS.quietHours.enabled),
      startHour,
      endHour,
      timezone
    },
    maxPerDay,
    telegram: {
      chatId: String(input?.telegram?.chatId ?? existing?.telegram?.chatId ?? ""),
      username: String(input?.telegram?.username ?? existing?.telegram?.username ?? ""),
      linkedAt: input?.telegram?.linkedAt ?? existing?.telegram?.linkedAt ?? null
    }
  };
}

/**
 * Evaluate whether `nowDate` falls within the user's configured quiet hours in their timezone.
 * Supports both same-day windows (e.g., 13 -> 17) and overnight wrap-around windows (e.g., 22 -> 7).
 */
export function isWithinQuietHours(quietHours = {}, nowDate = new Date()) {
  if (!quietHours || !quietHours.enabled) return false;
  const startHour = Number(quietHours.startHour);
  const endHour = Number(quietHours.endHour);
  if (!Number.isFinite(startHour) || !Number.isFinite(endHour)) return false;
  if (startHour === endHour) return false;

  const tz = quietHours.timezone || "UTC";
  let currentHour;
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "2-digit",
      hourCycle: "h23"
    }).format(nowDate instanceof Date ? nowDate : new Date(nowDate));
    currentHour = Number.parseInt(formatted, 10) % 24;
  } catch {
    currentHour = (nowDate instanceof Date ? nowDate : new Date(nowDate)).getUTCHours();
  }

  if (startHour < endHour) {
    return currentHour >= startHour && currentHour < endHour;
  }
  // Overnight wrap (e.g. 22:00 -> 07:00)
  return currentHour >= startHour || currentHour < endHour;
}

/**
 * Create an HMAC-SHA256 signed one-click unsubscribe token.
 */
export function signUnsubscribeToken({
  userId,
  channel = "all",
  category = "all",
  ttlSeconds = 60 * 60 * 24 * 30,
  nowMs = Date.now()
}) {
  if (!userId) throw new Error("userId is required for unsubscribe token");
  const payload = {
    v: 1,
    kind: "unsub",
    userId: String(userId),
    channel: String(channel || "all"),
    category: String(category || "all"),
    iat: Math.floor(nowMs / 1000),
    exp: Math.floor(nowMs / 1000) + Math.max(1, Number(ttlSeconds) || 86400)
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getSigningSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

/**
 * Validate an HMAC-signed one-click unsubscribe token (signature + expiry + structure).
 */
export function verifyUnsubscribeToken(token, nowMs = Date.now()) {
  const raw = String(token || "").trim();
  const parts = raw.split(".");
  if (parts.length !== 2) {
    return { valid: false, reason: "malformed_token" };
  }
  const [body, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(body)
    .digest("base64url");

  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: "invalid_signature" };
  }

  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return { valid: false, reason: "corrupt_payload" };
  }

  if (parsed.kind !== "unsub" || !parsed.userId) {
    return { valid: false, reason: "invalid_payload" };
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (typeof parsed.exp === "number" && nowSec > parsed.exp) {
    return { valid: false, reason: "expired" };
  }

  return {
    valid: true,
    userId: parsed.userId,
    channel: parsed.channel || "all",
    category: parsed.category || "all",
    exp: parsed.exp
  };
}

export function buildUnsubscribeUrl(baseUrl = "http://localhost:5000", { userId, channel = "email", category = "all" }) {
  const token = signUnsubscribeToken({ userId, channel, category });
  return `${String(baseUrl || "http://localhost:5000").replace(/\/$/, "")}/api/v1/notifications/unsubscribe?token=${encodeURIComponent(token)}`;
}

async function countUserExternalDeliveriesToday(userId, nowDate) {
  if (!isDbConnected()) return 0;
  const startOfDay = new Date(nowDate);
  startOfDay.setUTCHours(0, 0, 0, 0);
  return NotificationDelivery.countDocuments({
    userId,
    channel: { $in: ["push", "email", "telegram"] },
    status: "sent",
    createdAt: { $gte: startOfDay }
  });
}

async function hasDuplicateDelivery(dedupeKey) {
  if (memoryDedupeSet.has(dedupeKey)) return true;
  if (!isDbConnected()) return false;
  const existing = await NotificationDelivery.findOne({ dedupeKey }).select("_id").lean();
  if (existing) {
    memoryDedupeSet.add(dedupeKey);
    return true;
  }
  return false;
}

async function executeChannelDelivery(channel, ctx) {
  if (customChannelSenders[channel]) {
    return customChannelSenders[channel](ctx);
  }

  const { user, title, message, category, newsId, url, notificationId, digest, baseUrl } = ctx;
  const unsubscribeUrl = buildUnsubscribeUrl(baseUrl, {
    userId: user.userId,
    channel,
    category
  });

  if (channel === "inApp") {
    if (isDbConnected()) {
      await Notification.create({
        notificationId: notificationId || `NOTIF${Date.now()}${Math.floor(Math.random() * 1000)}`,
        userId: user.userId,
        type: NOTIFICATION_CATEGORIES.includes(category) ? category : "system",
        category: NOTIFICATION_CATEGORIES.includes(category) ? category : "system",
        title: String(title || "Notification").slice(0, 200),
        message: String(message || "").slice(0, 500),
        newsId: String(newsId || ""),
        url: String(url || ""),
        storyKey: String(ctx.storyKey || ""),
        channels: ctx.requestedChannels || ["inApp"]
      });
    }
    broadcastEvent("notification", {
      userId: user.userId,
      category,
      title,
      message,
      newsId: newsId || ""
    });
    return { delivered: true, channel: "inApp" };
  }

  if (channel === "push") {
    return sendWebPushToUser(user.userId, {
      title,
      body: message,
      category,
      newsId,
      notificationId,
      url
    });
  }

  if (channel === "email") {
    if (!user.email) return { delivered: false, skippedReason: "no_email" };
    if (category === "digest" && digest) {
      return sendDigestEmail({ user, digest, unsubscribeUrl, baseUrl });
    }
    const articleUrl = url && /^https?:\/\//i.test(url)
      ? url
      : `${String(baseUrl || "http://localhost:5000").replace(/\/$/, "")}${newsId ? `/?newsId=${encodeURIComponent(newsId)}` : "/"}`;
    return sendBreakingAlertEmail({
      user,
      title,
      message,
      category,
      articleUrl,
      unsubscribeUrl
    });
  }

  if (channel === "telegram") {
    if (category === "digest" && digest) {
      return sendTelegramDigest(user, digest, unsubscribeUrl);
    }
    const articleUrl = url && /^https?:\/\//i.test(url)
      ? url
      : `${String(baseUrl || "http://localhost:5000").replace(/\/$/, "")}${newsId ? `/?newsId=${encodeURIComponent(newsId)}` : "/"}`;
    return sendTelegramBreakingAlert(user, {
      title,
      message,
      articleUrl,
      unsubscribeUrl
    });
  }

  throw new Error(`Unsupported channel: ${channel}`);
}

/**
 * Dispatch a multi-channel notification for a single user with:
 * - channel x category preference checks
 * - deduplication per (userId, storyKey, channel, category)
 * - timezone-aware quiet hours enforcement
 * - max-per-day cap enforcement
 * - automatic retry queue enqueueing on transient failure
 */
export async function dispatchNotification({
  userId,
  user: providedUser = null,
  category = "breaking",
  storyKey = "",
  title,
  message,
  newsId = "",
  url = "",
  digest = null,
  channels = NOTIFICATION_CHANNELS,
  now = new Date(),
  bypassQuietHours = false,
  bypassPreferences = false,
  maxAttempts = 3,
  baseUrl = ""
}) {
  const user = providedUser || (isDbConnected() ? await User.findOne({ userId }).lean() : null);
  if (!user) {
    return { dispatched: false, reason: "user_not_found", results: [] };
  }

  const resolvedCategory = NOTIFICATION_CATEGORIES.includes(category) ? category : "breaking";
  const resolvedStoryKey = String(storyKey || newsId || `${resolvedCategory}:${title}`).slice(0, 160);
  const resolvedBaseUrl = baseUrl || loadConfig().clientUrl || "http://localhost:5000";
  const prefs = normalizeNotificationPreferences({}, user.preferences?.notifications || {});
  const inQuietHours = !bypassQuietHours && isWithinQuietHours(prefs.quietHours, now);

  let sentTodayCount = await countUserExternalDeliveriesToday(user.userId, now);
  const results = [];

  for (const channel of channels) {
    if (!NOTIFICATION_CHANNELS.includes(channel)) continue;

    const enabled = bypassPreferences || Boolean(prefs.channels?.[channel]?.[resolvedCategory]);
    if (!enabled) {
      results.push({ channel, status: "skipped_disabled" });
      continue;
    }

    const dedupeKey = `${user.userId}:${channel}:${resolvedCategory}:${resolvedStoryKey}`;
    if (await hasDuplicateDelivery(dedupeKey)) {
      results.push({ channel, status: "deduped", dedupeKey });
      continue;
    }

    const isExternal = channel !== "inApp";
    if (isExternal && inQuietHours) {
      results.push({ channel, status: "skipped_quiet_hours", dedupeKey });
      continue;
    }

    if (isExternal && sentTodayCount >= prefs.maxPerDay) {
      results.push({ channel, status: "skipped_cap", dedupeKey, maxPerDay: prefs.maxPerDay });
      continue;
    }

    const deliveryId = `DLV${Date.now()}${Math.floor(Math.random() * 10000)}`;
    const notificationId = `NOTIF${Date.now()}${Math.floor(Math.random() * 10000)}`;
    const ctx = {
      deliveryId,
      dedupeKey,
      notificationId,
      user,
      category: resolvedCategory,
      storyKey: resolvedStoryKey,
      title,
      message,
      newsId,
      url,
      digest,
      requestedChannels: channels,
      baseUrl: resolvedBaseUrl
    };

    try {
      const sendRes = await executeChannelDelivery(channel, ctx);
      memoryDedupeSet.add(dedupeKey);
      if (isExternal) sentTodayCount += 1;

      if (isDbConnected()) {
        await NotificationDelivery.create({
          deliveryId,
          dedupeKey,
          userId: user.userId,
          notificationId,
          storyKey: resolvedStoryKey,
          channel,
          category: resolvedCategory,
          status: "sent",
          attempts: 1,
          maxAttempts,
          sentAt: new Date(),
          payload: { title, message, newsId, url }
        }).catch(() => {});
      }

      results.push({ channel, status: "sent", dedupeKey, deliveryId, detail: sendRes });
    } catch (err) {
      const nextAttemptAt = new Date(Date.now() + 1000);
      const retryEntry = {
        deliveryId,
        dedupeKey,
        channel,
        ctx,
        attempts: 1,
        maxAttempts,
        nextAttemptAt,
        lastError: err.message
      };

      if (maxAttempts > 1) {
        memoryRetryQueue.push(retryEntry);
      }

      if (isDbConnected()) {
        await NotificationDelivery.create({
          deliveryId,
          dedupeKey,
          userId: user.userId,
          notificationId,
          storyKey: resolvedStoryKey,
          channel,
          category: resolvedCategory,
          status: maxAttempts > 1 ? "retrying" : "dead_letter",
          attempts: 1,
          maxAttempts,
          nextAttemptAt: maxAttempts > 1 ? nextAttemptAt : null,
          lastError: String(err.message || "Delivery error").slice(0, 500),
          payload: { title, message, newsId, url }
        }).catch(() => {});
      }

      logger.warn("notification_channel_delivery_failed_queued_retry", {
        userId: user.userId,
        channel,
        deliveryId,
        error: err.message
      });

      results.push({
        channel,
        status: maxAttempts > 1 ? "retrying" : "dead_letter",
        dedupeKey,
        deliveryId,
        error: err.message
      });
    }
  }

  return {
    dispatched: results.some(r => r.status === "sent"),
    inQuietHours,
    storyKey: resolvedStoryKey,
    results
  };
}

/**
 * Process due entries in the notification retry queue with exponential backoff.
 */
export async function processRetryQueue({ forceNow = false } = {}) {
  const nowMs = Date.now();
  const processed = [];

  for (let i = memoryRetryQueue.length - 1; i >= 0; i--) {
    const job = memoryRetryQueue[i];
    if (!forceNow && job.nextAttemptAt && job.nextAttemptAt.getTime() > nowMs) {
      continue;
    }

    job.attempts += 1;
    try {
      await executeChannelDelivery(job.channel, job.ctx);
      memoryDedupeSet.add(job.dedupeKey);
      memoryRetryQueue.splice(i, 1);

      if (isDbConnected()) {
        await NotificationDelivery.updateOne(
          { deliveryId: job.deliveryId },
          {
            $set: {
              status: "sent",
              attempts: job.attempts,
              sentAt: new Date(),
              nextAttemptAt: null,
              lastError: ""
            }
          }
        ).catch(() => {});
      }
      processed.push({ deliveryId: job.deliveryId, channel: job.channel, status: "sent", attempts: job.attempts });
    } catch (err) {
      job.lastError = err.message;
      const exhausted = job.attempts >= job.maxAttempts;
      if (exhausted) {
        memoryRetryQueue.splice(i, 1);
      } else {
        const backoffMs = Math.min(60000, 1000 * Math.pow(2, job.attempts));
        job.nextAttemptAt = new Date(Date.now() + backoffMs);
      }

      if (isDbConnected()) {
        await NotificationDelivery.updateOne(
          { deliveryId: job.deliveryId },
          {
            $set: {
              status: exhausted ? "dead_letter" : "retrying",
              attempts: job.attempts,
              nextAttemptAt: exhausted ? null : job.nextAttemptAt,
              lastError: String(err.message || "Retry error").slice(0, 500)
            }
          }
        ).catch(() => {});
      }
      processed.push({
        deliveryId: job.deliveryId,
        channel: job.channel,
        status: exhausted ? "dead_letter" : "retrying",
        attempts: job.attempts,
        error: err.message
      });
    }
  }

  return { processedCount: processed.length, remainingInQueue: memoryRetryQueue.length, processed };
}

/**
 * Fan out a breaking news article to eligible users via the dispatcher.
 */
export async function dispatchBreakingNews(article, { baseUrl = "" } = {}) {
  if (!isDbConnected() || !article) return { usersNotified: 0 };
  const users = await User.find({ "preferences.breakingAlerts": { $ne: false } }).limit(50).lean();
  let usersNotified = 0;

  for (const user of users) {
    const res = await dispatchNotification({
      userId: user.userId,
      user,
      category: "breaking",
      storyKey: article.newsId,
      title: article.title,
      message: article.summaries?.short || article.description || article.title,
      newsId: article.newsId,
      url: article.url && article.url !== "#" ? article.url : `/?newsId=${encodeURIComponent(article.newsId)}`,
      baseUrl
    });
    if (res.dispatched) usersNotified += 1;
  }

  return { usersNotified };
}

/**
 * Send a scheduled/on-demand personalized digest across the user's enabled digest channels.
 */
export async function dispatchDigestForUser(userId, period = "", { baseUrl = "", bypassQuietHours = false } = {}) {
  const user = await User.findOne({ userId }).lean();
  if (!user) return null;
  const digest = await generateUserDigest(userId, period);
  if (!digest) return null;

  const dateKey = new Date().toISOString().slice(0, 10);
  const dispatch = await dispatchNotification({
    userId: user.userId,
    user,
    category: "digest",
    storyKey: `digest:${digest.period}:${dateKey}:${Date.now()}`,
    title: digest.greeting,
    message: `${digest.articleCount} curated stories (${digest.estimatedMinutes} min read).`,
    digest,
    baseUrl,
    bypassQuietHours
  });

  return { digest, dispatch };
}

export function startNotificationRetryWorker(intervalMs = 30000) {
  if (retryTimer) return;
  retryTimer = setInterval(() => {
    processRetryQueue().catch(err => logger.warn("retry_worker_error", { error: err.message }));
  }, intervalMs);
  retryTimer.unref?.();
}

export function stopNotificationRetryWorker() {
  if (retryTimer) {
    clearInterval(retryTimer);
    retryTimer = null;
  }
}
