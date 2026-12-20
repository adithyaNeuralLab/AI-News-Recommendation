import crypto from "crypto";
import User from "../models/User.js";
import News from "../models/News.js";
import { loadConfig } from "../config/env.js";
import { generateUserDigest } from "./digestService.js";
import { hybridSearch } from "./searchService.js";
import { logger } from "../utils/logger.js";

let customTelegramFetchImpl = null;
const telegramOutbox = [];

export function setTelegramFetchImpl(fn) {
  customTelegramFetchImpl = typeof fn === "function" ? fn : null;
}

export function resetTelegramService() {
  customTelegramFetchImpl = null;
  telegramOutbox.length = 0;
}

export function getTelegramOutbox() {
  return [...telegramOutbox];
}

export function getTelegramConfig() {
  return {
    botToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
    webhookSecret: (process.env.TELEGRAM_WEBHOOK_SECRET || "").trim(),
    botUsername: (process.env.TELEGRAM_BOT_USERNAME || "AINewsHubBot").trim().replace(/^@/, "")
  };
}

function getSigningSecret() {
  return loadConfig().sessionSecret || "ai-newshub-telegram-secret";
}

function signPayload(dataObj) {
  const payloadB64 = Buffer.from(JSON.stringify(dataObj), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payloadB64)
    .digest("base64url");
  return `${payloadB64}.${sig}`;
}

function verifySignedPayload(token) {
  const raw = String(token || "").trim();
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expected = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payloadB64)
    .digest("base64url");

  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Generate a signed short-lived token used in `/start <token>` to link a Telegram chat to a user.
 */
export function createTelegramLinkToken(userId, ttlMinutes = 30) {
  const cfg = getTelegramConfig();
  const token = signPayload({
    kind: "tg-link",
    userId,
    exp: Date.now() + ttlMinutes * 60 * 1000
  });
  return {
    token,
    command: `/start ${token}`,
    deepLink: `https://t.me/${cfg.botUsername}?start=${encodeURIComponent(token)}`,
    expiresInMinutes: ttlMinutes,
    botConfigured: Boolean(cfg.botToken)
  };
}

export function verifyTelegramLinkToken(token) {
  const parsed = verifySignedPayload(token);
  if (!parsed || parsed.kind !== "tg-link" || !parsed.userId) return null;
  return parsed;
}

/**
 * Send a text message to a Telegram chat via Bot API, or record in offline console outbox when unconfigured.
 */
export async function sendTelegramMessage(chatId, text) {
  const targetChat = String(chatId || "").trim();
  if (!targetChat) throw new Error("Telegram chatId is required");

  const cfg = getTelegramConfig();
  const messageText = String(text || "").slice(0, 4000);

  if (!cfg.botToken && !customTelegramFetchImpl) {
    const entry = {
      chatId: targetChat,
      text: messageText,
      mode: "offline-fallback",
      sentAt: new Date().toISOString()
    };
    telegramOutbox.push(entry);
    if (telegramOutbox.length > 50) telegramOutbox.shift();
    logger.info("telegram_offline_fallback", { chatId: targetChat, preview: messageText.slice(0, 80) });
    return { ok: true, mode: "offline-fallback", chatId: targetChat };
  }

  const fetchImpl = customTelegramFetchImpl || globalThis.fetch;
  const endpoint = `https://api.telegram.org/bot${cfg.botToken || "mock"}/sendMessage`;
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: targetChat,
      text: messageText,
      disable_web_page_preview: true
    })
  });

  if (!response.ok) {
    const errText = await response.text?.().catch(() => "") || `HTTP ${response.status}`;
    throw new Error(`Telegram API failed (${response.status}): ${errText}`);
  }

  return { ok: true, mode: "telegram-api", chatId: targetChat };
}

export async function sendTelegramBreakingAlert(user, { title, message, articleUrl = "", unsubscribeUrl = "" }) {
  const chatId = user?.preferences?.notifications?.telegram?.chatId || "";
  if (!chatId) {
    return { ok: false, skippedReason: "telegram_not_linked" };
  }

  const lines = [
    `BREAKING ALERT: ${title}`,
    "",
    message || "",
    articleUrl ? `Read: ${articleUrl}` : "",
    unsubscribeUrl ? `Unsubscribe: ${unsubscribeUrl}` : ""
  ].filter(Boolean);

  return sendTelegramMessage(chatId, lines.join("\n"));
}

export async function sendTelegramDigest(user, digest, unsubscribeUrl = "") {
  const chatId = user?.preferences?.notifications?.telegram?.chatId || "";
  if (!chatId) {
    return { ok: false, skippedReason: "telegram_not_linked" };
  }

  const items = Array.isArray(digest?.items) ? digest.items.slice(0, 5) : [];
  const lines = [
    digest?.greeting || `AI NewsHub Digest for ${user.name}`,
    "",
    ...items.map((item, idx) => `${idx + 1}. ${item.title} (${item.source || "NewsHub"})\n   ${item.summaryShort || ""}`),
    "",
    unsubscribeUrl ? `Unsubscribe: ${unsubscribeUrl}` : ""
  ].filter(Boolean);

  return sendTelegramMessage(chatId, lines.join("\n"));
}

