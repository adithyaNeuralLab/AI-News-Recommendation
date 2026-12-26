import Comment from "../models/Comment.js";
import Feedback from "../models/Feedback.js";
import News from "../models/News.js";
import User from "../models/User.js";
import { dispatchNotification } from "../services/notificationDispatcher.js";
import { evaluateCommentModeration } from "../services/moderationService.js";
import { recordAuditEvent } from "../services/auditService.js";
import {
  buildKeysetFilter,
  decodeCursor,
  finalizeCursorPage
} from "../utils/pagination.js";
import { isValidId, parsePositiveInt, sanitizeString } from "../middleware/validate.js";

const VALID_REACTIONS = new Set(["insightful", "agree", "surprising", "concern"]);
const VALID_FEEDBACK = new Set(["relevant", "not_interested", "fewer_like_this", "block_publisher"]);

export async function getComments(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    const viewerUserId = sanitizeString(req.authUser?.userId || req.query?.viewerUserId || "", 64);
    const isPrivileged = ["admin", "editor"].includes(req.authUser?.role || "");
    const limit = parsePositiveInt(req.query?.limit, 50, 1, 100);
    const cursorToken = sanitizeString(req.query?.cursor || "", 300);
    const useCursorEnvelope = Boolean(cursorToken) || req.query?.paginated === "true";

    if (!isValidId(newsId)) return res.status(400).json({ message: "Invalid newsId format" });
    if (cursorToken && !decodeCursor(cursorToken)) {
      return res.status(400).json({ message: "Invalid pagination cursor" });
    }

    let query;
    if (isPrivileged) {
      query = { newsId };
    } else if (viewerUserId && isValidId(viewerUserId)) {
      query = {
        newsId,
        $or: [
          { status: "visible" },
          { userId: viewerUserId, status: { $in: ["shadow_hidden", "hidden"] } }
        ]
      };
    } else {
      query = { newsId, status: "visible" };
    }

    if (cursorToken) {
      const keysetCond = buildKeysetFilter({
        sortField: "createdAt",
        direction: -1,
        cursorToken,
        idField: "_id"
      });
      if (keysetCond) {
        query = { $and: [query, keysetCond] };
      }
    }

    const docs = await Comment.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .limit(useCursorEnvelope ? limit + 1 : limit)
      .lean();

    if (useCursorEnvelope) {
      const paged = finalizeCursorPage(docs, {
        limit,
        sortField: "createdAt",
        idField: "_id",
        valueType: "date"
      });
      if (paged.nextCursor) {
        res.setHeader("X-Next-Cursor", paged.nextCursor);
      }
      return res.json(paged);
    }

    return res.json(docs);
  } catch (error) {
    return next(error);
  }
}

export async function createComment(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    const userId = sanitizeString(req.body?.userId, 64);
    const parentId = sanitizeString(req.body?.parentId || "", 64);
    const body = sanitizeString(req.body?.body, 1000);

    if (!isValidId(newsId) || !isValidId(userId)) {
      return res.status(400).json({ message: "Valid newsId and userId required" });
    }
    if (body.length < 2) {
      return res.status(400).json({ message: "Comment must be at least 2 characters" });
    }

    const [user, news] = await Promise.all([
      User.findOne({ userId }).lean(),
      News.findOne({ newsId }).lean()
    ]);
    if (!user) return res.status(404).json({ message: "User not found" });
    if (!news) return res.status(404).json({ message: "Article not found" });

    const modResult = await evaluateCommentModeration(body);
    const isShadowBanned = Boolean(user.moderation?.shadowBanned);
    const status = isShadowBanned
      ? "shadow_hidden"
      : modResult.autoHidden
        ? "hidden"
        : "visible";

    const comment = await Comment.create({
      commentId: `CMT${Date.now()}${Math.floor(Math.random() * 100)}`,
      newsId,
      userId,
      userName: user.name,
      parentId,
      body,
      status,
      shadowBanned: isShadowBanned,
      reported: modResult.autoHidden,
      reportReason: modResult.autoHidden
        ? `Auto-hidden by moderation (${modResult.flags.join(", ") || "toxicity"})`
        : "",
      moderation: {
        score: modResult.score,
        toxicityScore: modResult.toxicityScore,
        profanityScore: modResult.profanityScore,
        spamScore: modResult.spamScore,
        flags: modResult.flags,
        matchedTerms: modResult.matchedTerms,
        provider: modResult.provider,
        autoHidden: modResult.autoHidden,
        evaluatedAt: modResult.evaluatedAt
      }
    });

    if (modResult.autoHidden) {
      await recordAuditEvent({
        req,
        action: "comment_auto_hidden",
        actorUserId: userId,
        actorName: user.name,
        targetType: "comment",
        targetId: comment.commentId,
        status: "blocked",
        diff: { score: modResult.score, flags: modResult.flags }
      });
    }

    if (parentId && status === "visible") {
      const parentComment = await Comment.findOne({ commentId: parentId }).lean();
      if (parentComment && parentComment.userId && parentComment.userId !== userId) {
        dispatchNotification({
          userId: parentComment.userId,
          category: "replies",
          storyKey: `reply:${comment.commentId}`,
          title: `${user.name} replied to your comment`,
          message: body.slice(0, 200),
          newsId
        }).catch(() => {});
      }
    }

    return res.status(201).json(comment);
  } catch (error) {
    return next(error);
  }
}

