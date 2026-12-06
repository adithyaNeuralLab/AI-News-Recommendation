import News from "../models/News.js";
import User from "../models/User.js";
import { answerAssistantQuery } from "../services/assistantService.js";
import { compareArticles } from "../services/clusteringService.js";
import { generateUserDigest } from "../services/digestService.js";
import {
  SUPPORTED_LANGUAGES,
  translateArticlePayload
} from "../services/translationService.js";
import { isValidId, sanitizeString } from "../middleware/validate.js";

export async function chatAssistant(req, res, next) {
  try {
    const question = sanitizeString(req.body?.question, 500);
    const newsId = sanitizeString(req.body?.newsId || "", 64);
    const userId = sanitizeString(req.body?.userId || "", 64);

    if (question.length < 2) {
      return res.status(400).json({ message: "Please enter a question for the AI assistant" });
    }

    let userInterests = [];
    if (isValidId(userId)) {
      const user = await User.findOne({ userId }).lean();
      userInterests = user?.interests || [];
    }

    const result = await answerAssistantQuery({ question, newsId, userInterests });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function translateArticle(req, res, next) {
  try {
    const newsId = sanitizeString(req.body?.newsId || "", 64);
    const targetLang = sanitizeString(req.body?.targetLang || "en", 10).toLowerCase();
    const summaryLevel = sanitizeString(req.body?.summaryLevel || "medium", 16);

    let title = sanitizeString(req.body?.title || "", 300);
    let summary = sanitizeString(req.body?.summary || "", 2000);
    let category = sanitizeString(req.body?.category || "General", 60);

    if (isValidId(newsId)) {
      const article = await News.findOne({ newsId }).lean();
      if (!article) return res.status(404).json({ message: "Article not found" });
      title = article.title;
      summary = article.summaries?.[summaryLevel] || article.summaries?.medium || article.description;
      category = article.category;
    }

    const translated = await translateArticlePayload({ title, summary, category }, targetLang);
    return res.json({ ...translated, supportedLanguages: SUPPORTED_LANGUAGES });
  } catch (error) {
    return next(error);
  }
}

export async function getLanguages(_req, res) {
  res.json(SUPPORTED_LANGUAGES);
}

export async function getDigest(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    const period = sanitizeString(req.query.period || "", 16);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const digest = await generateUserDigest(userId, period);
    if (!digest) return res.status(404).json({ message: "User not found" });
    return res.json(digest);
  } catch (error) {
    return next(error);
  }
}

export async function compareClusterOrArticles(req, res, next) {
  try {
    const clusterId = sanitizeString(req.query.clusterId || "", 80);
    const idsParam = sanitizeString(req.query.ids || "", 400);

    let articles = [];
    if (clusterId) {
      articles = await News.find({ clusterId, moderationStatus: { $ne: "removed" } })
        .sort({ publishedAt: 1 })
        .lean();
    } else if (idsParam) {
      const ids = idsParam.split(",").map(s => s.trim()).filter(isValidId).slice(0, 6);
      articles = await News.find({ newsId: { $in: ids } }).lean();
    } else {
      const recent = await News.find({ moderationStatus: { $ne: "removed" } })
        .sort({ publishedAt: -1 })
        .limit(4)
        .lean();
      articles = recent;
    }

    return res.json({ clusterId: clusterId || null, ...compareArticles(articles) });
  } catch (error) {
    return next(error);
  }
}

export async function getTimeline(req, res, next) {
  try {
    const clusterId = sanitizeString(req.params.clusterId, 80);
    if (!clusterId) return res.status(400).json({ message: "clusterId is required" });

    const articles = await News.find({ clusterId, moderationStatus: { $ne: "removed" } })
      .sort({ publishedAt: 1 })
      .lean();
    return res.json({ clusterId, ...compareArticles(articles) });
  } catch (error) {
    return next(error);
  }
}
