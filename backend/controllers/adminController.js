import User from "../models/User.js";
import News from "../models/News.js";
import Publisher from "../models/Publisher.js";
import Comment from "../models/Comment.js";
import Interaction from "../models/Interaction.js";
import LlmCache from "../models/LlmCache.js";
import { exportBackupSnapshot } from "../scripts/backup.js";
import { llmClient } from "../services/llm/llmClient.js";
import { getDailyUsageSummary } from "../services/llm/quotaService.js";
import { runLiveRecsysEvaluation } from "../services/evaluationService.js";
import {
  exportAuditLogsCsv,
  queryAuditLogs,
  recordAuditEvent
} from "../services/auditService.js";
import {
  exportAdminAnalyticsCsv,
  getActiveUsersMetrics,
  getEngagementFunnel,
  getFullAdminAnalytics,
  getRetentionCohorts,
  getSegmentsAndSessions,
  getTopContentMetrics
} from "../services/adminAnalyticsService.js";
import { getPublisherQualityDashboard } from "../services/rssService.js";
import {
  deleteFeatureFlag,
  listFeatureFlags,
  upsertFeatureFlag
} from "../services/featureFlagService.js";
import { sendWeeklyAdminReport } from "../services/reportService.js";
import {
  listTakenDownArticles,
  restoreTakenDownArticle,
  takedownArticle
} from "../services/takedownService.js";
import { cacheService } from "../services/cacheService.js";
import { getEventBusStatus } from "../services/eventBus.js";
import { getQueuesStatus, retryDeadLetterQueue } from "../services/queueService.js";
import { metrics } from "../utils/metrics.js";
import { isValidId, parsePositiveInt, sanitizeString } from "../middleware/validate.js";

function resolveActorInfo(req) {
  return {
    actorUserId: req.authUser?.userId || sanitizeString(req.query?.actorUserId || req.body?.actorUserId || "admin", 64),
    actorName: req.authUser?.name || "Admin",
    actorRole: req.authUser?.role || "admin"
  };
}

