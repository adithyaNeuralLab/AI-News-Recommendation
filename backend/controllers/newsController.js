import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import Comment from "../models/Comment.js";
import Publisher from "../models/Publisher.js";
import { analyzeArticle } from "../utils/ai.js";
import { fetchLiveNews } from "../services/newsService.js";
import { assignClusterForArticle } from "../services/clusteringService.js";
import { generateArticleEmbedding } from "../services/embeddingService.js";
import { extractArticleIntelligence } from "../services/entityService.js";
import {
  applyEditorOverride,
  clearEditorOverride,
  evaluateArticleCredibility
} from "../services/factCheckService.js";
import {
  detectLanguage,
  transliterateToRegionalTerms
} from "../services/languageService.js";
import {
  buildMetadataFilter,
  findRelatedArticles,
  hybridSearch,
  semanticSearch
} from "../services/searchService.js";
import { emitNotification } from "../services/eventBus.js";
import { dispatchBreakingNews } from "../services/notificationDispatcher.js";
import { recordAuditEvent } from "../services/auditService.js";
import { dispatchWebhookEvent } from "../services/webhookService.js";
import { CACHE_TTLS, cacheService } from "../services/cacheService.js";
import {
  buildKeysetFilter,
  decodeCursor,
  finalizeCursorPage
} from "../utils/pagination.js";
import {
  escapeRegExp,
  isValidId,
  parsePositiveInt,
  sanitizeHttpUrl,
  sanitizeString
} from "../middleware/validate.js";

const SORT_MAP = {
  newest: { publishedAt: -1, _id: -1 },
  oldest: { publishedAt: 1, _id: 1 },
  title: { title: 1, _id: 1 },
  credibility: { "credibility.score": -1, publishedAt: -1, _id: -1 }
};

const CURSOR_SORT_SPEC = {
  newest: { sortField: "publishedAt", direction: -1, valueType: "date" },
  oldest: { sortField: "publishedAt", direction: 1, valueType: "date" },
  title: { sortField: "title", direction: 1, valueType: "string" }
};

