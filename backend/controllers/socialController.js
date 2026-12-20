import Comment from "../models/Comment.js";
import Feedback from "../models/Feedback.js";
import News from "../models/News.js";
import User from "../models/User.js";
import { dispatchNotification } from "../services/notificationDispatcher.js";
import { isValidId, sanitizeString } from "../middleware/validate.js";

const VALID_REACTIONS = new Set(["insightful", "agree", "surprising", "concern"]);
const VALID_FEEDBACK = new Set(["relevant", "not_interested", "fewer_like_this", "block_publisher"]);

export async function getComments(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    if (!isValidId(newsId)) return res.status(400).json({ message: "Invalid newsId format" });

    const comments = await Comment.find({ newsId, status: "visible" })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return res.json(comments);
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

    const comment = await Comment.create({
      commentId: `CMT${Date.now()}${Math.floor(Math.random() * 100)}`,
      newsId,
      userId,
      userName: user.name,
      parentId,
      body
    });

    if (parentId) {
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
