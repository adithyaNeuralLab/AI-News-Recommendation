import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connectDB, disconnectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import { createApp } from "../app.js";
import User from "../models/User.js";
import PushSubscription from "../models/PushSubscription.js";
import NotificationDelivery from "../models/NotificationDelivery.js";
import {
  buildPushPayload,
  resetPushService
} from "../services/pushService.js";
import {
  getOutboxLog,
  resetMailService,
  sendBreakingAlertEmail,
  sendDigestEmail,
  sendPasswordResetEmail,
  sendVerificationEmail
} from "../services/mailService.js";
import {
  getTelegramOutbox,
  resetTelegramService
} from "../services/telegramService.js";
import {
  dispatchNotification,
  getRetryQueueSnapshot,
  isWithinQuietHours,
  processRetryQueue,
  resetDispatcherState,
  setChannelSenderOverride,
  signUnsubscribeToken,
  verifyUnsubscribeToken
} from "../services/notificationDispatcher.js";
import {
  resetEmbeddingProvider,
  setLocalPipelineLoader
} from "../services/embeddingService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/news_recommendation_test_notifications";

// ---------------------------------------------------------------------------
// Pure Unit Tests (no MongoDB required)
// ---------------------------------------------------------------------------

test("Push payload builder produces a valid Service Worker notification shape", () => {
  const payload = buildPushPayload({
    title: "Breaking: ISRO Solar Mission Reaches Orbit",
    body: "Telemetry confirmed nominal insertion at 10:15 IST.",
    category: "breaking",
    newsId: "N105",
    notificationId: "NOTIF999"
  });

  assert.equal(payload.title, "Breaking: ISRO Solar Mission Reaches Orbit");
  assert.equal(payload.body, "Telemetry confirmed nominal insertion at 10:15 IST.");
  assert.equal(payload.icon, "/favicon.ico");
  assert.equal(payload.badge, "/favicon.ico");
  assert.equal(payload.tag, "newshub-breaking-N105");
  assert.equal(payload.renotify, true);
  assert.equal(typeof payload.timestamp, "number");
  assert.deepEqual(payload.data, {
    url: "/?newsId=N105",
    newsId: "N105",
    notificationId: "NOTIF999",
    category: "breaking"
  });
});

test("Quiet hours logic handles overnight wrap-around, same-day windows, and timezones accurately", () => {
  // Disabled quiet hours never block
  assert.equal(
    isWithinQuietHours({ enabled: false, startHour: 22, endHour: 7, timezone: "Asia/Kolkata" }, new Date("2026-12-20T18:30:00Z")),
    false
  );

  // Overnight window 22:00 -> 07:00 in Asia/Kolkata (UTC+5:30):
  // 18:00 UTC = 23:30 IST -> inside quiet hours
  assert.equal(
    isWithinQuietHours({ enabled: true, startHour: 22, endHour: 7, timezone: "Asia/Kolkata" }, new Date("2026-12-20T18:00:00Z")),
    true
  );
  // 00:00 UTC = 05:30 IST -> inside quiet hours
  assert.equal(
    isWithinQuietHours({ enabled: true, startHour: 22, endHour: 7, timezone: "Asia/Kolkata" }, new Date("2026-12-20T00:00:00Z")),
    true
  );
  // 06:00 UTC = 11:30 IST -> outside quiet hours
  assert.equal(
    isWithinQuietHours({ enabled: true, startHour: 22, endHour: 7, timezone: "Asia/Kolkata" }, new Date("2026-12-20T06:00:00Z")),
    false
  );

  // Same-day window 13:00 -> 17:00 UTC:
  assert.equal(
    isWithinQuietHours({ enabled: true, startHour: 13, endHour: 17, timezone: "UTC" }, new Date("2026-12-20T14:30:00Z")),
    true
  );
  assert.equal(
    isWithinQuietHours({ enabled: true, startHour: 13, endHour: 17, timezone: "UTC" }, new Date("2026-12-20T18:00:00Z")),
    false
  );
});