export async function getNews(req, res, next) {
  try {
    const category = sanitizeString(req.query.category, 60);
    const keyword = sanitizeString(req.query.keyword, 100);
    const publisher = sanitizeString(req.query.publisher, 100);
    const author = sanitizeString(req.query.author, 100);
    const dateFrom = sanitizeString(req.query.dateFrom, 40);
    const dateTo = sanitizeString(req.query.dateTo, 40);
    const country = sanitizeString(req.query.country, 80);
    const state = sanitizeString(req.query.state, 80);
    const city = sanitizeString(req.query.city, 80);
    const entity = sanitizeString(req.query.entity, 120);
    const topic = sanitizeString(req.query.topic, 80);
    const language = sanitizeString(req.query.language, 16);
    const rawLanguages = sanitizeString(req.query.languages, 80);
    const languages = rawLanguages
      ? rawLanguages.split(",").map(s => s.trim().toLowerCase()).filter(Boolean)
      : [];
    const sortKey = sanitizeString(req.query.sort, 20) || "newest";
    const limit = parsePositiveInt(req.query.limit, 50, 1, 100);
    const page = parsePositiveInt(req.query.page, 1, 1, 1000);
    const cursorToken = sanitizeString(req.query.cursor || "", 300);
    const useCursorEnvelope = Boolean(cursorToken) || req.query.paginated === "true";

    if (cursorToken && !decodeCursor(cursorToken)) {
      return res.status(400).json({ message: "Invalid pagination cursor" });
    }

    const filter = buildMetadataFilter({
      category,
      publisher,
      author,
      dateFrom,
      dateTo,
      country,
      state,
      city,
      entity,
      topic,
      language,
      languages
    });

    // Hybrid search (0.6 semantic + 0.4 keyword) when sort=hybrid and keyword is provided
    if (sortKey === "hybrid" && keyword) {
      const cacheKey = `search:hybrid:${JSON.stringify({ keyword, limit, page, category, publisher, state, city, language, languages })}`;
      const { value: hybridResult } = await cacheService.wrap(
        cacheKey,
        () =>
          hybridSearch({
            query: keyword,
            limit,
            page,
            category,
            publisher,
            author,
            dateFrom,
            dateTo,
            country,
            state,
            city,
            entity,
            topic,
            language,
            languages
          }),
        { ttlSeconds: CACHE_TTLS.search, tags: ["search", "news"] }
      );
      return res.json(hybridResult.results);
    }

    // Direct semantic sort when sort=semantic and keyword is provided
    if (sortKey === "semantic" && keyword) {
      const cacheKey = `search:semantic:${JSON.stringify({ keyword, limit, category, publisher, state, city, language, languages })}`;
      const { value: semResult } = await cacheService.wrap(
        cacheKey,
        () =>
          semanticSearch({
            query: keyword,
            limit,
            category,
            publisher,
            author,
            dateFrom,
            dateTo,
            country,
            state,
            city,
            entity,
            topic,
            language,
            languages
          }),
        { ttlSeconds: CACHE_TTLS.search, tags: ["search", "news"] }
      );
      return res.json(semResult.results);
    }

    if (keyword) {
      const { allTerms } = transliterateToRegionalTerms(keyword);
      const tokens = (allTerms.length > 0 ? allTerms : keyword.split(/\s+/).filter(Boolean)).slice(0, 14);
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

    // Keyset (cursor) pagination path (avoids O(N) skip() on deep pages)
    const cursorSpec = CURSOR_SORT_SPEC[sortKey] || CURSOR_SORT_SPEC.newest;
    if (useCursorEnvelope) {
      const queryFilter = { ...filter };
      if (cursorToken) {
        const keysetCond = buildKeysetFilter({
          sortField: cursorSpec.sortField,
          direction: cursorSpec.direction,
          cursorToken,
          idField: "_id"
        });
        if (keysetCond) {
          queryFilter.$and = [...(queryFilter.$and || []), keysetCond];
        }
      }

      const feedCacheKey = `feed:cursor:${JSON.stringify({ sortKey, limit, cursorToken, category, keyword, publisher, state, city, language, languages })}`;
      const { value: paged } = await cacheService.wrap(
        feedCacheKey,
        async () => {
          const docs = await News.find(queryFilter)
            .select("-embedding -fullText")
            .sort(SORT_MAP[sortKey] || SORT_MAP.newest)
            .limit(limit + 1)
            .lean();
          return finalizeCursorPage(docs, {
            limit,
            sortField: cursorSpec.sortField,
            idField: "_id",
            valueType: cursorSpec.valueType
          });
        },
        { ttlSeconds: CACHE_TTLS.feed, tags: ["feeds", "news"] }
      );

      if (paged.nextCursor) {
        res.setHeader("X-Next-Cursor", paged.nextCursor);
      }
      return res.json(paged);
    }

    const feedCacheKey = `feed:list:${JSON.stringify({ sortKey, limit, page, category, keyword, publisher, author, dateFrom, dateTo, country, state, city, entity, topic, language, languages })}`;
    const { value: news } = await cacheService.wrap(
      feedCacheKey,
      async () => {
        let rows = await News.find(filter)
          .select("-embedding -fullText")
          .sort(SORT_MAP[sortKey] || SORT_MAP.newest)
          .skip((page - 1) * limit)
          .limit(limit)
          .lean();

        if (sortKey === "relevance" && keyword) {
          const terms = keyword.toLowerCase().split(/\s+/).filter(Boolean);
          rows = rows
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
        return rows;
      },
      { ttlSeconds: CACHE_TTLS.feed, tags: ["feeds", "news"] }
    );

    res.json(news);
  } catch (error) {
    next(error);
  }
}

export async function semanticSearchNews(req, res, next) {
  try {
    const q = sanitizeString(req.query.q || req.query.query || "", 300);
    if (q.length < 2) {
      return res.status(400).json({ message: "Query parameter 'q' must be at least 2 characters" });
    }

    const limit = parsePositiveInt(req.query.limit, 10, 1, 50);
    const category = sanitizeString(req.query.category, 60);
    const publisher = sanitizeString(req.query.publisher, 100);
    const author = sanitizeString(req.query.author, 100);
    const dateFrom = sanitizeString(req.query.dateFrom, 40);
    const dateTo = sanitizeString(req.query.dateTo, 40);
    const country = sanitizeString(req.query.country, 80);
    const state = sanitizeString(req.query.state, 80);
    const city = sanitizeString(req.query.city, 80);
    const entity = sanitizeString(req.query.entity, 120);
    const topic = sanitizeString(req.query.topic, 80);
    const language = sanitizeString(req.query.language, 16);
    const rawLanguages = sanitizeString(req.query.languages, 80);
    const languages = rawLanguages
      ? rawLanguages.split(",").map(s => s.trim().toLowerCase()).filter(Boolean)
      : [];
    const modeRaw = sanitizeString(req.query.mode || "semantic", 20).toLowerCase();
    const mode = modeRaw === "hybrid" ? "hybrid" : "semantic";

    const searchCacheKey = `search:${mode}:${JSON.stringify({ q, limit, category, publisher, state, city, topic, entity, language, languages })}`;
    const { value: result } = await cacheService.wrap(
      searchCacheKey,
      () =>
        semanticSearch({
          query: q,
          limit,
          category,
          publisher,
          author,
          dateFrom,
          dateTo,
          country,
          state,
          city,
          entity,
          topic,
          language,
          languages,
          mode
        }),
      { ttlSeconds: CACHE_TTLS.search, tags: ["search", "news"] }
    );

    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function getRelatedNews(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    if (!isValidId(newsId)) {
      return res.status(400).json({ message: "Invalid newsId format" });
    }

    const limit = parsePositiveInt(req.query.limit, 5, 1, 20);
    const related = await findRelatedArticles(newsId, { limit });
    if (!related) {
      return res.status(404).json({ message: "News not found" });
    }
    return res.json(related);
  } catch (error) {
    return next(error);
  }
}

export async function getArticleFactCheck(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    if (!isValidId(newsId)) {
      return res.status(400).json({ message: "Invalid newsId format" });
    }

    const article = await News.findOne({ newsId }).lean();
    if (!article) return res.status(404).json({ message: "News not found" });

    const evaluated = await evaluateArticleCredibility(article);

    // Persist refreshed breakdown/claims/factChecks without clobbering any active editor override
    await News.updateOne(
      { newsId },
      {
        $set: {
          "credibility.score": evaluated.score,
          "credibility.computedScore": evaluated.computedScore,
          "credibility.label": evaluated.label,
          "credibility.flags": evaluated.flags,
          "credibility.corroborationScore": evaluated.corroborationScore,
          "credibility.corroboratingPublishers": evaluated.corroboratingPublishers,
          "credibility.claims": evaluated.claims,
          "credibility.factChecks": evaluated.factChecks,
          "credibility.breakdown": evaluated.breakdown,
          "credibility.urlChecks": evaluated.urlChecks
        }
      }
    );

    return res.json({
      newsId: article.newsId,
      title: article.title,
      source: article.source,
      credibility: evaluated
    });
  } catch (error) {
    return next(error);
  }
}

export async function pinFactCheckOverride(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    if (!isValidId(newsId)) {
      return res.status(400).json({ message: "Invalid newsId format" });
    }

    const updated = await applyEditorOverride(newsId, {
      verdict: req.body?.verdict,
      score: req.body?.score,
      note: req.body?.note,
      actor: req.authUser
    });

    if (!updated) return res.status(404).json({ message: "News not found" });
    await recordAuditEvent({
      req,
      action: "factcheck_override",
      targetType: "news",
      targetId: newsId,
      diff: { verdict: updated.credibility?.editorOverride?.verdict, score: updated.credibility?.score }
    });
    return res.json({
      message: "Editorial credibility verdict pinned",
      newsId: updated.newsId,
      credibility: updated.credibility
    });
  } catch (error) {
    return next(error);
  }
}

export async function removeFactCheckOverride(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    if (!isValidId(newsId)) {
      return res.status(400).json({ message: "Invalid newsId format" });
    }

    const updated = await clearEditorOverride(newsId, {
      actor: req.authUser,
      note: req.body?.note || "Editorial override cleared"
    });

    if (!updated) return res.status(404).json({ message: "News not found" });
    await recordAuditEvent({
      req,
      action: "factcheck_override",
      targetType: "news",
      targetId: newsId,
      diff: { verdict: updated.credibility?.editorOverride?.verdict, score: updated.credibility?.score }
    });
    return res.json({
      message: "Editorial override cleared",
      newsId: updated.newsId,
      credibility: updated.credibility
    });
  } catch (error) {
    return next(error);
  }
}

