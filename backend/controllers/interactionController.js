import Interaction from "../models/Interaction.js";
import News from "../models/News.js";
import User from "../models/User.js";
import { updateGamificationForAction } from "../services/gamificationService.js";
import { metrics } from "../utils/metrics.js";
import { isValidId, sanitizeString } from "../middleware/validate.js";

const VALID_ACTIONS = new Set(["read", "like", "bookmark", "share"]);
const TOGGLEABLE_ACTIONS = new Set(["like", "bookmark"]);

export async function createInteraction(req, res, next) {
  try {
    const userId = sanitizeString(req.body?.userId, 64);
    const newsId = sanitizeString(req.body?.newsId, 64);
    const action = sanitizeString(req.body?.action, 20);
    const toggle = Boolean(req.body?.toggle);
    const durationSeconds = Math.max(0, Math.min(7200, Number(req.body?.durationSeconds) || 0));

    if (!isValidId(userId) || !isValidId(newsId)) {
      return res.status(400).json({ message: "Invalid userId or newsId format" });
    }
    if (!VALID_ACTIONS.has(action)) {
      return res.status(400).json({ message: "Action must be read, like, bookmark, or share" });
    }

    const [user, news] = await Promise.all([
      User.findOne({ userId }).lean(),
      News.findOne({ newsId }).lean()
    ]);

    if (!user) return res.status(404).json({ message: "User not found" });
    if (!news) return res.status(404).json({ message: "News not found" });

    if (toggle && TOGGLEABLE_ACTIONS.has(action)) {
      const existing = await Interaction.findOne({ userId, newsId, action });
      if (existing) {
        await Interaction.deleteMany({ userId, newsId, action });
        return res.json({ active: false, action, userId, newsId });
      }
    }

    const experimentGroup = user.experimentGroup || "B";
    const interaction = await Interaction.create({
      userId,
      newsId,
      action,
      durationSeconds,
      experimentGroup
    });

    metrics.recordExperimentEngagement(experimentGroup);
    const gamification = await updateGamificationForAction(userId, action, durationSeconds);

    return res.status(201).json({ active: true, interaction, gamification });
  } catch (error) {
    return next(error);
  }
}

export async function removeInteraction(req, res, next) {
  try {
    const userId = sanitizeString(req.body?.userId || req.query?.userId, 64);
    const newsId = sanitizeString(req.body?.newsId || req.query?.newsId, 64);
    const action = sanitizeString(req.body?.action || req.query?.action, 20);

    if (!isValidId(userId) || !isValidId(newsId) || !VALID_ACTIONS.has(action)) {
      return res.status(400).json({ message: "Valid userId, newsId, and action are required" });
    }

    const result = await Interaction.deleteMany({ userId, newsId, action });
    return res.json({ deletedCount: result.deletedCount });
  } catch (error) {
    return next(error);
  }
}

export async function getInteractions(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }

    const actionFilter = sanitizeString(req.query.action, 20);
    const matchStage = { userId };
    if (actionFilter && VALID_ACTIONS.has(actionFilter)) {
      matchStage.action = actionFilter;
    }

    const interactions = await Interaction.aggregate([
      { $match: matchStage },
      { $sort: { timestamp: -1 } },
      { $limit: 100 },
      {
        $lookup: {
          from: "news",
          localField: "newsId",
          foreignField: "newsId",
          as: "article"
        }
      },
      { $unwind: { path: "$article", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          userId: 1,
          newsId: 1,
          action: 1,
          durationSeconds: 1,
          timestamp: 1,
          articleTitle: "$article.title",
          articleCategory: "$article.category",
          articleSource: "$article.source",
          articleUrl: "$article.url",
          articleDescription: "$article.description",
          articleKeywords: "$article.keywords",
          articlePublishedAt: "$article.publishedAt",
          articleSummaries: "$article.summaries",
          articleCredibility: "$article.credibility",
          articleBias: "$article.bias",
          articleClusterId: "$article.clusterId",
          articleReadingTimeMinutes: "$article.readingTimeMinutes",
          articleSentiment: "$article.sentiment",
          articleEmotion: "$article.emotion"
        }
      }
    ]);

    return res.json(interactions);
  } catch (error) {
    return next(error);
  }
}