test("Signed unsubscribe tokens validate intact tokens and reject tampered or expired tokens", () => {
  const nowMs = Date.UTC(2026, 11, 20, 10, 0, 0);
  const token = signUnsubscribeToken({
    userId: "U101",
    channel: "email",
    category: "digest",
    ttlSeconds: 3600,
    nowMs
  });

  const valid = verifyUnsubscribeToken(token, nowMs + 60_000);
  assert.equal(valid.valid, true);
  assert.equal(valid.userId, "U101");
  assert.equal(valid.channel, "email");
  assert.equal(valid.category, "digest");

  // Tampered signature must fail
  const [body, sig] = token.split(".");
  const flip = sig.endsWith("A") ? "B" : "A";
  const tamperedSig = `${body}.${sig.slice(0, -1)}${flip}`;
  const tamperedRes = verifyUnsubscribeToken(tamperedSig, nowMs + 60_000);
  assert.equal(tamperedRes.valid, false);
  assert.equal(tamperedRes.reason, "invalid_signature");

  // Expired token must fail
  const expiredRes = verifyUnsubscribeToken(token, nowMs + 4000_000);
  assert.equal(expiredRes.valid, false);
  assert.equal(expiredRes.reason, "expired");

  // Malformed token must fail
  const malformedRes = verifyUnsubscribeToken("not-a-signed-token", nowMs);
  assert.equal(malformedRes.valid, false);
  assert.equal(malformedRes.reason, "malformed_token");
});

test("Notification dispatcher deduplicates repeated stories and retries failed deliveries", async () => {
  resetDispatcherState();

  const mockUser = {
    userId: "U-UNIT-1",
    name: "Unit Reader",
    email: "unit@example.com",
    preferences: {
      notifications: {
        channels: {
          inApp: { breaking: true, digest: true, replies: true, followed: true },
          push: { breaking: true, digest: false, replies: false, followed: false },
          email: { breaking: false, digest: false, replies: false, followed: false },
          telegram: { breaking: false, digest: false, replies: false, followed: false }
        },
        quietHours: { enabled: false, startHour: 22, endHour: 7, timezone: "UTC" },
        maxPerDay: 10
      }
    }
  };

  let inAppCalls = 0;
  let pushAttempts = 0;

  setChannelSenderOverride("inApp", async () => {
    inAppCalls += 1;
    return { delivered: true };
  });
  setChannelSenderOverride("push", async () => {
    pushAttempts += 1;
    if (pushAttempts === 1) {
      throw new Error("Transient push gateway timeout");
    }
    return { delivered: 1 };
  });

  try {
    // 1st dispatch: inApp succeeds, push fails transiently and enters retry queue
    const first = await dispatchNotification({
      userId: mockUser.userId,
      user: mockUser,
      category: "breaking",
      storyKey: "STORY-DEDUPE-1",
      title: "Grid Battery Breakthrough",
      message: "Sodium-ion storage cuts costs.",
      channels: ["inApp", "push"],
      maxAttempts: 3
    });

    const firstInApp = first.results.find(r => r.channel === "inApp");
    const firstPush = first.results.find(r => r.channel === "push");
    assert.equal(firstInApp.status, "sent");
    assert.equal(firstPush.status, "retrying");
    assert.equal(getRetryQueueSnapshot().length, 1);

    // Retry queue succeeds on 2nd attempt
    const retryRes = await processRetryQueue({ forceNow: true });
    assert.equal(retryRes.processedCount, 1);
    assert.equal(retryRes.processed[0].status, "sent");
    assert.equal(retryRes.processed[0].attempts, 2);
    assert.equal(retryRes.remainingInQueue, 0);

    // 2nd dispatch of the exact same story to the same user must be deduped on both channels
    const second = await dispatchNotification({
      userId: mockUser.userId,
      user: mockUser,
      category: "breaking",
      storyKey: "STORY-DEDUPE-1",
      title: "Grid Battery Breakthrough",
      message: "Sodium-ion storage cuts costs.",
      channels: ["inApp", "push"]
    });

    assert.equal(second.results.find(r => r.channel === "inApp").status, "deduped");
    assert.equal(second.results.find(r => r.channel === "push").status, "deduped");
    assert.equal(inAppCalls, 1, "Same story must never be sent twice to same user");
    assert.equal(pushAttempts, 2, "Push should not re-send after retry already succeeded");
  } finally {
    resetDispatcherState();
  }
});

