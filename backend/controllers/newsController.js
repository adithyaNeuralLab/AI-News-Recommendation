import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import { analyzeArticle } from "../utils/ai.js";
import { fetchLiveNews } from "../services/newsService.js";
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
  title: { title: 1 }
};

export async function getNews(req, res, next) {
  try {
    const category = sanitizeString(req.query.category, 60);
    const keyword = sanitizeString(req.query.keyword, 100);
    const sortKey = sanitizeString(req.query.sort, 20) || "newest";
    const limit = parsePositiveInt(req.query.limit, 50, 1, 100);
    const page = parsePositiveInt(req.query.page, 1, 1, 1000);

    const filter = {};
    if (category && category !== "All") {
      filter.category = category;
    }

    if (keyword) {
      const safePattern = escapeRegExp(keyword);
      filter.$or = [
        { title: { $regex: safePattern, $options: "i" } },
        { description: { $regex: safePattern, $options: "i" } },
        { keywords: { $regex: safePattern, $options: "i" } },
        { source: { $regex: safePattern, $options: "i" } }
      ];
    }

    const sortSpec = SORT_MAP[sortKey] || SORT_MAP.newest;
    const news = await News.find(filter)
      .sort(sortSpec)
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();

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

    const analysis = analyzeArticle(title, description);

    const news = await News.create({
      newsId: `N${Date.now()}${Math.floor(Math.random() * 100)}`,
      title,
      description,
      source,
      url: safeUrl,
      publishedAt: publishedDate,
      ...analysis
    });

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

    await Interaction.deleteMany({ newsId });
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
