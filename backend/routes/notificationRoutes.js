import { Router } from "express";
import {
  createTelegramLinkTokenHandler,
  getNotificationPreferences,
  getNotifications,
  getTelegramStatus,
  getVapidPublicKeyHandler,
  listPushSubscriptionsHandler,
  markNotificationsRead,
  sendTestNotification,
  subscribePush,
  telegramWebhookHandler,
  toggleNotificationRead,
  triggerUserDigestNotification,
  unlinkTelegramHandler,
  unsubscribePush,
  unsubscribeWithToken,
  updateNotificationPreferences
} from "../controllers/notificationController.js";

const router = Router();

// Web Push (VAPID) per-device subscriptions
router.get("/push/vapid-public-key", getVapidPublicKeyHandler);
router.post("/push/subscribe", subscribePush);
router.post("/push/unsubscribe", unsubscribePush);
router.get("/push/subscriptions/:userId", listPushSubscriptionsHandler);

// Signed one-click unsubscribe (must be registered before /notifications/:userId)
router.get("/notifications/unsubscribe", unsubscribeWithToken);
router.post("/notifications/unsubscribe", unsubscribeWithToken);

// In-app Notification Center & multi-channel preferences
router.get("/notifications/:userId/preferences", getNotificationPreferences);
router.put("/notifications/:userId/preferences", updateNotificationPreferences);
router.post("/notifications/:userId/test", sendTestNotification);
router.post("/notifications/:userId/digest/send", triggerUserDigestNotification);
router.patch("/notifications/:userId/read", markNotificationsRead);
router.patch("/notifications/:userId/:notificationId/read", toggleNotificationRead);
router.get("/notifications/:userId", getNotifications);

// Telegram bot link flow & webhook
router.get("/telegram/status/:userId", getTelegramStatus);
router.post("/telegram/link-token", createTelegramLinkTokenHandler);
router.delete("/telegram/unlink/:userId", unlinkTelegramHandler);
router.post("/telegram/webhook", telegramWebhookHandler);

export default router;