export async function getAdminOverview(req, res, next) {
  try {
    const from = sanitizeString(req.query?.from || "", 40);
    const to = sanitizeString(req.query?.to || "", 40);

    const [
      usersCount,
      newsCount,
      publishersCount,
      interactionsCount,
      reportedComments,
      pendingAppeals,
      flaggedNews,
      cacheEntriesCount,
      dailyQuotaSummary,
      recsysEvaluation,
      auditLogs,
      analytics,
      publisherQuality,
      featureFlags,
      takenDownNews,
      recentArticles,
      queuesStatus
    ] = await Promise.all([
      User.countDocuments(),
      News.countDocuments(),
      Publisher.countDocuments(),
      Interaction.countDocuments(),
      Comment.find({ $or: [{ reported: true }, { "moderation.autoHidden": true }] })
        .sort({ createdAt: -1 })
        .limit(40)
        .lean(),
      Comment.find({ "appeal.status": "pending" }).sort({ "appeal.submittedAt": -1 }).limit(30).lean(),
      News.find({ moderationStatus: "flagged" }).limit(30).lean(),
      LlmCache.countDocuments(),
      getDailyUsageSummary(),
      runLiveRecsysEvaluation({ k: 5 }).catch(() => null),
      queryAuditLogs({ limit: 40 }).catch(() => []),
      getFullAdminAnalytics({ from, to, weeks: 6, limit: 8 }).catch(() => null),
      getPublisherQualityDashboard().catch(() => []),
      listFeatureFlags().catch(() => []),
      listTakenDownArticles(30).catch(() => []),
      News.find({ "takedown.status": { $ne: "unpublished" } })
        .select("newsId title source category takedown publishedAt")
        .sort({ publishedAt: -1 })
        .limit(20)
        .lean(),
      getQueuesStatus().catch(() => null)
    ]);

    const users = await User.find()
      .select("userId name email role moderation experimentGroup gamification createdAt")
      .sort({ name: 1 })
      .lean();

    const llmCfg = llmClient.getConfig();

    return res.json({
      counts: { usersCount, newsCount, publishersCount, interactionsCount },
      users,
      reportedComments,
      pendingAppeals,
      flaggedNews,
      takenDownNews,
      recentArticles,
      publisherQuality,
      featureFlags,
      analytics,
      llmUsage: {
        provider: llmCfg.provider,
        model: llmCfg.model,
        cacheEntries: cacheEntriesCount,
        cacheTtlDays: llmCfg.cacheTtlDays,
        dailyQuota: dailyQuotaSummary
      },
      recsysEvaluation,
      auditLogs,
      scaling: {
        queues: queuesStatus,
        cache: cacheService.getStats(),
        eventBus: getEventBusStatus()
      },
      metrics: metrics.snapshot()
    });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Analytics Aggregation Suite (GET /api/v1/admin/analytics/*)
// ---------------------------------------------------------------------------

export async function getAdminAnalyticsOverviewHandler(req, res, next) {
  try {
    const from = sanitizeString(req.query?.from || "", 40);
    const to = sanitizeString(req.query?.to || "", 40);
    const weeks = parsePositiveInt(req.query?.weeks, 6, 2, 12);
    const limit = parsePositiveInt(req.query?.limit, 10, 1, 30);
    const data = await getFullAdminAnalytics({ from, to, weeks, limit });
    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

export async function getAdminActiveUsersHandler(req, res, next) {
  try {
    const data = await getActiveUsersMetrics({
      from: sanitizeString(req.query?.from || "", 40),
      to: sanitizeString(req.query?.to || "", 40)
    });
    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

export async function getAdminCohortsHandler(req, res, next) {
  try {
    const weeks = parsePositiveInt(req.query?.weeks, 6, 2, 12);
    const cohorts = await getRetentionCohorts({ weeks });
    return res.json({ weeks, cohorts });
  } catch (error) {
    return next(error);
  }
}

export async function getAdminTopContentHandler(req, res, next) {
  try {
    const data = await getTopContentMetrics({
      from: sanitizeString(req.query?.from || "", 40),
      to: sanitizeString(req.query?.to || "", 40),
      limit: parsePositiveInt(req.query?.limit, 10, 1, 30)
    });
    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

export async function getAdminSegmentsHandler(req, res, next) {
  try {
    const data = await getSegmentsAndSessions({
      from: sanitizeString(req.query?.from || "", 40),
      to: sanitizeString(req.query?.to || "", 40)
    });
    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

export async function getAdminFunnelHandler(req, res, next) {
  try {
    const data = await getEngagementFunnel({
      from: sanitizeString(req.query?.from || "", 40),
      to: sanitizeString(req.query?.to || "", 40)
    });
    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

export async function exportAdminAnalyticsCsvHandler(req, res, next) {
  try {
    const from = sanitizeString(req.query?.from || "", 40);
    const to = sanitizeString(req.query?.to || "", 40);
    const analytics = await getFullAdminAnalytics({ from, to, weeks: 6, limit: 20 });
    const csv = exportAdminAnalyticsCsv(analytics);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="ai-newshub-analytics.csv"');
    return res.send(csv);
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Automated Moderation Queue, Shadow-Ban & Appeals
// ---------------------------------------------------------------------------

export async function getModerationQueueHandler(_req, res, next) {
  try {
    const [flaggedComments, pendingAppeals, shadowBannedUsers] = await Promise.all([
      Comment.find({ $or: [{ reported: true }, { "moderation.autoHidden": true }, { status: "hidden" }] })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      Comment.find({ "appeal.status": "pending" })
        .sort({ "appeal.submittedAt": -1 })
        .limit(50)
        .lean(),
      User.find({ "moderation.shadowBanned": true })
        .select("userId name email role moderation")
        .lean()
    ]);

    return res.json({ flaggedComments, pendingAppeals, shadowBannedUsers });
  } catch (error) {
    return next(error);
  }
}

export async function toggleShadowBanHandler(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    const shadowBanned = Boolean(req.body?.shadowBanned);
    const reason = sanitizeString(req.body?.reason || "", 300);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });

    const { actorUserId } = resolveActorInfo(req);
    const updated = await User.findOneAndUpdate(
      { userId },
      {
        $set: {
          "moderation.shadowBanned": shadowBanned,
          "moderation.shadowBanReason": shadowBanned ? reason || "Repeated policy violations" : "",
          "moderation.shadowBannedAt": shadowBanned ? new Date() : null,
          "moderation.shadowBannedBy": shadowBanned ? actorUserId : ""
        }
      },
      { new: true }
    )
      .select("userId name email role moderation")
      .lean();

    if (!updated) return res.status(404).json({ message: "User not found" });

    await recordAuditEvent({
      req,
      action: shadowBanned ? "user_shadow_banned" : "user_shadow_ban_lifted",
      targetType: "user",
      targetId: userId,
      diff: { shadowBanned, reason }
    });

    return res.json(updated);
  } catch (error) {
    return next(error);
  }
}

export async function resolveAppealHandler(req, res, next) {
  try {
    const commentId = sanitizeString(req.params.commentId, 64);
    const decision = sanitizeString(req.body?.decision || "", 20).toLowerCase();
    const note = sanitizeString(req.body?.note || "", 500);
    if (!isValidId(commentId) || !["approve", "reject"].includes(decision)) {
      return res.status(400).json({ message: "Valid commentId and decision (approve/reject) required" });
    }

    const { actorUserId, actorName } = resolveActorInfo(req);
    const comment = await Comment.findOne({ commentId });
    if (!comment) return res.status(404).json({ message: "Comment not found" });

    comment.appeal = {
      ...(comment.appeal?.toObject ? comment.appeal.toObject() : comment.appeal || {}),
      status: decision === "approve" ? "approved" : "rejected",
      reviewedBy: actorUserId,
      reviewedByName: actorName,
      decisionNote: note,
      reviewedAt: new Date()
    };

    if (decision === "approve") {
      comment.status = "visible";
      comment.reported = false;
      comment.shadowBanned = false;
    } else {
      comment.status = "hidden";
    }
    await comment.save();

    await recordAuditEvent({
      req,
      action: "comment_appeal_resolved",
      targetType: "comment",
      targetId: commentId,
      diff: { decision, note, newStatus: comment.status }
    });

    return res.json({ resolved: true, commentId, decision, status: comment.status, appeal: comment.appeal });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Publisher Quality Dashboard & Auto-Disabled Feed Recovery
// ---------------------------------------------------------------------------

export async function getPublisherQualityHandler(_req, res, next) {
  try {
    const publishers = await getPublisherQualityDashboard();
    return res.json({ count: publishers.length, publishers });
  } catch (error) {
    return next(error);
  }
}

export async function reEnablePublisherFeedHandler(req, res, next) {
  try {
    const publisherId = sanitizeString(req.params.publisherId, 64);
    if (!isValidId(publisherId)) return res.status(400).json({ message: "Valid publisherId required" });

    const updated = await Publisher.findOneAndUpdate(
      { publisherId },
      {
        $set: {
          active: true,
          "ingestionHealth.autoDisabled": false,
          "ingestionHealth.consecutiveFailures": 0,
          "ingestionHealth.lastError": ""
        }
      },
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ message: "Publisher not found" });

    await recordAuditEvent({
      req,
      action: "rss_feed_re_enabled",
      targetType: "publisher",
      targetId: publisherId
    });

    return res.json({ reEnabled: true, publisher: updated });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Feature Flags Admin CRUD
// ---------------------------------------------------------------------------

export async function listFlagsAdminHandler(_req, res, next) {
  try {
    const flags = await listFeatureFlags();
    return res.json({ count: flags.length, flags });
  } catch (error) {
    return next(error);
  }
}

export async function upsertFlagAdminHandler(req, res, next) {
  try {
    const key = sanitizeString(req.params.key || req.body?.key || "", 80).toLowerCase();
    if (!key || !/^[a-z0-9_-]{2,80}$/.test(key)) {
      return res.status(400).json({ message: "Valid feature flag key (alphanumeric, -, _) required" });
    }
    const { actorUserId } = resolveActorInfo(req);
    const saved = await upsertFeatureFlag({
      key,
      name: sanitizeString(req.body?.name || key, 120),
      description: sanitizeString(req.body?.description || "", 400),
      enabled: req.body?.enabled !== undefined ? Boolean(req.body.enabled) : true,
      rolloutPercentage: req.body?.rolloutPercentage ?? 100,
      targetRoles: Array.isArray(req.body?.targetRoles) ? req.body.targetRoles : [],
      updatedBy: actorUserId
    });

    await recordAuditEvent({
      req,
      action: "feature_flag_updated",
      targetType: "feature_flag",
      targetId: saved.key,
      diff: {
        enabled: saved.enabled,
        rolloutPercentage: saved.rolloutPercentage,
        targetRoles: saved.targetRoles
      }
    });

    return res.json(saved);
  } catch (error) {
    return next(error);
  }
}

export async function deleteFlagAdminHandler(req, res, next) {
  try {
    const key = sanitizeString(req.params.key || "", 80).toLowerCase();
    const deleted = await deleteFeatureFlag(key);
    if (!deleted) return res.status(404).json({ message: "Feature flag not found" });

    await recordAuditEvent({
      req,
      action: "feature_flag_deleted",
      targetType: "feature_flag",
      targetId: key
    });

    return res.json({ deleted: true, key });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Scheduled Weekly Admin Reports
// ---------------------------------------------------------------------------

export async function sendWeeklyReportHandler(req, res, next) {
  try {
    const baseUrl = req.get("host") ? `${req.protocol || "http"}://${req.get("host")}` : "http://localhost:5000";
    const result = await sendWeeklyAdminReport({ baseUrl, req });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Content Takedown Workflow & Restoration
// ---------------------------------------------------------------------------

export async function listTakedownsHandler(_req, res, next) {
  try {
    const items = await listTakenDownArticles(50);
    return res.json({ count: items.length, items });
  } catch (error) {
    return next(error);
  }
}

export async function takedownArticleHandler(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    const action = sanitizeString(req.body?.action || "unpublished", 20).toLowerCase();
    const reason = sanitizeString(req.body?.reason || "", 500);
    if (!isValidId(newsId)) return res.status(400).json({ message: "Valid newsId required" });
    if (!["unpublished", "flagged"].includes(action)) {
      return res.status(400).json({ message: "Action must be 'unpublished' or 'flagged'" });
    }
    if (reason.length < 3) {
      return res.status(400).json({ message: "Provide a takedown reason (at least 3 characters)" });
    }

    const { actorUserId, actorName } = resolveActorInfo(req);
    const result = await takedownArticle({
      newsId,
      action,
      reason,
      actorUserId,
      actorName,
      req
    });

    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function restoreTakedownHandler(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    if (!isValidId(newsId)) return res.status(400).json({ message: "Valid newsId required" });

    const { actorUserId, actorName } = resolveActorInfo(req);
    const result = await restoreTakenDownArticle({ newsId, actorUserId, actorName, req });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Existing Audit Logs, Evaluation, RBAC, Moderation & Backup Handlers
// ---------------------------------------------------------------------------

export async function getAuditLogsHandler(req, res, next) {
  try {
    const logs = await queryAuditLogs({
      action: sanitizeString(req.query?.action || "", 80),
      actorUserId: sanitizeString(req.query?.filterActorUserId || "", 64),
      targetType: sanitizeString(req.query?.targetType || "", 60),
      status: sanitizeString(req.query?.status || "", 20),
      limit: parsePositiveInt(req.query?.limit, 100, 1, 500)
    });
    return res.json({ count: logs.length, logs });
  } catch (error) {
    return next(error);
  }
}

export async function exportAuditLogsCsvHandler(req, res, next) {
  try {
    const logs = await queryAuditLogs({
      action: sanitizeString(req.query?.action || "", 80),
      actorUserId: sanitizeString(req.query?.filterActorUserId || "", 64),
      targetType: sanitizeString(req.query?.targetType || "", 60),
      status: sanitizeString(req.query?.status || "", 20),
      limit: 500
    });
    const csv = exportAuditLogsCsv(logs);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="ai-newshub-audit-logs.csv"');
    return res.send(csv);
  } catch (error) {
    return next(error);
  }
}

export async function getRecsysEvaluation(req, res, next) {
  try {
    const k = parsePositiveInt(req.query.k, 5, 1, 25);
    const report = await runLiveRecsysEvaluation({ k });
    return res.json(report);
  } catch (error) {
    return next(error);
  }
}

export async function updateUserRole(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    const role = sanitizeString(req.body?.role, 20);
    if (!isValidId(userId) || !["reader", "editor", "admin"].includes(role)) {
      return res.status(400).json({ message: "Valid userId and role (reader/editor/admin) required" });
    }

    const before = await User.findOne({ userId }).select("role").lean();
    const updated = await User.findOneAndUpdate(
      { userId },
      { $set: { role } },
      { new: true }
    )
      .select("userId name email role")
      .lean();

    if (!updated) return res.status(404).json({ message: "User not found" });
    await recordAuditEvent({
      req,
      action: "role_change",
      targetType: "user",
      targetId: userId,
      diff: { beforeRole: before?.role || "reader", afterRole: role, to: role }
    });
    return res.json(updated);
  } catch (error) {
    return next(error);
  }
}

export async function moderateReport(req, res, next) {
  try {
    const targetType = sanitizeString(req.body?.targetType, 20);
    const targetId = sanitizeString(req.body?.targetId, 64);
    const decision = sanitizeString(req.body?.decision, 20);

    if (!isValidId(targetId) || !["approve", "hide", "remove"].includes(decision)) {
      return res.status(400).json({ message: "Invalid moderation request" });
    }

    if (targetType === "comment") {
      const status = decision === "approve" ? "visible" : "hidden";
      await Comment.updateOne(
        { commentId: targetId },
        { $set: { status, reported: decision === "approve" ? false : true } }
      );
      await recordAuditEvent({
        req,
        action: "comment_moderate",
        targetType: "comment",
        targetId,
        diff: { decision, status }
      });
      return res.json({ moderated: true, targetType, targetId, status });
    }

    const moderationStatus = decision === "approve" ? "approved" : "removed";
    await News.updateOne({ newsId: targetId }, { $set: { moderationStatus } });
    await recordAuditEvent({
      req,
      action: "news_moderate",
      targetType: "news",
      targetId,
      diff: { decision, moderationStatus }
    });
    return res.json({ moderated: true, targetType, targetId, moderationStatus });
  } catch (error) {
    return next(error);
  }
}

export async function runBackup(_req, res, next) {
  try {
    const result = await exportBackupSnapshot();
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function getQueuesStatusHandler(_req, res, next) {
  try {
    const queues = await getQueuesStatus();
    return res.json({
      ...queues,
      cache: cacheService.getStats(),
      eventBus: getEventBusStatus()
    });
  } catch (error) {
    return next(error);
  }
}

export async function retryQueueDlqHandler(req, res, next) {
  try {
    const queueName = sanitizeString(req.params.queueName || "", 60);
    const result = await retryDeadLetterQueue(queueName);
    await recordAuditEvent({
      req,
      action: "queue_dlq_retried",
      targetType: "queue",
      targetId: queueName,
      diff: { retried: result.retried }
    });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function invalidateCacheHandler(req, res, next) {
  try {
    const tags = Array.isArray(req.body?.tags) && req.body.tags.length
      ? req.body.tags.map(t => sanitizeString(t, 40)).filter(Boolean)
      : ["feeds", "trending", "digests", "translations", "search", "news"];
    const invalidated = await cacheService.invalidateTags(tags);
    await recordAuditEvent({
      req,
      action: "cache_invalidated",
      targetType: "cache",
      targetId: tags.join(","),
      diff: { invalidated }
    });
    return res.json({ invalidated, tags, cache: cacheService.getStats() });
  } catch (error) {
    return next(error);
  }
}
