import crypto from "crypto";
import Notification from "../models/Notification.js";
import { logger } from "../utils/logger.js";

const PUBSUB_CHANNEL = "ainewshub:sse:events";
const INSTANCE_ID = `inst_${process.pid}_${crypto.randomBytes(4).toString("hex")}`;

const clients = new Set();
let pubSubAdapter = null; // { mode, publish(channel, msg), close() }
let pubSubInitAttempted = false;

function broadcastLocal(eventName, payload) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients) {
    try {
      client.write(frame);
    } catch {
      clients.delete(client);
    }
  }
}

/**
 * Handle an inbound pub/sub message from another horizontal app instance.
 */
export function handlePubSubEnvelope(rawMessage) {
  try {
    const parsed = typeof rawMessage === "string" ? JSON.parse(rawMessage) : rawMessage;
    if (!parsed || !parsed.eventName) return false;
    // Ignore our own echo to avoid double-delivery on the publishing instance
    if (parsed.sourceInstanceId === INSTANCE_ID) return false;
    broadcastLocal(parsed.eventName, parsed.payload || {});
    return true;
  } catch {
    return false;
  }
}

/**
 * Inject a custom pub/sub adapter (useful for unit tests or alternative brokers).
 */
export function setEventBusPubSubAdapter(adapter) {
  pubSubAdapter = adapter || null;
  pubSubInitAttempted = Boolean(adapter);
}

/**
 * Initialize optional Redis Pub/Sub adapter when REDIS_URL is configured.
 * Gracefully falls back to single-instance local broadcast when absent.
 */
export async function initEventBusPubSub() {
  if (pubSubAdapter || pubSubInitAttempted) return pubSubAdapter;
  const redisUrl = (process.env.REDIS_URL || "").trim();
  if (!redisUrl) return null;

  pubSubInitAttempted = true;
  try {
    const mod = await import("ioredis");
    const RedisCtor = mod.default || mod.Redis || mod;
    const pub = new RedisCtor(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
    const sub = new RedisCtor(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
    pub.on?.("error", err => logger.warn("redis_pubsub_pub_error", { error: err.message }));
    sub.on?.("error", err => logger.warn("redis_pubsub_sub_error", { error: err.message }));

    await Promise.all([pub.connect?.(), sub.connect?.()]);
    await sub.subscribe(PUBSUB_CHANNEL);
    sub.on("message", (channel, message) => {
      if (channel === PUBSUB_CHANNEL) {
        handlePubSubEnvelope(message);
      }
    });

    pubSubAdapter = {
      mode: "redis-pubsub",
      publish: (channel, msg) => pub.publish(channel, msg),
      close: async () => {
        await Promise.allSettled([pub.quit?.(), sub.quit?.()]);
      }
    };
    logger.info("sse_redis_pubsub_connected", { channel: PUBSUB_CHANNEL, instanceId: INSTANCE_ID });
    return pubSubAdapter;
  } catch (err) {
    logger.warn("sse_redis_pubsub_unavailable_using_local", { error: err.message });
    return null;
  }
}

export async function shutdownEventBusPubSub() {
  if (pubSubAdapter?.close) {
    await pubSubAdapter.close().catch(() => {});
  }
  pubSubAdapter = null;
  pubSubInitAttempted = false;
}

export function getEventBusStatus() {
  return {
    mode: pubSubAdapter?.mode || "local",
    instanceId: INSTANCE_ID,
    connectedClients: clients.size,
    channel: PUBSUB_CHANNEL
  };
}

/**
 * Register an SSE response stream for real-time breaking news and system events.
 */
export function registerSseClient(req, res) {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  res.write(
    `event: connected\ndata: ${JSON.stringify({
      ok: true,
      instanceId: INSTANCE_ID,
      mode: pubSubAdapter?.mode || "local",
      timestamp: new Date().toISOString()
    })}\n\n`
  );
  clients.add(res);

  const heartbeat = setInterval(() => {
    res.write(`: heartbeat\n\n`);
  }, 25000);
  heartbeat.unref?.();

  req.on("close", () => {
    clearInterval(heartbeat);
    clients.delete(res);
  });
}

/**
 * Broadcast an event payload to all connected SSE listeners locally AND across
 * horizontal replicas via Redis Pub/Sub when enabled.
 */
export function broadcastEvent(eventName, payload) {
  broadcastLocal(eventName, payload);

  if (pubSubAdapter?.publish) {
    const envelope = JSON.stringify({
      sourceInstanceId: INSTANCE_ID,
      eventName,
      payload,
      publishedAt: new Date().toISOString()
    });
    Promise.resolve(pubSubAdapter.publish(PUBSUB_CHANNEL, envelope)).catch(err => {
      logger.warn("sse_pubsub_publish_failed", { error: err.message });
    });
  }
}

/**
 * Persist a notification in MongoDB and broadcast it in real time.
 */
export async function emitNotification({ userId = "*", type = "system", title, message, newsId = "" }) {
  const notification = await Notification.create({
    notificationId: `NTF${Date.now()}${Math.floor(Math.random() * 1000)}`,
    userId,
    type,
    title,
    message,
    newsId
  });

  broadcastEvent(type === "breaking" ? "breaking_news" : "notification", {
    notificationId: notification.notificationId,
    userId,
    type,
    title,
    message,
    newsId,
    createdAt: notification.createdAt
  });

  return notification;
}
