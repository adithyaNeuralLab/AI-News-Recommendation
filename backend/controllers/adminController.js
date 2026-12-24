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
import { metrics } from "../utils/metrics.js";
import { isValidId, parsePositiveInt, sanitizeString } from "../middleware/validate.js";

export async function getAdminOverview(_req, res, next) {
  try {
    const [
      usersCount,
      newsCount,
      publishersCount,
      interactionsCount,
      reportedComments,
      flaggedNews,
      cacheEntriesCount,
      dailyQuotaSummary,
      recsysEvaluation,
      auditLogs
    ] = await Promise.all([
      User.countDocuments(),
      News.countDocuments(),
      Publisher.countDocuments(),
      Interaction.countDocuments(),
      Comment.find({ reported: true }).sort({ createdAt: -1 }).limit(30).lean(),
      News.find({ moderationStatus: "flagged" }).limit(30).lean(),
      LlmCache.countDocuments(),
      getDailyUsageSummary(),
      runLiveRecsysEvaluation({ k: 5 }).catch(() => null),
      queryAuditLogs({ limit: 40 }).catch(() => [])
    ]);

    const users = await User.find()
      .select("userId name email role experimentGroup gamification createdAt")
      .sort({ name: 1 })
      .lean();

    const llmCfg = llmClient.getConfig();

    return res.json({
      counts: { usersCount, newsCount, publishersCount, interactionsCount },
      users,
      reportedComments,
      flaggedNews,
      llmUsage: {
        provider: llmCfg.provider,
        model: llmCfg.model,
        cacheEntries: cacheEntriesCount,
        cacheTtlDays: llmCfg.cacheTtlDays,
        dailyQuota: dailyQuotaSummary
      },
      recsysEvaluation,
      auditLogs,
      metrics: metrics.snapshot()
    });
  } catch (error) {
    return next(error);
  }
}

export async function getAuditLogsHandler(req, res, next) {
  try {
    const logs = await queryAuditLogs({
      action: sanitizeString(req.query?.action || "", 80),
      actorUserId: sanitizeString(req.query?.actorUserId || "", 64),
      targetType: sanitizeString(req.query?.targetType || "", 60),
      status: sanitizeString(req.query?.status || "", 20),
      limit: parsePositiveInt(req.query?.limit, 100, 1, 500)
    });
    return res.json(logs);
  } catch (error) {
    return next(error);
  }
}

export async function exportAuditLogsCsvHandler(req, res, next) {
  try {
    const logs = await queryAuditLogs({
      action: sanitizeString(req.query?.action || "", 80),
      actorUserId: sanitizeString(req.query?.actorUserId || "", 64),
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
      diff: { beforeRole: before?.role || "reader", afterRole: role }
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
    return res.json({ moderated: true, targetType: "news", targetId, moderationStatus });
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
