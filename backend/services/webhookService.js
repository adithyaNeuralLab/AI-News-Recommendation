import crypto from "crypto";
import Webhook, { WEBHOOK_EVENTS } from "../models/Webhook.js";
import WebhookDelivery from "../models/WebhookDelivery.js";
import { logger } from "../utils/logger.js";

const SSRF_BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /^0\.0\.0\.0$/,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^169\.254\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^::1$/,
  /^\[?::1\]?$/,
  /^\[?::ffff:127\./i,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd[0-9a-f]{2}:/i,
  /\.local$/i,
  /\.internal$/i,
  /\.localhost$/i
];

let customWebhookFetchImpl = null;

export function setWebhookFetchImpl(fn) {
  customWebhookFetchImpl = typeof fn === "function" ? fn : null;
}

export function resetWebhookService() {
  customWebhookFetchImpl = null;
}

/**
 * Validate webhook destination URL with strict HTTPS-only & SSRF protection.
 */
export function validateWebhookUrl(rawUrl, { allowHttp = false } = {}) {
  const str = String(rawUrl || "").trim();
  if (!str || str.length > 500) {
    return { valid: false, reason: "Webhook URL is required and must be <= 500 characters" };
  }

  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    return { valid: false, reason: "Invalid webhook URL format" };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: "Credentials in webhook URLs are not allowed" };
  }

  if (parsed.protocol !== "https:" && !(allowHttp && parsed.protocol === "http:")) {
    return { valid: false, reason: "Webhook destination URL must use HTTPS" };
  }

  const host = String(parsed.hostname || "").toLowerCase();
  if (!host || SSRF_BLOCKED_HOST_PATTERNS.some(rx => rx.test(host))) {
    return { valid: false, reason: "Webhook URL blocked by SSRF policy (private/loopback/internal host)" };
  }

  // Block decimal/octal obfuscated IPv4 literals (e.g. http://2130706433)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return { valid: false, reason: "Numeric IP literals are blocked by SSRF policy" };
  }

  return { valid: true, url: parsed.toString(), hostname: host };
}

/**
 * Sign a raw JSON webhook payload with HMAC-SHA256: `t=<unixSec>,v1=<hex>`.
 */
export function signWebhookPayload(rawBody, secret, timestampSec = Math.floor(Date.now() / 1000)) {
  const ts = Math.floor(Number(timestampSec) || Math.floor(Date.now() / 1000));
  const payload = typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody);
  const sig = crypto
    .createHmac("sha256", String(secret || ""))
    .update(`${ts}.${payload}`)
    .digest("hex");
  return `t=${ts},v1=${sig}`;
}

/**
 * Verify an incoming `X-AINewsHub-Signature` header using constant-time comparison
 * and replay-window tolerance (default +/- 300s).
 */
export function verifyWebhookSignature(
  rawBody,
  signatureHeader,
  secret,
  { toleranceSeconds = 300, nowSec = Math.floor(Date.now() / 1000) } = {}
) {
  const header = String(signatureHeader || "").trim();
  if (!header || !secret) return { valid: false, reason: "missing_signature_or_secret" };

  const parts = {};
  for (const seg of header.split(",")) {
    const [k, v] = seg.split("=").map(s => s.trim());
    if (k && v) parts[k] = v;
  }

  const ts = Number.parseInt(parts.t || "", 10);
  const providedSig = parts.v1 || "";
  if (!Number.isFinite(ts) || !/^[a-f0-9]{64}$/i.test(providedSig)) {
    return { valid: false, reason: "malformed_signature_header" };
  }

  if (Math.abs(nowSec - ts) > toleranceSeconds) {
    return { valid: false, reason: "timestamp_out_of_tolerance" };
  }

  const payload = typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody);
  const expectedSig = crypto
    .createHmac("sha256", String(secret))
    .update(`${ts}.${payload}`)
    .digest("hex");

  const a = Buffer.from(providedSig.toLowerCase(), "utf8");
  const b = Buffer.from(expectedSig.toLowerCase(), "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: "signature_mismatch" };
  }

  return { valid: true, timestamp: ts };
}

export async function registerWebhook({ userId, name, url, events = ["article.breaking"] }) {
  const check = validateWebhookUrl(url);
  if (!check.valid) {
    const err = new Error(check.reason);
    err.status = 400;
    throw err;
  }

  const cleanEvents = Array.from(
    new Set((Array.isArray(events) ? events : []).filter(e => WEBHOOK_EVENTS.includes(e)))
  );
  if (cleanEvents.length === 0) cleanEvents.push("article.breaking");

  const secret = `whsec_${crypto.randomBytes(24).toString("hex")}`;
  const created = await Webhook.create({
    webhookId: `WHK${Date.now()}${Math.floor(Math.random() * 1000)}`,
    userId,
    name: String(name || "Webhook Endpoint").trim().slice(0, 100),
    url: check.url,
    events: cleanEvents,
    secret,
    active: true
  });

  return {
    webhookId: created.webhookId,
    userId: created.userId,
    name: created.name,
    url: created.url,
    events: created.events,
    active: created.active,
    secret,
    createdAt: created.createdAt
  };
}