test("Email service renders HTML + plain-text templates and falls back to console outbox in dev", async () => {
  resetMailService();
  const user = { userId: "U101", name: "Adithya <Admin>", email: "adithya@example.com" };

  const vRes = await sendVerificationEmail({ user, token: "verify-tok-123" });
  const rRes = await sendPasswordResetEmail({ user, token: "reset-tok-456" });
  const dRes = await sendDigestEmail({
    user,
    digest: {
      period: "morning",
      greeting: "Good morning!",
      estimatedMinutes: 4,
      items: [{ title: "Solar Storage Milestone", source: "Science Daily", category: "Science", summaryShort: "Grid costs fall 35%.", readingTimeMinutes: 2 }]
    },
    unsubscribeUrl: "http://localhost:5000/api/v1/notifications/unsubscribe?token=abc"
  });
  const bRes = await sendBreakingAlertEmail({
    user,
    title: "Breaking Transit Update",
    message: "New corridor opens today.",
    unsubscribeUrl: "http://localhost:5000/api/v1/notifications/unsubscribe?token=xyz"
  });

  assert.equal(vRes.mode, "console");
  assert.equal(rRes.mode, "console");
  assert.equal(dRes.mode, "console");
  assert.equal(bRes.mode, "console");

  const outbox = getOutboxLog();
  assert.equal(outbox.length, 4);
  assert.ok(outbox[0].html.includes("Adithya &lt;Admin&gt;"), "HTML template must escape user name");
  assert.ok(outbox[0].text.includes("verify-tok-123"), "Plain-text template must include token");
  assert.ok(outbox[2].html.includes("Solar Storage Milestone"));
  assert.ok(outbox[2].headers["List-Unsubscribe"].includes("/notifications/unsubscribe?token=abc"));
  assert.ok(outbox[3].text.includes("Breaking Transit Update"));
});

// ---------------------------------------------------------------------------
// Integration Tests (Express + MongoDB)
// ---------------------------------------------------------------------------

