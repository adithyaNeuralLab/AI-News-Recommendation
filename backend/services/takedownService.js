import News from "../models/News.js";
import Tombstone from "../models/Tombstone.js";
import Translation from "../models/Translation.js";
import LlmCache from "../models/LlmCache.js";
import { broadcastEvent } from "./eventBus.js";
import { recordAuditEvent } from "./auditService.js";
import { cacheService } from "./cacheService.js";

/**
 * Unpublish or flag an article with a reason, invalidate downstream caches,
 * persist a Tombstone for SW/offline vault sync, and broadcast SSE takedown.
 */
export async function takedownArticle({
  newsId,
  action = "unpublished",
  reason = "Editorial policy review",
  actorUserId = "",
  actorName = "Editor",
  req = null
}) {
  const cleanAction = action === "flagged" ? "flagged" : "unpublished";
  const article = await News.findOne({ newsId });
  if (!article) {
    const err = new Error("Article not found");
    err.status = 404;
    throw err;
  }

  const now = new Date();
  article.takedown = {
    status: cleanAction,
    reason: String(reason || "Editorial policy review").slice(0, 500),
    actorUserId: String(actorUserId || "").slice(0, 64),
    actorName: String(actorName || "Editor").slice(0, 120),
    takenDownAt: now,
    restoredAt: null
  };
  article.moderationStatus = cleanAction === "unpublished" ? "removed" : "flagged";
  await article.save();

  // Upsert Tombstone so Service Workers & offline vaults purge or flag the cached copy
  const tombstone = await Tombstone.findOneAndUpdate(
    { newsId },
    {
      $set: {
        newsId,
        title: article.title,
        action: cleanAction,
        reason: article.takedown.reason,
        actorUserId: article.takedown.actorUserId,
        actorName: article.takedown.actorName
      }
    },
    { upsert: true, new: true }
  ).lean();

  // Propagate cache invalidation (Redis/LRU tags + translations + LLM summaries)
  await Promise.all([
    cacheService.invalidateTags(["feeds", "trending", "digests", "search", "news", `news:${newsId}`]),
    Translation.deleteMany({ articleId: newsId }).catch(() => {}),
    LlmCache.deleteMany({ task: "summarize", promptHash: { $exists: true }, responseText: { $regex: newsId } }).catch(() => {})
  ]);

  // Real-time SSE propagation to connected browsers
  broadcastEvent("takedown", {
    newsId,
    title: article.title,
    action: cleanAction,
    reason: article.takedown.reason,
    updatedAt: tombstone.updatedAt || now.toISOString()
  });

  await recordAuditEvent({
    req,
    action: "content_takedown",
    actorUserId: article.takedown.actorUserId,
    actorName: article.takedown.actorName,
    targetType: "news",
    targetId: newsId,
    diff: { action: cleanAction, reason: article.takedown.reason }
  });

  return { article: article.toObject(), tombstone };
}

/**
 * Restore a previously unpublished/flagged article and clear its Tombstone.
 */
export async function restoreTakenDownArticle({
  newsId,
  actorUserId = "",
  actorName = "Editor",
  req = null
}) {
  const article = await News.findOne({ newsId });
  if (!article) {
    const err = new Error("Article not found");
    err.status = 404;
    throw err;
  }

  const now = new Date();
  article.takedown = {
    status: "active",
    reason: "",
    actorUserId: String(actorUserId || "").slice(0, 64),
    actorName: String(actorName || "Editor").slice(0, 120),
    takenDownAt: article.takedown?.takenDownAt || null,
    restoredAt: now
  };
  article.moderationStatus = "approved";
  await article.save();

  await Tombstone.deleteOne({ newsId });
  await cacheService.invalidateTags(["feeds", "trending", "digests", "search", "news", `news:${newsId}`]);

  broadcastEvent("takedown_restored", {
    newsId,
    title: article.title,
    restoredAt: now.toISOString()
  });

  await recordAuditEvent({
    req,
    action: "content_takedown_restore",
    actorUserId,
    actorName,
    targetType: "news",
    targetId: newsId
  });

  return { restored: true, newsId };
}

/**
 * List tombstones created/updated since an optional ISO timestamp for SW & offline vault sync.
 */
export async function listTombstones({ since = "", limit = 200 } = {}) {
  const filter = {};
  if (since && !Number.isNaN(new Date(since).getTime())) {
    filter.updatedAt = { $gte: new Date(since) };
  }

  const tombstones = await Tombstone.find(filter)
    .sort({ updatedAt: -1 })
    .limit(Math.max(1, Math.min(500, Number(limit) || 200)))
    .lean();

  return {
    serverTime: new Date().toISOString(),
    count: tombstones.length,
    tombstones
  };
}

export async function listTakenDownArticles(limit = 50) {
  return News.find({ "takedown.status": { $in: ["unpublished", "flagged"] } })
    .select("newsId title source category takedown moderationStatus publishedAt")
    .sort({ "takedown.takenDownAt": -1 })
    .limit(limit)
    .lean();
}