/**
 * Process an incoming Telegram Bot webhook update (/start <token>, /digest, /search <query>, /help).
 */
export async function handleTelegramUpdate(update = {}) {
  const msg = update?.message || update?.edited_message;
  if (!msg || !msg.chat?.id) {
    return { handled: false, reason: "no_message" };
  }

  const chatId = String(msg.chat.id);
  const username = String(msg.from?.username || msg.chat?.username || "").slice(0, 80);
  const text = String(msg.text || "").trim();

  // 1. /start <token> account link flow
  if (text.startsWith("/start")) {
    const arg = text.replace(/^\/start(@\S+)?\s*/i, "").trim();
    if (!arg) {
      const reply = "Welcome to AI NewsHub Bot! Open Notification Settings in AI NewsHub to generate your /start <token> link command. Commands: /digest, /search <query>.";
      await sendTelegramMessage(chatId, reply);
      return { handled: true, command: "start", linked: false, reply };
    }

    const verified = verifyTelegramLinkToken(arg);
    if (!verified) {
      const reply = "Invalid or expired link token. Please generate a fresh link command in AI NewsHub Notification Settings.";
      await sendTelegramMessage(chatId, reply);
      return { handled: true, command: "start", linked: false, reply };
    }

    const user = await User.findOneAndUpdate(
      { userId: verified.userId },
      {
        $set: {
          "preferences.notifications.telegram.chatId": chatId,
          "preferences.notifications.telegram.username": username,
          "preferences.notifications.telegram.linkedAt": new Date()
        }
      },
      { new: true }
    ).lean();

    if (!user) {
      const reply = "Account not found. Please check your AI NewsHub profile.";
      await sendTelegramMessage(chatId, reply);
      return { handled: true, command: "start", linked: false, reply };
    }

    const reply = `Linked! Hello ${user.name}, your Telegram chat is now connected to AI NewsHub (${user.userId}). Try /digest or /search <topic>.`;
    await sendTelegramMessage(chatId, reply);
    return { handled: true, command: "start", linked: true, userId: user.userId, chatId, reply };
  }

  // 2. /search <query>
  if (text.startsWith("/search")) {
    const query = text.replace(/^\/search(@\S+)?\s*/i, "").trim();
    if (query.length < 2) {
      const reply = "Usage: /search <topic> — example: /search solar batteries";
      await sendTelegramMessage(chatId, reply);
      return { handled: true, command: "search", count: 0, reply };
    }

    let results = [];
    try {
      const hybrid = await hybridSearch(query, { limit: 5 });
      results = Array.isArray(hybrid?.results) ? hybrid.results : [];
    } catch {
      results = await News.find({
        title: { $regex: query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" }
      })
        .sort({ publishedAt: -1 })
        .limit(5)
        .lean();
    }

    const reply = results.length
      ? [
          `Top results for "${query}":`,
          ...results.map((r, i) => `${i + 1}. ${r.title} (${r.source || "NewsHub"})${r.url && r.url !== "#" ? `\n   ${r.url}` : ""}`)
        ].join("\n")
      : `No articles matched "${query}". Try another topic!`;

    await sendTelegramMessage(chatId, reply);
    return { handled: true, command: "search", query, count: results.length, reply };
  }

  // 3. /digest
  if (text.startsWith("/digest")) {
    const user = await User.findOne({ "preferences.notifications.telegram.chatId": chatId }).lean();
    if (!user) {
      const reply = "Your Telegram chat is not linked yet. Generate a /start <token> command from AI NewsHub Notification Settings first.";
      await sendTelegramMessage(chatId, reply);
      return { handled: true, command: "digest", linked: false, reply };
    }

    const digest = await generateUserDigest(user.userId);
    const items = (digest?.items || []).slice(0, 5);
    const reply = items.length
      ? [
          digest.greeting,
          ...items.map((item, idx) => `${idx + 1}. ${item.title} — ${item.summaryShort}`)
        ].join("\n")
      : "No personalized digest stories available right now.";

    await sendTelegramMessage(chatId, reply);
    return { handled: true, command: "digest", userId: user.userId, count: items.length, reply };
  }

  // 4. Default /help
  const reply = "AI NewsHub Bot commands:\n/start <token> — Link your account\n/digest — Get your personalized AI daily briefing\n/search <query> — Semantic & keyword news search";
  await sendTelegramMessage(chatId, reply);
  return { handled: true, command: "help", reply };
}