describe("Multi-Channel Notifications Integration Suite", () => {
  let server;
  let baseUrl;

  before(async () => {
    resetEmbeddingProvider();
    resetMailService();
    resetPushService();
    resetTelegramService();
    resetDispatcherState();

    setLocalPipelineLoader(async () => {
      throw new Error("Offline deterministic embedding mode for test suite");
    });

    await connectDB(TEST_DB_URI);
    await resetAndSeed();

    const app = createApp({ frontendDir, nodeEnv: "test", clientUrl: "http://127.0.0.1", enableRateLimit: false });
    server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    resetEmbeddingProvider();
    resetMailService();
    resetPushService();
    resetTelegramService();
    resetDispatcherState();
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    await disconnectDB();
  });

  test("Web Push subscribe, list, and unsubscribe store subscriptions per device", async () => {
    const vapidRes = await fetch(`${baseUrl}/api/v1/push/vapid-public-key`);
    assert.equal(vapidRes.status, 200);
    const vapid = await vapidRes.json();
    assert.equal(typeof vapid.configured, "boolean");

    const sub1 = await fetch(`${baseUrl}/api/v1/push/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: "U101",
        deviceId: "laptop-chrome",
        deviceLabel: "Linux Chrome",
        subscription: {
          endpoint: "https://push.example.test/device/laptop-1",
          keys: { p256dh: "key-p256dh-laptop", auth: "key-auth-laptop" }
        }
      })
    });
    assert.equal(sub1.status, 201);

    const sub2 = await fetch(`${baseUrl}/api/v1/push/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: "U101",
        deviceId: "phone-android",
        deviceLabel: "Android Chrome",
        subscription: {
          endpoint: "https://push.example.test/device/phone-1",
          keys: { p256dh: "key-p256dh-phone", auth: "key-auth-phone" }
        }
      })
    });
    assert.equal(sub2.status, 201);

    const listRes = await fetch(`${baseUrl}/api/v1/push/subscriptions/U101`);
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.subscriptions.length, 2);

    const unsubRes = await fetch(`${baseUrl}/api/v1/push/unsubscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: "U101",
        endpoint: "https://push.example.test/device/laptop-1"
      })
    });
    assert.equal(unsubRes.status, 200);
    const unsubBody = await unsubRes.json();
    assert.equal(unsubBody.unsubscribed, true);

    const remaining = await PushSubscription.countDocuments({ userId: "U101", active: true });
    assert.equal(remaining, 1);
  });

  test("Notification preferences matrix, maxPerDay cap, and signed one-click unsubscribe work end-to-end", async () => {
    const putRes = await fetch(`${baseUrl}/api/v1/notifications/U102/preferences`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channels: {
          inApp: { breaking: true, digest: true, replies: true, followed: true },
          push: { breaking: false, digest: false, replies: false, followed: false },
          email: { breaking: true, digest: true, replies: false, followed: false },
          telegram: { breaking: false, digest: false, replies: false, followed: false }
        },
        quietHours: { enabled: false, startHour: 22, endHour: 7, timezone: "Asia/Kolkata" },
        maxPerDay: 1
      })
    });
    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.equal(putData.preferences.maxPerDay, 1);
    assert.equal(putData.preferences.channels.email.breaking, true);

    // 1st external email dispatch succeeds; 2nd same-day email hits maxPerDay=1 cap
    await NotificationDelivery.deleteMany({ userId: "U102" });
    const d1 = await dispatchNotification({
      userId: "U102",
      category: "breaking",
      storyKey: "CAP-STORY-1",
      title: "First Alert",
      message: "Allowed under daily cap",
      channels: ["email"],
      baseUrl
    });
    assert.equal(d1.results[0].status, "sent");

    const d2 = await dispatchNotification({
      userId: "U102",
      category: "breaking",
      storyKey: "CAP-STORY-2",
      title: "Second Alert",
      message: "Should be capped",
      channels: ["email"],
      baseUrl
    });
    assert.equal(d2.results[0].status, "skipped_cap");

    // Signed one-click unsubscribe disables email/digest
    const unsubToken = signUnsubscribeToken({ userId: "U102", channel: "email", category: "digest" });
    const unsubRes = await fetch(`${baseUrl}/api/v1/notifications/unsubscribe?token=${encodeURIComponent(unsubToken)}`, {
      headers: { Accept: "application/json" }
    });
    assert.equal(unsubRes.status, 200);
    const unsubData = await unsubRes.json();
    assert.equal(unsubData.unsubscribed, true);
    assert.equal(unsubData.preferences.channels.email.digest, false);
    assert.equal(unsubData.preferences.channels.email.breaking, true);

    // Tampered token rejected with 400
    const badRes = await fetch(`${baseUrl}/api/v1/notifications/unsubscribe?token=invalid.sig`, {
      headers: { Accept: "application/json" }
    });
    assert.equal(badRes.status, 400);
  });

  test("In-app notification center supports unread filter, single read toggle, and mark-all-read", async () => {
    const testRes = await fetch(`${baseUrl}/api/v1/notifications/U103/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channels: ["inApp"], title: "Center Test Alert", bypassQuietHours: true })
    });
    assert.equal(testRes.status, 200);

    const unreadRes = await fetch(`${baseUrl}/api/v1/notifications/U103?unreadOnly=true`);
    assert.equal(unreadRes.status, 200);
    const unreadList = await unreadRes.json();
    assert.ok(unreadList.length >= 1);
    const targetId = unreadList[0].notificationId;

    const singleRead = await fetch(`${baseUrl}/api/v1/notifications/U103/${encodeURIComponent(targetId)}/read`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ read: true })
    });
    assert.equal(singleRead.status, 200);
    const singleBody = await singleRead.json();
    assert.equal(singleBody.isRead, true);

    const markAllRes = await fetch(`${baseUrl}/api/v1/notifications/U103/read`, { method: "PATCH" });
    assert.equal(markAllRes.status, 200);

    const afterAllRes = await fetch(`${baseUrl}/api/v1/notifications/U103?unreadOnly=true`);
    const afterAll = await afterAllRes.json();
    assert.equal(afterAll.length, 0);
  });

  test("Telegram webhook handles /start <token> link flow, /search <query>, /digest, and unlink", async () => {
    resetTelegramService();

    const tokenRes = await fetch(`${baseUrl}/api/v1/telegram/link-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "U101" })
    });
    assert.equal(tokenRes.status, 200);
    const { command } = await tokenRes.json();
    assert.ok(command.startsWith("/start "));

    // Link via webhook /start <token>
    const startRes = await fetch(`${baseUrl}/api/v1/telegram/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          chat: { id: 987654321, username: "adithya_tg" },
          from: { username: "adithya_tg" },
          text: command
        }
      })
    });
    assert.equal(startRes.status, 200);
    const startBody = await startRes.json();
    assert.equal(startBody.linked, true);
    assert.equal(startBody.userId, "U101");

    const linkedUser = await User.findOne({ userId: "U101" }).lean();
    assert.equal(linkedUser.preferences.notifications.telegram.chatId, "987654321");

    // /search <query>
    const searchRes = await fetch(`${baseUrl}/api/v1/telegram/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          chat: { id: 987654321 },
          text: "/search solar"
        }
      })
    });
    assert.equal(searchRes.status, 200);
    const searchBody = await searchRes.json();
    assert.equal(searchBody.command, "search");
    assert.ok(searchBody.count >= 1);

    // /digest
    const digestRes = await fetch(`${baseUrl}/api/v1/telegram/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          chat: { id: 987654321 },
          text: "/digest"
        }
      })
    });
    assert.equal(digestRes.status, 200);
    const digestBody = await digestRes.json();
    assert.equal(digestBody.command, "digest");
    assert.ok(digestBody.count >= 1);
    assert.ok(getTelegramOutbox().length >= 3);

    // Unlink
    const unlinkRes = await fetch(`${baseUrl}/api/v1/telegram/unlink/U101`, { method: "DELETE" });
    assert.equal(unlinkRes.status, 200);
    const unlinkedUser = await User.findOne({ userId: "U101" }).lean();
    assert.equal(unlinkedUser.preferences.notifications.telegram.chatId, "");
  });
});