export async function getNewsById(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    if (!isValidId(newsId)) {
      return res.status(400).json({ message: "Invalid newsId format" });
    }

    const news = await News.findOne({ newsId }).select("-embedding").lean();
    if (!news) return res.status(404).json({ message: "News not found" });
    if (
      (news.takedown?.status === "unpublished" || news.moderationStatus === "removed") &&
      req.query?.includeTakenDown !== "true"
    ) {
      return res.status(410).json({
        message: "This article has been unpublished by editorial moderation.",
        takedown: news.takedown || { status: "unpublished" }
      });
    }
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
    const rawImageUrl = req.body?.imageUrl === undefined ? "" : req.body.imageUrl;
    const safeImageUrl = rawImageUrl ? sanitizeHttpUrl(rawImageUrl) : "";

    if (title.length < 5) {
      return res.status(400).json({ message: "Title must be at least 5 characters" });
    }
    if (!safeUrl) {
      return res.status(400).json({ message: "URL must start with http:// or https://" });
    }
    if (rawImageUrl && !safeImageUrl) {
      return res.status(400).json({ message: "imageUrl must start with http:// or https://" });
    }

    let publishedDate = new Date();
    let missingPublishDate = false;
    if (req.body?.publishedAt !== undefined && req.body?.publishedAt !== "") {
      const parsed = new Date(req.body.publishedAt);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ message: "Invalid publishedAt date" });
      }
      publishedDate = parsed;
    } else if (req.body?.missingPublishDate === true) {
      missingPublishDate = true;
    }

    const publisherDoc = await Publisher.findOne({ name: source }).lean();
    const newsId = `N${Date.now()}${Math.floor(Math.random() * 100)}`;
    const analysis = analyzeArticle(title, description, {
      content,
      url: safeUrl,
      sourceCredibility: publisherDoc?.reputation ?? publisherDoc?.credibilityScore ?? 82
    });

    const [embedded, intelligence] = await Promise.all([
      generateArticleEmbedding({
        title,
        description,
        content,
        keywords: analysis.keywords,
        category: analysis.category
      }),
      extractArticleIntelligence({
        title,
        description,
        content,
        author,
        keywords: analysis.keywords,
        category: analysis.category
      })
    ]);

    const langInfo = detectLanguage(`${title} ${description} ${content}`);
    const cluster = await assignClusterForArticle({
      newsId,
      title,
      description,
      language: langInfo.language,
      keywords: analysis.keywords,
      embedding: embedded.vector
    });

    const credibilityEval = await evaluateArticleCredibility(
      {
        newsId,
        title,
        description,
        content,
        author,
        source,
        url: safeUrl,
        imageUrl: safeImageUrl === "#" ? "" : safeImageUrl,
        publishedAt: missingPublishDate ? null : publishedDate,
        missingPublishDate,
        clusterId: cluster.clusterId,
        entities: intelligence.entities,
        keywords: analysis.keywords,
        embedding: embedded.vector
      },
      { publisherDoc }
    );

    const news = await News.create({
      newsId,
      title,
      description,
      content,
      author,
      source,
      language: langInfo.language,
      publisherId: publisherDoc?.publisherId || "",
      url: safeUrl,
      imageUrl: safeImageUrl === "#" ? "" : safeImageUrl,
      publishedAt: publishedDate,
      clusterId: cluster.clusterId,
      embedding: embedded.vector,
      embeddingModel: embedded.model,
      entities: intelligence.entities,
      topics: intelligence.topics,
      geo: intelligence.geo,
      ...analysis,
      credibility: credibilityEval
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
      const baseUrl = req.get("host") ? `${req.protocol || "http"}://${req.get("host")}` : "http://localhost:5000";
      dispatchBreakingNews(news.toObject(), { baseUrl }).catch(() => {});
      dispatchWebhookEvent("article.breaking", {
        newsId: news.newsId,
        title: news.title,
        source: news.source,
        category: news.category,
        url: news.url,
        publishedAt: news.publishedAt
      }).catch(() => {});
    }

    if (cluster?.matchedExisting) {
      dispatchWebhookEvent("cluster.updated", {
        clusterId: cluster.clusterId,
        newsId: news.newsId,
        title: news.title,
        source: news.source
      }).catch(() => {});
    }

    await cacheService.invalidateTags(["feeds", "trending", "digests", "search", "news"]);

    const { embedding: _omitEmbedding, ...newsPayload } = news.toObject();
    return res.status(201).json(newsPayload);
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
      Comment.deleteMany({ newsId }),
      cacheService.invalidateTags(["feeds", "trending", "digests", "search", "news", `news:${newsId}`]),
      recordAuditEvent({
        req,
        action: "article_delete",
        targetType: "news",
        targetId: newsId,
        diff: { title: deleted.title, source: deleted.source }
      })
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
