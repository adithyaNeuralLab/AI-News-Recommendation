import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import { metrics } from "../utils/metrics.js";
import { isValidId, sanitizeString } from "../middleware/validate.js";

export async function categoryAnalytics(_req, res, next) {
  try {
    const result = await News.aggregate([
      { $match: { moderationStatus: { $ne: "removed" } } },
      { $group: { _id: "$category", totalNews: { $sum: 1 } } },
      { $sort: { totalNews: -1, _id: 1 } }
    ]);
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function popularAnalytics(_req, res, next) {
  try {
    const result = await Interaction.aggregate([
      { $match: { action: { $in: ["read", "like", "bookmark", "share"] } } },
      { $group: { _id: "$newsId", interactions: { $sum: 1 } } },
      { $sort: { interactions: -1 } },
      { $limit: 10 },
      {
        $lookup: {
          from: "news",
          localField: "_id",
          foreignField: "newsId",
          as: "article"
        }
      },
      { $unwind: { path: "$article", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          interactions: 1,
          title: { $ifNull: ["$article.title", "$_id"] },
          category: { $ifNull: ["$article.category", "General"] },
          source: { $ifNull: ["$article.source", "Unknown"] }
        }
      }
    ]);

    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function keywordAnalytics(_req, res, next) {
  try {
    const result = await News.aggregate([
      { $unwind: "$keywords" },
      { $group: { _id: "$keywords", count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $limit: 15 }
    ]);
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function publisherAnalytics(_req, res, next) {
  try {
    const result = await News.aggregate([
      { $match: { moderationStatus: { $ne: "removed" } } },
      {
        $group: {
          _id: "$source",
          articles: { $sum: 1 },
          avgCredibility: { $avg: "$credibility.score" }
        }
      },
      { $sort: { articles: -1 } },
      { $limit: 10 }
    ]);
    res.json(result.map(r => ({
      ...r,
      avgCredibility: Math.round(r.avgCredibility || 80)
    })));
  } catch (error) {
    next(error);
  }
}

export async function userActivityAnalytics(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }

    const [byAction, byCategory, timeAgg] = await Promise.all([
      Interaction.aggregate([
        { $match: { userId } },
        { $group: { _id: "$action", count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),
      Interaction.aggregate([
        { $match: { userId } },
        {
          $lookup: {
            from: "news",
            localField: "newsId",
            foreignField: "newsId",
            as: "article"
          }
        },
        { $unwind: "$article" },
        { $group: { _id: "$article.category", count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),
      Interaction.aggregate([
        { $match: { userId } },
        { $group: { _id: null, totalDurationSeconds: { $sum: "$durationSeconds" } } }
      ])
    ]);

    return res.json({
      byAction,
      byCategory,
      totalDurationSeconds: timeAgg[0]?.totalDurationSeconds || 0,
      abTesting: metrics.snapshot().abTesting
    });
  } catch (error) {
    return next(error);
  }
}
