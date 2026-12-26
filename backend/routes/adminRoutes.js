import { Router } from "express";
import {
  deleteFlagAdminHandler,
  exportAdminAnalyticsCsvHandler,
  exportAuditLogsCsvHandler,
  getAdminActiveUsersHandler,
  getAdminAnalyticsOverviewHandler,
  getAdminCohortsHandler,
  getAdminFunnelHandler,
  getAdminOverview,
  getAdminSegmentsHandler,
  getAdminTopContentHandler,
  getAuditLogsHandler,
  getModerationQueueHandler,
  getPublisherQualityHandler,
  getQueuesStatusHandler,
  getRecsysEvaluation,
  invalidateCacheHandler,
  listFlagsAdminHandler,
  listTakedownsHandler,
  moderateReport,
  reEnablePublisherFeedHandler,
  resolveAppealHandler,
  restoreTakedownHandler,
  retryQueueDlqHandler,
  runBackup,
  sendWeeklyReportHandler,
  takedownArticleHandler,
  toggleShadowBanHandler,
  updateUserRole,
  upsertFlagAdminHandler
} from "../controllers/adminController.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();

router.get("/overview", requireRole("admin", "editor"), getAdminOverview);
router.get("/evaluation", requireRole("admin", "editor"), getRecsysEvaluation);

// Analytics Aggregation Suite
router.get("/analytics/overview", requireRole("admin", "editor"), getAdminAnalyticsOverviewHandler);
router.get("/analytics/active-users", requireRole("admin", "editor"), getAdminActiveUsersHandler);
router.get("/analytics/cohorts", requireRole("admin", "editor"), getAdminCohortsHandler);
router.get("/analytics/top", requireRole("admin", "editor"), getAdminTopContentHandler);
router.get("/analytics/segments", requireRole("admin", "editor"), getAdminSegmentsHandler);
router.get("/analytics/funnel", requireRole("admin", "editor"), getAdminFunnelHandler);
router.get("/analytics/export", requireRole("admin", "editor"), exportAdminAnalyticsCsvHandler);

// Automated Moderation, Appeals & Shadow-Ban
router.get("/moderation/queue", requireRole("admin", "editor"), getModerationQueueHandler);
router.post("/moderation/appeals/:commentId", requireRole("admin", "editor"), resolveAppealHandler);
router.patch("/users/:userId/shadow-ban", requireRole("admin", "editor"), toggleShadowBanHandler);

// Publisher Quality & Auto-Disable Recovery
router.get("/publishers/quality", requireRole("admin", "editor"), getPublisherQualityHandler);
router.post("/publishers/:publisherId/re-enable", requireRole("admin", "editor"), reEnablePublisherFeedHandler);

// Feature Flags Admin CRUD
router.get("/flags", requireRole("admin", "editor"), listFlagsAdminHandler);
router.post("/flags", requireRole("admin"), upsertFlagAdminHandler);
router.patch("/flags/:key", requireRole("admin"), upsertFlagAdminHandler);
router.delete("/flags/:key", requireRole("admin"), deleteFlagAdminHandler);

// Scheduled Weekly Admin Reports
router.post("/reports/weekly/send", requireRole("admin"), sendWeeklyReportHandler);

// Content Takedown & Restoration Workflow
router.get("/takedowns", requireRole("admin", "editor"), listTakedownsHandler);
router.post("/takedown/:newsId", requireRole("admin", "editor"), takedownArticleHandler);
router.post("/takedown/:newsId/restore", requireRole("admin", "editor"), restoreTakedownHandler);

// Background Queues, Cache & Horizontal Scaling Ops
router.get("/queues", requireRole("admin", "editor"), getQueuesStatusHandler);
router.post("/queues/:queueName/retry-dlq", requireRole("admin"), retryQueueDlqHandler);
router.post("/cache/invalidate", requireRole("admin"), invalidateCacheHandler);

// Audit Logs & Ops
router.get("/audit-logs/export", requireRole("admin", "editor"), exportAuditLogsCsvHandler);
router.get("/audit-logs", requireRole("admin", "editor"), getAuditLogsHandler);
router.patch("/users/:userId/role", requireRole("admin"), updateUserRole);
router.post("/moderate", requireRole("admin", "editor"), moderateReport);
router.post("/backup", requireRole("admin"), runBackup);

export default router;