export async function appealComment(req, res, next) {
  try {
    const commentId = sanitizeString(req.params.commentId, 64);
    const userId = sanitizeString(req.authUser?.userId || req.body?.userId || "", 64);
    const reason = sanitizeString(req.body?.reason || "", 500);

    if (!isValidId(commentId) || !isValidId(userId)) {
      return res.status(400).json({ message: "Valid commentId and userId required" });
    }
    if (reason.length < 5) {
      return res.status(400).json({ message: "Appeal reason must be at least 5 characters" });
    }

    const comment = await Comment.findOne({ commentId });
    if (!comment) return res.status(404).json({ message: "Comment not found" });
    if (comment.userId !== userId) {
      return res.status(403).json({ message: "Only the comment author can appeal a moderation action" });
    }
    if (comment.status === "visible") {
      return res.status(400).json({ message: "Comment is already visible" });
    }

    comment.appeal = {
      ...(comment.appeal?.toObject ? comment.appeal.toObject() : comment.appeal || {}),
      status: "pending",
      reason,
      submittedAt: new Date()
    };
    comment.reported = true;
    await comment.save();

    await recordAuditEvent({
      req,
      action: "comment_appeal_submitted",
      actorUserId: userId,
      actorName: comment.userName,
      targetType: "comment",
      targetId: commentId,
      diff: { reason }
    });

    return res.json({ appealed: true, commentId, appeal: comment.appeal });
  } catch (error) {
    return next(error);
  }
}

export async function reactToComment(req, res, next) {
  try {
    const commentId = sanitizeString(req.params.commentId, 64);
    const reaction = sanitizeString(req.body?.reaction, 20);
    if (!isValidId(commentId) || !VALID_REACTIONS.has(reaction)) {
      return res.status(400).json({ message: "Invalid commentId or reaction type" });
    }

    const updated = await Comment.findOneAndUpdate(
      { commentId },
      { $inc: { [`reactions.${reaction}`]: 1 } },
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ message: "Comment not found" });
    return res.json(updated);
  } catch (error) {
    return next(error);
  }
}

export async function reportComment(req, res, next) {
  try {
    const commentId = sanitizeString(req.params.commentId, 64);
    const reason = sanitizeString(req.body?.reason || "Inappropriate content", 300);
    if (!isValidId(commentId)) return res.status(400).json({ message: "Invalid commentId" });

    const updated = await Comment.findOneAndUpdate(
      { commentId },
      { $set: { reported: true, reportReason: reason } },
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ message: "Comment not found" });
    return res.json({ reported: true, commentId });
  } catch (error) {
    return next(error);
  }
}

export async function submitFeedback(req, res, next) {
  try {
    const userId = sanitizeString(req.body?.userId, 64);
    const newsId = sanitizeString(req.body?.newsId, 64);
    const feedbackType = sanitizeString(req.body?.feedbackType, 30);

    if (!isValidId(userId) || !isValidId(newsId) || !VALID_FEEDBACK.has(feedbackType)) {
      return res.status(400).json({ message: "Valid userId, newsId, and feedbackType required" });
    }

    const news = await News.findOne({ newsId }).lean();
    if (!news) return res.status(404).json({ message: "Article not found" });

    const doc = await Feedback.create({
      userId,
      newsId,
      publisher: news.source,
      category: news.category,
      feedbackType
    });

    if (feedbackType === "block_publisher" && news.source) {
      await User.updateOne(
        { userId },
        { $addToSet: { "preferences.blockedPublishers": news.source } }
      );
    }

    return res.status(201).json(doc);
  } catch (error) {
    return next(error);
  }
}

export async function getUserFeedback(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const items = await Feedback.find({ userId }).sort({ createdAt: -1 }).limit(50).lean();
    return res.json(items);
  } catch (error) {
    return next(error);
  }
}
