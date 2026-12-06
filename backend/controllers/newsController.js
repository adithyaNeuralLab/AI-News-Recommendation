import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import Comment from "../models/Comment.js";
import Publisher from "../models/Publisher.js";
import { analyzeArticle } from "../utils/ai.js";
import { fetchLiveNews } from "../services/newsService.js";
import { assignClusterForArticle } from "../services/clusteringService.js";
import { emitNotification } from "../services/eventBus.js";
import {
  escapeRegExp,
  isValidId,
  parsePositiveInt,
  sanitizeHttpUrl,
  sanitizeString
} from "../middleware/validate.js";

const SORT_MAP = {
  newest: { publishedAt: -1 },
  oldest: { publishedAt: 1 },
  title: { title: 1 },
  credibility: { "credibility.score": -1, publishedAt: -1 }
};

export async function getNews(req, res, next) {
  try {
    const category = sanitizeString(req.query.category, 60);
    const keyword = sanitizeString(req.query.keyword, 100);
    const publisher = sanitizeString(req.query.publisher, 100);
    const author = sanitizeString(req.query.author, 100);
    const dateFrom = sanitizeString(req.query.dateFrom, 40);
    const dateTo = sanitizeString(req.query.dateTo, 40);
    const sortKey = sanitizeString(req.query.sort, 20) || "newest";
    const limit = parsePositiveInt(req.query.limit, 50, 1, 100);
    const page = parsePositiveInt(req.query.page, 1, 1, 1000);

    const filter = { moderationStatus: { $ne: "removed" } };
    if (category && category !== "All") {
      filter.category = category;
    }
    if (publisher && publisher !== "All") {
      filter.source = { $regex: escapeRegExp(publisher), $options: "i" };
    }
    if (author) {
      filter.author = { $regex: escapeRegExp(author), $options: "i" };
    }

    if (dateFrom || dateTo) {
      filter.publishedAt = {};
      if (dateFrom && !Number.isNaN(Date.parse(dateFrom))) {
        filter.publishedAt.$gte = new Date(dateFrom);
      }
      if (dateTo && !Number.isNaN(Date.parse(dateTo))) {
        const end = new Date(dateTo);
        end.setHours(23, 59, 59, 999);
        filter.publishedAt.$lte = end;
      }
      if (Object.keys(filter.publishedAt).length === 0) {
        delete filter.publishedAt;
      }
    }

    if (keyword) {
      const tokens = keyword.split(/\s+/).filter(Boolean).slice(0, 6);
      const tokenRegex = tokens.map(escapeRegExp).join("|");
      filter.$or = [
        { title: { $regex: tokenRegex, $options: "i" } },
        { description: { $regex: tokenRegex, $options: "i" } },
        { content: { $regex: tokenRegex, $options: "i" } },
        { keywords: { $regex: tokenRegex, $options: "i" } },
        { source: { $regex: tokenRegex, $options: "i" } },
        { author: { $regex: tokenRegex, $options: "i" } }
      ];
    }

    let news = await News.find(filter)
      .sort(SORT_MAP[sortKey] || SORT_MAP.newest)
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();

    // Semantic relevance re-ranking when sort=relevance and keyword provided
    if (sortKey === "relevance" && keyword) {
      const terms = keyword.toLowerCase().split(/\s+/).filter(Boolean);
      news = news
        .map(item => {
          const hay = `${item.title} ${item.description} ${(item.keywords || []).join(" ")}`.toLowerCase();
          let hits = 0;
          for (const t of terms) {
            if (item.title.toLowerCase().includes(t)) hits += 3;
            else if (hay.includes(t)) hits += 1;
          }
          return { ...item, _rel: hits };
        })
        .sort((a, b) => b._rel - a._rel || new Date(b.publishedAt) - new Date(a.publishedAt))
        .map(({ _rel, ...rest }) => rest);
    }

    res.json(news);
  } catch (error) {
    next(error);
  }
}

export async function getNewsById(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    if (!isValidId(newsId)) {
      return res.status(400).json({ message: "Invalid newsId format" });
    }

    const news = await News.findOne({ newsId }).lean();
    if (!news) return res.status(404).json({ message: "News not found" });
    return res.json(news);
  } catch (error) {
    return next(error);
  }
}

export async function createNews(req, res, next) {
  try {
    const title = sanitizeString(req.body?.title, 300);
    const description = sanitizeString(req.body?.description || "", 2000);
    const content = sanitizeString(req.body?.content || "", 12000);
    const author = sanitizeString(req.body?.author || "Staff Reporter", 120) || "Staff Reporter";
    const source = sanitizeString(req.body?.source || "Community Desk", 120) || "Community Desk";
    const rawUrl = req.body?.url === undefined ? "#" : req.body.url;
    const safeUrl = sanitizeHttpUrl(rawUrl);

    if (title.length < 5) {
      return res.status(400).json({ message: "Title must be at least 5 characters" });
    }
    if (!safeUrl) {
      return res.status(400).json({ message: "URL must start with http:// or https://" });
    }

    let publishedDate = new Date();
    if (req.body?.publishedAt) {
      const parsed = new Date(req.body.publishedAt);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ message: "Invalid publishedAt date" });
      }
      publishedDate = parsed;
    }

    const publisherDoc = await Publisher.findOne({ name: source }).lean();
    const newsId = `N${Date.now()}${Math.floor(Math.random() * 100)}`;
    const analysis = analyzeArticle(title, description, {
      content,
      url: safeUrl,
      sourceCredibility: publisherDoc?.credibilityScore || 82
    });

    const cluster = await assignClusterForArticle({
      newsId,
      title,
      description,
      keywords: analysis.keywords
    });

    const news = await News.create({
      newsId,
      title,
      description,
      content,
      author,
      source,
      publisherId: publisherDoc?.publisherId || "",
      url: safeUrl,
      publishedAt: publishedDate,
      clusterId: cluster.clusterId,
      ...analysis
    });

    if (news.isBreaking || req.body?.isBreaking === true) {
      if (!news.isBreaking) {
        news.isBreaking = true;
        await news.save();
      }
      await emitNotification({
        type: "breaking",
        title: `Breaking: ${news.title}`,
        message: `${news.source} • ${news.summaries?.short || description}`,
        newsId: news.newsId
      });
    }

    return res.status(201).json(news);
  } catch (error) {
    return next(error);
  }
}

export async function deleteNews(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    if (!isValidId(newsId)) {
      return res.status(400).json({ message: "Invalid newsId format" });
    }

    const deleted = await News.findOneAndDelete({ newsId }).lean();
    if (!deleted) return res.status(404).json({ message: "News not found" });

    await Promise.all([
      Interaction.deleteMany({ newsId }),
      Comment.deleteMany({ newsId })
    ]);
    return res.json({ message: "Article deleted", newsId });
  } catch (error) {
    return next(error);
  }
}

export async function fetchNews(_req, res, next) {
  try {
    const count = await fetchLiveNews();
    res.json({ message: "Live news imported", inserted: count });
  } catch (error) {
    next(error);
  }
}
