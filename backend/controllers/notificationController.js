import User from "../models/User.js";
import Notification from "../models/Notification.js";
import NotificationDelivery from "../models/NotificationDelivery.js";
import { isValidId, sanitizeString } from "../middleware/validate.js";
import { escapeTemplateHtml } from "../templates/index.js";
import {
  getVapidPublicKey,
  listUserSubscriptions,
  subscribeDevice,
  unsubscribeDevice
} from "../services/pushService.js";
import { getMailTransportStatus } from "../services/mailService.js";
import {
  createTelegramLinkToken,
  getTelegramConfig,
  handleTelegramUpdate
} from "../services/telegramService.js";
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  dispatchDigestForUser,
  dispatchNotification,
  normalizeNotificationPreferences,
  verifyUnsubscribeToken
} from "../services/notificationDispatcher.js";

function resolveRequestBaseUrl(req) {
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "http";
  const host = req.get("host");
  return host ? `${proto}://${host}` : "";
}

// ---------------------------------------------------------------------------
// Web Push Endpoints (/api/v1/push/...)
// ---------------------------------------------------------------------------

export async function getVapidPublicKeyHandler(_req, res) {
  return res.json(getVapidPublicKey());
}

export async function subscribePush(req, res, next) {
  try {
    const userId = req.authUser?.userId || sanitizeString(req.body?.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Valid userId is required" });
    }

    const user = await User.findOne({ userId }).select("userId").lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    const subscription = req.body?.subscription || {
      endpoint: req.body?.endpoint,
      keys: req.body?.keys
    };
    const deviceId = sanitizeString(req.body?.deviceId || "", 120);
    const deviceLabel = sanitizeString(req.body?.deviceLabel || "Web Browser", 120);
    const userAgent = sanitizeString(req.headers["user-agent"] || "", 300);

    const saved = await subscribeDevice({
      userId,
      subscription,
      deviceId,
      deviceLabel,
      userAgent
    });

    return res.status(201).json({
      subscribed: true,
      subscription: {
        subscriptionId: saved.subscriptionId,
        userId: saved.userId,
        deviceId: saved.deviceId,
        deviceLabel: saved.deviceLabel,
        endpoint: saved.endpoint,
        active: saved.active
      }
    });
  } catch (error) {
    if (error.message?.includes("required")) {
      return res.status(400).json({ message: error.message });
    }
    return next(error);
  }
}

export async function unsubscribePush(req, res, next) {
  try {
    const userId = req.authUser?.userId || sanitizeString(req.body?.userId, 64);
    const endpoint = sanitizeString(req.body?.endpoint || "", 2000);
    const deviceId = sanitizeString(req.body?.deviceId || "", 120);

    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Valid userId is required" });
    }
    if (!endpoint && !deviceId) {
      return res.status(400).json({ message: "endpoint or deviceId is required" });
    }

    const result = await unsubscribeDevice({ userId, endpoint, deviceId });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function listPushSubscriptionsHandler(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }
    const subscriptions = await listUserSubscriptions(userId);
    return res.json({ userId, subscriptions });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// In-App Notification Center & Preferences (/api/v1/notifications/...)
// ---------------------------------------------------------------------------

export async function getNotifications(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const unreadOnly = req.query?.unreadOnly === "true";
    const category = sanitizeString(req.query?.category || "", 32);
    const filter = { userId: { $in: [userId, "*"] } };
    if (category && category !== "all") {
      filter.$or = [{ category }, { type: category }];
    }

    const list = await Notification.find(filter)
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    let enriched = list.map(item => ({
      ...item,
      category: item.category || item.type || "system",
      isRead: (item.readBy || []).includes(userId)
    }));

    if (unreadOnly) {
      enriched = enriched.filter(item => !item.isRead);
    }

    return res.json(enriched);
  } catch (error) {
    return next(error);
  }
}

export async function markNotificationsRead(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    await Notification.updateMany(
      { userId: { $in: [userId, "*"] } },
      { $addToSet: { readBy: userId } }
    );
    return res.json({ markedRead: true });
  } catch (error) {
    return next(error);
  }
}

