import Interaction from "../models/Interaction.js";
import News from "../models/News.js";
import User from "../models/User.js";
import { updateGamificationForAction } from "../services/gamificationService.js";
import {
  assignExperimentArm,
  updateUserInterestProfileIncremental
} from "../services/modelCService.js";
import { metrics } from "../utils/metrics.js";
import { isValidId, sanitizeString } from "../middleware/validate.js";

const VALID_ACTIONS = new Set([
  "read",
  "like",
  "bookmark",
  "share",
  "dwell",
  "scroll",
  "tts_listen",
  "swipe_like",
  "swipe_skip"
]);
const IMPLICIT_TYPES = new Set(["dwell", "scroll", "tts_listen", "share", "read"]);
const TOGGLEABLE_ACTIONS = new Set(["like", "bookmark"]);

export async function createInteraction(req, res, next) {
  try {
    const userId = sanitizeString(req.body?.userId, 64);
    const newsId = sanitizeString(req.body?.newsId, 64);
    const action = sanitizeString(req.body?.action, 20);
    const toggle = Boolean(req.body?.toggle);
    const durationSeconds = Math.max(0, Math.min(7200, Number(req.body?.durationSeconds) || 0));
    const scrollDepth = Math.max(0, Math.min(100, Number(req.body?.scrollDepth) || 0));
    const ttsSeconds = Math.max(0, Math.min(7200, Number(req.body?.ttsSeconds) || 0));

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

    const experimentGroup = ["A", "B", "C"].includes(user.experimentGroup)
      ? user.experimentGroup
      : assignExperimentArm(userId);
    const interaction = await Interaction.create({
      userId,
      newsId,
      action,
      source: "explicit",
      durationSeconds,
      scrollDepth,
      ttsSeconds,
      experimentGroup
    });

    metrics.recordExperimentEngagement(experimentGroup, durationSeconds);
    const [gamification] = await Promise.all([
      updateGamificationForAction(userId, action, durationSeconds),
      updateUserInterestProfileIncremental(userId, interaction, news).catch(() => null)
    ]);

    return res.status(201).json({ active: true, interaction, gamification });
  } catch (error) {
    return next(error);
  }
}

/**
 * Record batched implicit engagement signals (dwell time, scroll depth, TTS listens, shares)
 * and incrementally update User.interestProfile.
 * POST /api/v1/interactions/implicit
 */
export async function recordImplicitSignals(req, res, next) {
  try {
    const userId = req.authUser?.userId || sanitizeString(req.body?.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Valid userId is required" });
    }

    const rawEvents = Array.isArray(req.body?.events) ? req.body.events : [];
    if (rawEvents.length === 0) {
      return res.status(400).json({ message: "events array must contain at least one implicit signal" });
    }

    const user = await User.findOne({ userId }).lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    const boundedEvents = rawEvents.slice(0, 50);
    const validIds = Array.from(
      new Set(
        boundedEvents
          .map(ev => sanitizeString(ev?.newsId, 64))
          .filter(id => isValidId(id))
      )
    );

    const articles = validIds.length
      ? await News.find({ newsId: { $in: validIds } }).lean()
      : [];
    const articleMap = new Map(articles.map(a => [a.newsId, a]));

    const experimentGroup = ["A", "B", "C"].includes(user.experimentGroup)
      ? user.experimentGroup
      : assignExperimentArm(userId);

    const docsToInsert = [];
    let totalDwellSeconds = 0;

    for (const ev of boundedEvents) {
      const newsId = sanitizeString(ev?.newsId, 64);
      const rawType = sanitizeString(ev?.type || ev?.action || "dwell", 24).toLowerCase();
      if (!articleMap.has(newsId) || !IMPLICIT_TYPES.has(rawType)) continue;

      const durationSeconds = Math.max(0, Math.min(7200, Number(ev?.durationSeconds) || 0));
      const scrollDepth = Math.max(0, Math.min(100, Number(ev?.scrollDepth) || 0));
      const ttsSeconds = Math.max(0, Math.min(7200, Number(ev?.ttsSeconds) || 0));
      const ts = ev?.timestamp && !Number.isNaN(new Date(ev.timestamp).getTime())
        ? new Date(ev.timestamp)
        : new Date();

      docsToInsert.push({
        userId,
        newsId,
        action: rawType,
        source: "implicit",
        durationSeconds,
        scrollDepth,
        ttsSeconds,
        experimentGroup,
        timestamp: ts
      });

      totalDwellSeconds += durationSeconds + ttsSeconds;
    }

    if (docsToInsert.length === 0) {
      return res.status(400).json({ message: "No valid implicit events found in batch" });
    }

    const inserted = await Interaction.insertMany(docsToInsert);

    if (totalDwellSeconds > 0) {
      metrics.recordExperimentDwell(experimentGroup, totalDwellSeconds);
      await updateGamificationForAction(userId, "read", Math.min(3600, totalDwellSeconds)).catch(() => null);
    }

    // Apply incremental embedding profile updates in sequence
    let latestProfile = null;
    for (const doc of inserted) {
      const art = articleMap.get(doc.newsId);
      if (art) {
        latestProfile = await updateUserInterestProfileIncremental(userId, doc, art).catch(() => latestProfile);
      }
    }

    return res.status(201).json({
      recorded: inserted.length,
      totalDwellSeconds,
      experimentGroup,
      profileUpdated: Boolean(latestProfile?.vector?.length),
      signalCount: latestProfile?.signalCount ?? null
    });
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
          source: 1,
          durationSeconds: 1,
          scrollDepth: 1,
          ttsSeconds: 1,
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
