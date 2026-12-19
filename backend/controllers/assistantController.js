import News from "../models/News.js";
import User from "../models/User.js";
import {
  answerAssistantQuery,
  streamAssistantQuery
} from "../services/assistantService.js";
import { compareArticles } from "../services/clusteringService.js";
import { generateUserDigest } from "../services/digestService.js";
import {
  summarizeArticle,
  SUPPORTED_SUMMARY_MODES
} from "../services/summarizationService.js";
import {
  getQuotaStatus,
  llmClient,
  QuotaExceededError
} from "../services/llm/llmClient.js";
import {
  SUPPORTED_LANGUAGES,
  translateArticlePayload
} from "../services/translationService.js";
import { transliterateToRegionalTerms } from "../services/languageService.js";
import {
  isValidId,
  parsePositiveInt,
  sanitizeString
} from "../middleware/validate.js";

function resolveActorUserId(req, bodyUserId = "") {
  return (
    sanitizeString(req.authUser?.userId || "", 64) ||
    sanitizeString(bodyUserId || "", 64) ||
    sanitizeString(req.query?.userId || "", 64) ||
    "anonymous"
  );
}

export async function chatAssistant(req, res, next) {
  try {
    const question = sanitizeString(req.body?.question, 500);
    const newsId = sanitizeString(req.body?.newsId || "", 64);
    const userId = resolveActorUserId(req, req.body?.userId);
    const topK = parsePositiveInt(req.body?.topK, 4, 1, 8);

    if (question.length < 2) {
      return res.status(400).json({ message: "Please enter a question for the AI assistant" });
    }

    let userInterests = [];
    if (isValidId(userId)) {
      const user = await User.findOne({ userId }).lean();
      userInterests = user?.interests || [];
    }

    const result = await answerAssistantQuery({
      question,
      newsId,
      userId,
      userInterests,
      topK
    });
    return res.json(result);
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      return res.status(429).json({
        message: error.message,
        code: error.code,
        quota: error.quota
      });
    }
    return next(error);
  }
}

export async function streamChatAssistant(req, res, next) {
  const question = sanitizeString(req.body?.question || req.query?.question || "", 500);
  const newsId = sanitizeString(req.body?.newsId || req.query?.newsId || "", 64);
  const userId = resolveActorUserId(req, req.body?.userId);
  const topK = parsePositiveInt(req.body?.topK ?? req.query?.topK, 4, 1, 8);

  if (question.length < 2) {
    return res.status(400).json({ message: "Please enter a question for the AI assistant" });
  }

  let userInterests = [];
  if (isValidId(userId)) {
    const user = await User.findOne({ userId }).lean().catch(() => null);
    userInterests = user?.interests || [];
  }

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  let closed = false;
  req.on("close", () => {
    closed = true;
  });

  const sendEvent = (event, data) => {
    if (closed || res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const finalPayload = await streamAssistantQuery(
      { question, newsId, userId, userInterests, topK },
      {
        onMeta: meta => sendEvent("meta", meta),
        onChunk: delta => sendEvent("chunk", { delta })
      }
    );

    sendEvent("done", finalPayload);
    if (!res.writableEnded) res.end();
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      sendEvent("error", {
        message: error.message,
        code: error.code,
        status: 429,
        quota: error.quota
      });
      if (!res.writableEnded) res.end();
      return;
    }
    sendEvent("error", { message: error.message || "Streaming error" });
    if (!res.writableEnded) res.end();
    if (!res.headersSent) next(error);
  }
}

export async function summarizeArticleController(req, res, next) {
  try {
    const newsId = sanitizeString(req.body?.newsId || "", 64);
    const mode = sanitizeString(req.body?.mode || "medium", 24).toLowerCase();
    const userId = resolveActorUserId(req, req.body?.userId);

    let article = null;
    if (newsId) {
      if (!isValidId(newsId)) {
        return res.status(400).json({ message: "Invalid newsId format" });
      }
      article = await News.findOne({ newsId }).select("-embedding").lean();
      if (!article) {
        return res.status(404).json({ message: "Article not found" });
      }
    } else {
      const title = sanitizeString(req.body?.title || "", 300);
      const description = sanitizeString(req.body?.description || "", 2000);
      const content = sanitizeString(req.body?.content || "", 12000);
      if (!title && !description && !content) {
        return res.status(400).json({
          message: "Provide either a valid newsId or article title/description/content"
        });
      }
      article = { title, description, content, keywords: [] };
    }

    const result = await summarizeArticle(article, { mode, userId });
    return res.json({
      ...result,
      supportedModes: SUPPORTED_SUMMARY_MODES
    });
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      return res.status(429).json({
        message: error.message,
        code: error.code,
        quota: error.quota
      });
    }
    return next(error);
  }
}

export async function getLlmStatus(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const cfg = llmClient.getConfig();
    const quota = await getQuotaStatus(userId, { limit: cfg.dailyQuota });
    return res.json({
      provider: cfg.provider,
      model: cfg.model,
      enabled: cfg.provider !== "none",
      dailyQuota: cfg.dailyQuota,
      cacheTtlDays: cfg.cacheTtlDays,
      supportedSummaryModes: SUPPORTED_SUMMARY_MODES,
      quota
    });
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

    const translated = await translateArticlePayload(
      {
        title,
        summary,
        category,
        articleId: isValidId(newsId) ? newsId : "",
        summaryLevel
      },
      targetLang
    );
    return res.json({ ...translated, supportedLanguages: SUPPORTED_LANGUAGES });
  } catch (error) {
    return next(error);
  }
}

export async function transliterateQuery(req, res) {
  const q = sanitizeString(req.query.q || "", 120);
  if (!q) {
    return res.status(400).json({ message: "Query parameter 'q' is required" });
  }
  return res.json({ query: q, ...transliterateToRegionalTerms(q) });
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