export async function toggleNotificationRead(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    const notificationId = sanitizeString(req.params.notificationId, 80);
    if (!isValidId(userId) || !isValidId(notificationId)) {
      return res.status(400).json({ message: "Valid userId and notificationId are required" });
    }

    const markAsRead = req.body?.read !== false;
    const update = markAsRead
      ? { $addToSet: { readBy: userId } }
      : { $pull: { readBy: userId } };

    const updated = await Notification.findOneAndUpdate(
      { notificationId, userId: { $in: [userId, "*"] } },
      update,
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ message: "Notification not found" });

    return res.json({
      notificationId: updated.notificationId,
      isRead: (updated.readBy || []).includes(userId)
    });
  } catch (error) {
    return next(error);
  }
}

export async function getNotificationPreferences(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const [user, subscriptions, recentDeliveries] = await Promise.all([
      User.findOne({ userId }).select("userId name email preferences").lean(),
      listUserSubscriptions(userId),
      NotificationDelivery.find({ userId })
        .sort({ createdAt: -1 })
        .limit(10)
        .select("deliveryId channel category status attempts createdAt sentAt")
        .lean()
    ]);

    if (!user) return res.status(404).json({ message: "User not found" });

    const preferences = normalizeNotificationPreferences({}, user.preferences?.notifications || {});
    const tgCfg = getTelegramConfig();

    return res.json({
      userId: user.userId,
      email: user.email,
      preferences,
      subscriptions,
      channelsStatus: {
        webPush: getVapidPublicKey(),
        email: getMailTransportStatus(),
        telegram: {
          botConfigured: Boolean(tgCfg.botToken),
          botUsername: tgCfg.botUsername,
          linked: Boolean(preferences.telegram.chatId),
          username: preferences.telegram.username || ""
        }
      },
      recentDeliveries
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateNotificationPreferences(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const user = await User.findOne({ userId });
    if (!user) return res.status(404).json({ message: "User not found" });

    const existing = user.preferences?.notifications || {};
    const normalized = normalizeNotificationPreferences(req.body || {}, existing);
    // Preserve Telegram chat binding unless explicitly unlinked via Telegram endpoint
    normalized.telegram = {
      chatId: existing?.telegram?.chatId || "",
      username: existing?.telegram?.username || "",
      linkedAt: existing?.telegram?.linkedAt || null
    };

    user.preferences = user.preferences || {};
    user.preferences.notifications = normalized;
    user.preferences.breakingAlerts = Boolean(
      normalized.channels.inApp.breaking ||
      normalized.channels.push.breaking ||
      normalized.channels.email.breaking ||
      normalized.channels.telegram.breaking
    );
    await user.save();

    return res.json({
      updated: true,
      userId: user.userId,
      preferences: normalized
    });
  } catch (error) {
    return next(error);
  }
}

export async function sendTestNotification(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const category = NOTIFICATION_CATEGORIES.includes(req.body?.category)
      ? req.body.category
      : "breaking";
    const channels = Array.isArray(req.body?.channels) && req.body.channels.length
      ? req.body.channels.filter(c => NOTIFICATION_CHANNELS.includes(c))
      : NOTIFICATION_CHANNELS;

    const result = await dispatchNotification({
      userId,
      category,
      storyKey: `test:${Date.now()}:${Math.floor(Math.random() * 1000)}`,
      title: sanitizeString(req.body?.title || "AI NewsHub Multi-Channel Test Alert", 140),
      message: sanitizeString(
        req.body?.message || "Your multi-channel notifications are active and configured correctly.",
        300
      ),
      channels,
      bypassQuietHours: Boolean(req.body?.bypassQuietHours),
      baseUrl: resolveRequestBaseUrl(req)
    });

    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function triggerUserDigestNotification(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const period = sanitizeString(req.body?.period || "", 16);
    const out = await dispatchDigestForUser(userId, period, {
      baseUrl: resolveRequestBaseUrl(req),
      bypassQuietHours: Boolean(req.body?.bypassQuietHours)
    });
    if (!out) return res.status(404).json({ message: "User not found" });

    return res.json({
      sent: true,
      period: out.digest.period,
      articleCount: out.digest.articleCount,
      dispatch: out.dispatch
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * One-click signed-token unsubscribe (supports both GET link click and RFC 8058 POST).
 */
export async function unsubscribeWithToken(req, res, next) {
  try {
    const token = sanitizeString(req.query?.token || req.body?.token || "", 600);
    const verification = verifyUnsubscribeToken(token);

    if (!verification.valid) {
      if ((req.headers.accept || "").includes("text/html")) {
        return res
          .status(400)
          .type("html")
          .send(`<!DOCTYPE html><html lang="en"><body style="font-family:sans-serif;padding:24px;"><h1>Invalid Unsubscribe Link</h1><p>Reason: ${escapeTemplateHtml(verification.reason)}</p></body></html>`);
      }
      return res.status(400).json({ unsubscribed: false, reason: verification.reason });
    }

    const user = await User.findOne({ userId: verification.userId });
    if (!user) {
      return res.status(404).json({ unsubscribed: false, reason: "user_not_found" });
    }

    const prefs = normalizeNotificationPreferences({}, user.preferences?.notifications || {});
    const targetChannels =
      verification.channel === "all"
        ? ["push", "email", "telegram"]
        : (NOTIFICATION_CHANNELS.includes(verification.channel) ? [verification.channel] : ["email"]);
    const targetCategories =
      verification.category === "all"
        ? NOTIFICATION_CATEGORIES
        : (NOTIFICATION_CATEGORIES.includes(verification.category) ? [verification.category] : NOTIFICATION_CATEGORIES);

    for (const ch of targetChannels) {
      for (const cat of targetCategories) {
        prefs.channels[ch][cat] = false;
      }
    }

    user.preferences = user.preferences || {};
    user.preferences.notifications = prefs;
    await user.save();

    if ((req.headers.accept || "").includes("text/html")) {
      return res.status(200).type("html").send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Unsubscribed — AI NewsHub</title></head>
<body style="font-family:sans-serif;padding:24px;max-width:560px;margin:0 auto;">
  <h1>You have been unsubscribed</h1>
  <p>Disabled <strong>${escapeTemplateHtml(targetCategories.join(", "))}</strong> notifications on <strong>${escapeTemplateHtml(targetChannels.join(", "))}</strong> for ${escapeTemplateHtml(user.name)}.</p>
  <p><a href="/">Return to AI NewsHub</a></p>
</body>
</html>`);
    }

    return res.json({
      unsubscribed: true,
      userId: user.userId,
      disabledChannels: targetChannels,
      disabledCategories: targetCategories,
      preferences: prefs
    });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Telegram Bot Endpoints (/api/v1/telegram/...)
// ---------------------------------------------------------------------------

export async function getTelegramStatus(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const user = await User.findOne({ userId }).select("userId preferences.notifications.telegram").lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    const cfg = getTelegramConfig();
    const tg = user.preferences?.notifications?.telegram || {};
    return res.json({
      userId,
      botConfigured: Boolean(cfg.botToken),
      botUsername: cfg.botUsername,
      linked: Boolean(tg.chatId),
      username: tg.username || "",
      linkedAt: tg.linkedAt || null
    });
  } catch (error) {
    return next(error);
  }
}

export async function createTelegramLinkTokenHandler(req, res, next) {
  try {
    const userId = req.authUser?.userId || sanitizeString(req.body?.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId is required" });

    const user = await User.findOne({ userId }).select("userId").lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    const linkData = createTelegramLinkToken(userId);
    return res.json(linkData);
  } catch (error) {
    return next(error);
  }
}

export async function unlinkTelegramHandler(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    await User.updateOne(
      { userId },
      {
        $set: {
          "preferences.notifications.telegram.chatId": "",
          "preferences.notifications.telegram.username": "",
          "preferences.notifications.telegram.linkedAt": null
        }
      }
    );
    return res.json({ unlinked: true, userId });
  } catch (error) {
    return next(error);
  }
}

export async function telegramWebhookHandler(req, res, next) {
  try {
    const cfg = getTelegramConfig();
    if (cfg.webhookSecret) {
      const provided = String(req.headers["x-telegram-bot-api-secret-token"] || "");
      if (provided !== cfg.webhookSecret) {
        return res.status(403).json({ message: "Invalid Telegram webhook secret" });
      }
    }

    const result = await handleTelegramUpdate(req.body || {});
    return res.json({ ok: true, ...result });
  } catch (error) {
    return next(error);
  }
}
