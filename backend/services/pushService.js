import crypto from "crypto";
import PushSubscription from "../models/PushSubscription.js";
import { logger } from "../utils/logger.js";

let customWebPushImpl = null;
const mockPushOutbox = [];

export function setWebPushImpl(fn) {
  customWebPushImpl = typeof fn === "function" ? fn : null;
}

export function resetPushService() {
  customWebPushImpl = null;
  mockPushOutbox.length = 0;
}

export function getMockPushOutbox() {
  return [...mockPushOutbox];
}

export function getPushConfig() {
  return {
    publicKey: (process.env.VAPID_PUBLIC_KEY || "").trim(),
    privateKey: (process.env.VAPID_PRIVATE_KEY || "").trim(),
    subject: (process.env.VAPID_SUBJECT || "mailto:admin@ainewshub.local").trim()
  };
}

export function getVapidPublicKey() {
  const cfg = getPushConfig();
  return {
    configured: Boolean(cfg.publicKey && cfg.privateKey),
    publicKey: cfg.publicKey || null
  };
}

/**
 * Build a standardized Web Push notification payload consumed by frontend/sw.js.
 */
export function buildPushPayload({
  title = "AI NewsHub Alert",
  body = "",
  message = "",
  category = "breaking",
  newsId = "",
  notificationId = "",
  url = "",
  tag = ""
} = {}) {
  const safeBody = String(body || message || "Open AI NewsHub for full coverage.").slice(0, 260);
  const safeUrl = url && String(url).trim()
    ? String(url).trim()
    : (newsId ? `/?newsId=${encodeURIComponent(newsId)}` : "/");

  return {
    title: String(title || "AI NewsHub Alert").slice(0, 140),
    body: safeBody,
    icon: "/favicon.ico",
    badge: "/favicon.ico",
    tag: String(tag || (newsId ? `newshub-${category}-${newsId}` : `newshub-${category}-${Date.now()}`)).slice(0, 120),
    renotify: category === "breaking",
    timestamp: Date.now(),
    data: {
      url: safeUrl,
      newsId: String(newsId || ""),
      notificationId: String(notificationId || ""),
      category: String(category || "breaking")
    }
  };
}

/**
 * Store or update a device's Web Push subscription for a user.
 */
export async function subscribeDevice({
  userId,
  subscription,
  deviceId = "",
  deviceLabel = "Web Browser",
  userAgent = ""
}) {
  const endpoint = String(subscription?.endpoint || "").trim();
  const p256dh = String(subscription?.keys?.p256dh || "").trim();
  const auth = String(subscription?.keys?.auth || "").trim();

  if (!endpoint || !/^https?:\/\//i.test(endpoint)) {
    throw new Error("Valid push subscription endpoint URL is required");
  }
  if (!p256dh || !auth) {
    throw new Error("Push subscription keys (p256dh and auth) are required");
  }

  const resolvedDeviceId =
    String(deviceId || "").trim() ||
    `dev-${crypto.createHash("sha256").update(endpoint).digest("hex").slice(0, 12)}`;

  const existing = await PushSubscription.findOne({ endpoint });
  if (existing) {
    existing.userId = userId;
    existing.deviceId = resolvedDeviceId;
    existing.deviceLabel = String(deviceLabel || existing.deviceLabel || "Web Browser").slice(0, 120);
    existing.keys = { p256dh, auth };
    existing.userAgent = String(userAgent || "").slice(0, 300);
    existing.active = true;
    existing.failureCount = 0;
    await existing.save();
    return existing.toObject();
  }

  const created = await PushSubscription.create({
    subscriptionId: `PSUB${Date.now()}${Math.floor(Math.random() * 1000)}`,
    userId,
    deviceId: resolvedDeviceId,
    deviceLabel: String(deviceLabel || "Web Browser").slice(0, 120),
    endpoint,
    keys: { p256dh, auth },
    userAgent: String(userAgent || "").slice(0, 300),
    active: true
  });
  return created.toObject();
}

/**
 * Remove or deactivate a Web Push subscription by endpoint or deviceId.
 */
export async function unsubscribeDevice({ userId, endpoint = "", deviceId = "" }) {
  const filter = { userId };
  if (endpoint) {
    filter.endpoint = String(endpoint).trim();
  } else if (deviceId) {
    filter.deviceId = String(deviceId).trim();
  } else {
    throw new Error("endpoint or deviceId is required to unsubscribe");
  }

  const result = await PushSubscription.deleteMany(filter);
  return { unsubscribed: result.deletedCount > 0, removedCount: result.deletedCount };
}

export async function listUserSubscriptions(userId) {
  return PushSubscription.find({ userId, active: true })
    .select("subscriptionId userId deviceId deviceLabel endpoint active lastSuccessAt createdAt")
    .sort({ createdAt: -1 })
    .lean();
}

async function deliverSinglePush(subDoc, payload) {
  const serialized = JSON.stringify(payload);

  if (customWebPushImpl) {
    return customWebPushImpl(subDoc, payload, serialized);
  }

  const cfg = getPushConfig();
  if (cfg.publicKey && cfg.privateKey) {
    try {
      const wpMod = await import("web-push");
      const webpush = wpMod.default || wpMod;
      webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
      return await webpush.sendNotification(
        {
          endpoint: subDoc.endpoint,
          keys: {
            p256dh: subDoc.keys?.p256dh,
            auth: subDoc.keys?.auth
          }
        },
        serialized
      );
    } catch (err) {
      if (err?.code === "ERR_MODULE_NOT_FOUND") {
        logger.warn("web_push_package_not_installed_using_offline_fallback");
      } else {
        throw err;
      }
    }
  }

  // Offline / unconfigured VAPID graceful fallback
  const entry = {
    endpoint: subDoc.endpoint,
    deviceId: subDoc.deviceId,
    payload,
    mode: "offline-fallback",
    sentAt: new Date().toISOString()
  };
  mockPushOutbox.push(entry);
  if (mockPushOutbox.length > 50) mockPushOutbox.shift();
  logger.info("web_push_offline_fallback", {
    userId: subDoc.userId,
    deviceId: subDoc.deviceId,
    title: payload.title
  });
  return { statusCode: 201, mode: "offline-fallback" };
}

/**
 * Send a Web Push payload to all active registered devices for a user.
 */
export async function sendWebPushToUser(userId, rawNotification) {
  const subs = await PushSubscription.find({ userId, active: true }).lean();
  const payload = buildPushPayload(rawNotification);

  if (!subs.length) {
    return {
      delivered: 0,
      failed: 0,
      skippedReason: "no_subscriptions",
      payload
    };
  }

  let delivered = 0;
  let failed = 0;
  let lastError = null;

  for (const sub of subs) {
    try {
      await deliverSinglePush(sub, payload);
      delivered += 1;
      await PushSubscription.updateOne(
        { subscriptionId: sub.subscriptionId },
        { $set: { lastSuccessAt: new Date(), failureCount: 0 } }
      );
    } catch (err) {
      failed += 1;
      lastError = err;
      const statusCode = err?.statusCode || err?.status || 0;
      if (statusCode === 404 || statusCode === 410) {
        await PushSubscription.updateOne(
          { subscriptionId: sub.subscriptionId },
          { $set: { active: false }, $inc: { failureCount: 1 } }
        );
      } else {
        await PushSubscription.updateOne(
          { subscriptionId: sub.subscriptionId },
          { $inc: { failureCount: 1 } }
        );
      }
    }
  }

  if (delivered === 0 && failed > 0 && lastError) {
    throw lastError;
  }

  return { delivered, failed, payload };
}
