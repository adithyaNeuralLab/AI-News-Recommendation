import Notification from "../models/Notification.js";

const clients = new Set();

/**
 * Register an SSE response stream for real-time breaking news and system events.
 */
export function registerSseClient(req, res) {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, timestamp: new Date().toISOString() })}\n\n`);
  clients.add(res);

  const heartbeat = setInterval(() => {
    res.write(`: heartbeat\n\n`);
  }, 25000);

  req.on("close", () => {
    clearInterval(heartbeat);
    clients.delete(res);
  });
}

/**
 * Broadcast an event payload to all connected SSE listeners.
 */
export function broadcastEvent(eventName, payload) {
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