export async function listUserWebhooks(userId) {
  return Webhook.find({ userId })
    .select("webhookId userId name url events active lastDeliveredAt consecutiveFailures createdAt")
    .sort({ createdAt: -1 })
    .lean();
}

export async function deleteWebhook({ userId, webhookId }) {
  return Webhook.findOneAndDelete({ userId, webhookId }).lean();
}

export async function listWebhookDeliveries({ webhookId, userId, limit = 30 }) {
  const filter = { webhookId };
  if (userId) filter.userId = userId;
  return WebhookDelivery.find(filter)
    .sort({ createdAt: -1 })
    .limit(Math.max(1, Math.min(100, Number(limit) || 30)))
    .lean();
}

/**
 * Deliver a signed webhook event with exponential-backoff retries and persistent delivery log.
 */
export async function deliverWebhookEvent(
  webhookDoc,
  event,
  payload,
  {
    maxAttempts = Number.parseInt(process.env.WEBHOOK_MAX_ATTEMPTS || "3", 10) || 3,
    backoffMs = 150,
    timeoutMs = Number.parseInt(process.env.WEBHOOK_TIMEOUT_MS || "5000", 10) || 5000
  } = {}
) {
  const urlCheck = validateWebhookUrl(webhookDoc.url);
  const deliveryId = `DLV${Date.now()}${Math.floor(Math.random() * 10000)}`;
  const envelope = {
    deliveryId,
    event,
    timestamp: new Date().toISOString(),
    data: payload
  };
  const rawBody = JSON.stringify(envelope);

  if (!urlCheck.valid) {
    return WebhookDelivery.create({
      deliveryId,
      webhookId: webhookDoc.webhookId,
      userId: webhookDoc.userId,
      event,
      url: webhookDoc.url,
      status: "failed",
      attempts: 0,
      error: urlCheck.reason,
      payloadPreview: rawBody.slice(0, 300)
    });
  }

  const fetcher = customWebhookFetchImpl || globalThis.fetch;
  const started = Date.now();
  let statusCode = 0;
  let lastError = "";
  let delivered = false;
  let attempts = 0;

  for (let attempt = 1; attempt <= Math.max(1, maxAttempts); attempt++) {
    attempts = attempt;
    const signature = signWebhookPayload(rawBody, webhookDoc.secret);
    try {
      const res = await fetcher(urlCheck.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "AI-NewsHub-Webhooks/3.13",
          "X-AINewsHub-Event": event,
          "X-AINewsHub-Delivery": deliveryId,
          "X-AINewsHub-Signature": signature
        },
        body: rawBody,
        signal: AbortSignal.timeout(timeoutMs)
      });
      statusCode = res.status || 0;
      if (res.ok) {
        delivered = true;
        break;
      }
      lastError = `HTTP ${statusCode}`;
    } catch (err) {
      lastError = String(err?.message || "Network error").slice(0, 300);
    }

    if (attempt < maxAttempts && backoffMs > 0) {
      await new Promise(r => setTimeout(r, backoffMs * Math.pow(2, attempt - 1)));
    }
  }

  const durationMs = Date.now() - started;
  const record = await WebhookDelivery.create({
    deliveryId,
    webhookId: webhookDoc.webhookId,
    userId: webhookDoc.userId,
    event,
    url: urlCheck.url,
    status: delivered ? "delivered" : "failed",
    statusCode,
    attempts,
    durationMs,
    error: delivered ? "" : lastError,
    payloadPreview: rawBody.slice(0, 300)
  });

  if (delivered) {
    await Webhook.updateOne(
      { webhookId: webhookDoc.webhookId },
      { $set: { lastDeliveredAt: new Date(), consecutiveFailures: 0 } }
    ).catch(() => {});
  } else {
    await Webhook.updateOne(
      { webhookId: webhookDoc.webhookId },
      { $inc: { consecutiveFailures: 1 } }
    ).catch(() => {});
  }

  return record.toObject();
}

export async function dispatchWebhookEvent(event, payload, opts = {}) {
  if (!WEBHOOK_EVENTS.includes(event)) return [];
  try {
    const hooks = await Webhook.find({ active: true, events: event }).lean();
    if (!hooks.length) return [];
    const results = [];
    for (const hook of hooks) {
      const res = await deliverWebhookEvent(hook, event, payload, opts);
      results.push(res);
    }
    return results;
  } catch (err) {
    logger.warn("webhook_dispatch_error", { event, error: err.message });
    return [];
  }
}
