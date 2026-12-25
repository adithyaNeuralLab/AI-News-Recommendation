import News from "../models/News.js";
import { escapeRegExp } from "../middleware/validate.js";
import { logger } from "../utils/logger.js";
import { computeArticleSimilarity } from "./clusteringService.js";
import {
  cosineSimilarity,
  generateArticleEmbedding,
  generateEmbedding
} from "./embeddingService.js";
import {
  transliterateToRegionalTerms,
  VALID_LANGUAGE_CODES
} from "./languageService.js";

export { cosineSimilarity };

export const HYBRID_SEMANTIC_WEIGHT = 0.6;
export const HYBRID_KEYWORD_WEIGHT = 0.4;

function stripEmbedding(doc) {
  if (!doc || typeof doc !== "object") return doc;
  const { embedding, ...rest } = doc;
  return rest;
}

/**
 * Build MongoDB metadata filter shared across keyword, semantic, and hybrid search.
 */
export function buildMetadataFilter({
  category = "",
  publisher = "",
  author = "",
  dateFrom = "",
  dateTo = "",
  country = "",
  state = "",
  city = "",
  entity = "",
  topic = "",
  language = "",
  languages = []
} = {}) {
  const filter = {
    moderationStatus: { $ne: "removed" },
    "takedown.status": { $ne: "unpublished" }
  };

  if (category && category !== "All") {
    filter.category = category;
  }
  if (publisher && publisher !== "All") {
    filter.source = { $regex: escapeRegExp(publisher), $options: "i" };
  }
  if (author) {
    filter.author = { $regex: escapeRegExp(author), $options: "i" };
  }
  if (country && country !== "All") {
    filter["geo.country"] = { $regex: `^${escapeRegExp(country)}$`, $options: "i" };
  }
  if (state && state !== "All") {
    filter["geo.state"] = { $regex: `^${escapeRegExp(state)}$`, $options: "i" };
  }
  if (city && city !== "All") {
    filter["geo.city"] = { $regex: `^${escapeRegExp(city)}$`, $options: "i" };
  }
  if (entity) {
    filter["entities.normalized"] = String(entity).trim().toLowerCase();
  }
  if (topic) {
    filter.topics = { $regex: escapeRegExp(topic), $options: "i" };
  }

  const normalizedLangs = [];
  if (language && language !== "All") {
    const cleanLang = String(language).trim().toLowerCase();
    if (VALID_LANGUAGE_CODES.includes(cleanLang)) normalizedLangs.push(cleanLang);
  }
  if (Array.isArray(languages)) {
    for (const l of languages) {
      const cleanLang = String(l || "").trim().toLowerCase();
      if (VALID_LANGUAGE_CODES.includes(cleanLang) && !normalizedLangs.includes(cleanLang)) {
        normalizedLangs.push(cleanLang);
      }
    }
  }
  if (normalizedLangs.length === 1) {
    filter.language = normalizedLangs[0];
  } else if (normalizedLangs.length > 1) {
    filter.language = { $in: normalizedLangs };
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

  return filter;
}

/**
 * Compute a normalized [0, 1] keyword relevance score for an article against a query.
 */
export function computeKeywordScore(article = {}, query = "") {
  const cleanQuery = String(query || "").trim().toLowerCase();
  if (!cleanQuery) return 0;

  const { originalTokens, regionalAdditions } = transliterateToRegionalTerms(cleanQuery);
  const terms = originalTokens.slice(0, 10);

  if (terms.length === 0) return 0;

  const title = String(article.title || "").toLowerCase();
  const description = String(article.description || "").toLowerCase();
  const content = String(article.content || "").toLowerCase();
  const keywords = Array.isArray(article.keywords)
    ? article.keywords.join(" ").toLowerCase()
    : "";
  const sourceAndAuthor = `${article.source || ""} ${article.author || ""}`.toLowerCase();

  let points = 0;
  let matchedTerms = 0;

  for (const term of terms) {
    if (title.includes(term)) {
      points += 3;
      matchedTerms++;
    } else if (keywords.includes(term)) {
      points += 2;
      matchedTerms++;
    } else if (description.includes(term) || sourceAndAuthor.includes(term) || content.includes(term)) {
      points += 1;
      matchedTerms++;
    }
  }

  // Transliterated native-script matches (e.g., typing "bengaluru" finds "ಬೆಂಗಳೂರು")
  for (const nativeTerm of regionalAdditions) {
    const lowNative = nativeTerm.toLowerCase();
    if (title.includes(lowNative)) {
      points += 3;
      matchedTerms++;
      break;
    } else if (description.includes(lowNative) || content.includes(lowNative) || keywords.includes(lowNative)) {
      points += 2;
      matchedTerms++;
      break;
    }
  }

  if (matchedTerms === 0) return 0;

  // Phrase bonus when the full query appears verbatim
  if (terms.length > 1 && title.includes(cleanQuery)) {
    points += 1.5;
  } else if (terms.length > 1 && description.includes(cleanQuery)) {
    points += 0.75;
  }

  const maxPoints = terms.length * 3 + (terms.length > 1 ? 1.5 : 0);
  return Number(Math.min(1, points / maxPoints).toFixed(4));
}

/**
 * Blend semantic similarity (0.6) and keyword score (0.4) into a normalized hybrid score.
 */
export function computeHybridScore(semanticScore, keywordScore) {
  const sem = Math.max(0, Math.min(1, Number(semanticScore) || 0));
  const kw = Math.max(0, Math.min(1, Number(keywordScore) || 0));
  return Number((HYBRID_SEMANTIC_WEIGHT * sem + HYBRID_KEYWORD_WEIGHT * kw).toFixed(4));
}

/**
 * Pure in-memory ranking of pre-embedded articles by cosine similarity.
 */
export function rankArticlesBySemanticSimilarity(
  queryVector,
  articles = [],
  { limit = 10, minScore = 0.05 } = {}
) {
  if (!Array.isArray(queryVector) || queryVector.length === 0) return [];

  const scored = [];
  for (const article of articles) {
    if (!Array.isArray(article.embedding) || article.embedding.length !== queryVector.length) {
      continue;
    }
    const rawCosine = cosineSimilarity(queryVector, article.embedding);
    const semanticScore = Number(Math.max(0, rawCosine).toFixed(4));
    if (semanticScore < minScore) continue;

    scored.push({
      ...stripEmbedding(article),
      semanticScore,
      searchMode: "semantic"
    });
  }

  scored.sort(
    (a, b) =>
      b.semanticScore - a.semanticScore ||
      new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime()
  );

  return scored.slice(0, limit);
}

/**
 * Pure in-memory hybrid ranking combining 0.6 * semanticScore + 0.4 * keywordScore.
 */
export function rankArticlesHybrid(
  query,
  queryVector,
  articles = [],
  { limit = 20, page = 1, minSemantic = 0.05 } = {}
) {
  const scored = [];

  for (const article of articles) {
    const keywordScore = computeKeywordScore(article, query);
    const hasVector =
      Array.isArray(queryVector) &&
      queryVector.length > 0 &&
      Array.isArray(article.embedding) &&
      article.embedding.length === queryVector.length;

    const semanticScore = hasVector
      ? Number(Math.max(0, cosineSimilarity(queryVector, article.embedding)).toFixed(4))
      : 0;

    if (keywordScore <= 0 && semanticScore < minSemantic) continue;

    const hybridScore = computeHybridScore(semanticScore, keywordScore);
    scored.push({
      ...stripEmbedding(article),
      semanticScore,
      keywordScore,
      hybridScore,
      searchMode: "hybrid"
    });
  }

  scored.sort(
    (a, b) =>
      b.hybridScore - a.hybridScore ||
      b.semanticScore - a.semanticScore ||
      new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime()
  );

  const offset = (Math.max(1, page) - 1) * limit;
  return scored.slice(offset, offset + limit);
}

async function resolveArticleVectors(articles, targetDim, targetModel) {
  const resolved = [];
  for (const article of articles) {
    const validExisting =
      Array.isArray(article.embedding) &&
      article.embedding.length === targetDim &&
      (!targetModel || !article.embeddingModel || article.embeddingModel === targetModel);

    if (validExisting) {
      resolved.push(article);
    } else {
      const embedded = await generateArticleEmbedding(article);
      resolved.push({
        ...article,
        embedding: embedded.vector,
        embeddingModel: embedded.model
      });
    }
  }
  return resolved;
}

async function tryAtlasVectorSearch({ queryVector, limit, filter, excludeNewsId = "" }) {
  const indexName = (process.env.ATLAS_VECTOR_INDEX || "").trim();
  if (!indexName || !Array.isArray(queryVector) || queryVector.length === 0) {
    return null;
  }

  const candidateLimit = Math.min(Math.max(limit * 4, 25), 150);
  const numCandidates = Math.min(Math.max(candidateLimit * 5, 100), 1000);
  const postMatch = { ...filter };
  if (excludeNewsId) {
    postMatch.newsId = { $ne: excludeNewsId };
  }

  const pipeline = [
    {
      $vectorSearch: {
        index: indexName,
        path: "embedding",
        queryVector,
        numCandidates,
        limit: candidateLimit
      }
    },
    {
      $addFields: {
        semanticScore: { $meta: "vectorSearchScore" }
      }
    },
    { $match: postMatch },
    { $project: { embedding: 0 } },
    { $limit: limit }
  ];

  try {
    const docs = await News.aggregate(pipeline);
    return docs.map(doc => ({
      ...doc,
      semanticScore: Number(Math.max(0, Math.min(1, Number(doc.semanticScore) || 0)).toFixed(4))
    }));
  } catch (err) {
    logger.warn("atlas_vector_search_fallback", {
      indexName,
      reason: err.message
    });
    return null;
  }
}

/**
 * Semantic vector search over News articles (Atlas $vectorSearch when configured,
 * otherwise in-memory cosine similarity with graceful fallback).
 */
export async function semanticSearch({
  query,
  limit = 10,
  category = "",
  publisher = "",
  author = "",
  dateFrom = "",
  dateTo = "",
  country = "",
  state = "",
  city = "",
  entity = "",
  topic = "",
  language = "",
  languages = [],
  minScore = 0.05,
  mode = "semantic"
} = {}) {
  const cleanQuery = String(query || "").trim();
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 10));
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

  const embeddedQuery = await generateEmbedding(cleanQuery);
  const queryVector = embeddedQuery.vector;

  if (mode === "hybrid") {
    return hybridSearch({
      query: cleanQuery,
      limit: safeLimit,
      page: 1,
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
      precomputedQuery: embeddedQuery
    });
  }

  // Optional MongoDB Atlas $vectorSearch path
  const atlasDocs = await tryAtlasVectorSearch({
    queryVector,
    limit: safeLimit,
    filter
  });

  if (Array.isArray(atlasDocs)) {
    const results = atlasDocs
      .filter(doc => doc.semanticScore >= minScore)
      .map(doc => ({ ...doc, searchMode: "semantic" }));
    return {
      query: cleanQuery,
      mode: "semantic",
      provider: embeddedQuery.provider,
      model: embeddedQuery.model,
      fallback: embeddedQuery.fallback,
      engine: "atlas-vector-search",
      count: results.length,
      results
    };
  }

  // Default in-memory cosine-similarity path
  const candidates = await News.find(filter).sort({ publishedAt: -1 }).lean();
  const withVectors = await resolveArticleVectors(
    candidates,
    queryVector.length,
    embeddedQuery.model
  );
  const results = rankArticlesBySemanticSimilarity(queryVector, withVectors, {
    limit: safeLimit,
    minScore
  });

  return {
    query: cleanQuery,
    mode: "semantic",
    provider: embeddedQuery.provider,
    model: embeddedQuery.model,
    fallback: embeddedQuery.fallback,
    engine: "in-memory",
    count: results.length,
    results
  };
}

/**
 * Hybrid search blending semantic similarity (0.6) and keyword relevance (0.4).
 */
export async function hybridSearch({
  query,
  limit = 50,
  page = 1,
  category = "",
  publisher = "",
  author = "",
  dateFrom = "",
  dateTo = "",
  country = "",
  state = "",
  city = "",
  entity = "",
  topic = "",
  language = "",
  languages = [],
  precomputedQuery = null
} = {}) {
  const cleanQuery = String(query || "").trim();
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
  const safePage = Math.max(1, Math.min(1000, Number(page) || 1));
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

  const embeddedQuery = precomputedQuery || (await generateEmbedding(cleanQuery));
  const queryVector = embeddedQuery.vector;

  // Try Atlas $vectorSearch for candidate retrieval if configured, then blend with keyword matches
  const atlasDocs = await tryAtlasVectorSearch({
    queryVector,
    limit: Math.min(safeLimit * 2, 100),
    filter
  });

  if (Array.isArray(atlasDocs)) {
    const byId = new Map();
    for (const doc of atlasDocs) {
      const keywordScore = computeKeywordScore(doc, cleanQuery);
      const hybridScore = computeHybridScore(doc.semanticScore, keywordScore);
      byId.set(doc.newsId, {
        ...doc,
        keywordScore,
        hybridScore,
        searchMode: "hybrid"
      });
    }

    // Also include direct keyword matches that might not be in the top Atlas candidates
    const tokens = cleanQuery.split(/\s+/).filter(Boolean).slice(0, 6);
    if (tokens.length > 0) {
      const tokenRegex = tokens.map(escapeRegExp).join("|");
      const kwDocs = await News.find({
        ...filter,
        $or: [
          { title: { $regex: tokenRegex, $options: "i" } },
          { description: { $regex: tokenRegex, $options: "i" } },
          { keywords: { $regex: tokenRegex, $options: "i" } }
        ]
      })
        .select("-embedding")
        .limit(safeLimit)
        .lean();

      for (const doc of kwDocs) {
        if (byId.has(doc.newsId)) continue;
        const keywordScore = computeKeywordScore(doc, cleanQuery);
        if (keywordScore <= 0) continue;
        byId.set(doc.newsId, {
          ...doc,
          semanticScore: 0,
          keywordScore,
          hybridScore: computeHybridScore(0, keywordScore),
          searchMode: "hybrid"
        });
      }
    }

    const sorted = [...byId.values()].sort(
      (a, b) =>
        b.hybridScore - a.hybridScore ||
        b.semanticScore - a.semanticScore ||
        new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime()
    );
    const offset = (safePage - 1) * safeLimit;
    const results = sorted.slice(offset, offset + safeLimit);

    return {
      query: cleanQuery,
      mode: "hybrid",
      provider: embeddedQuery.provider,
      model: embeddedQuery.model,
      fallback: embeddedQuery.fallback,
      engine: "atlas-vector-search",
      count: results.length,
      results
    };
  }

  const candidates = await News.find(filter).sort({ publishedAt: -1 }).lean();
  const withVectors = await resolveArticleVectors(
    candidates,
    queryVector.length,
    embeddedQuery.model
  );
  const results = rankArticlesHybrid(cleanQuery, queryVector, withVectors, {
    limit: safeLimit,
    page: safePage
  });

  return {
    query: cleanQuery,
    mode: "hybrid",
    provider: embeddedQuery.provider,
    model: embeddedQuery.model,
    fallback: embeddedQuery.fallback,
    engine: "in-memory",
    count: results.length,
    results
  };
}

/**
 * Find related articles for a given newsId using embedding similarity
 * (augmenting/replacing Jaccard where embeddings provide stronger signal).
 */
export async function findRelatedArticles(newsId, { limit = 5 } = {}) {
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 5));
  const sourceArticle = await News.findOne({
    newsId,
    moderationStatus: { $ne: "removed" }
  }).lean();

  if (!sourceArticle) return null;

  let sourceVector = Array.isArray(sourceArticle.embedding) ? sourceArticle.embedding : [];
  let sourceModel = sourceArticle.embeddingModel || "";

  if (sourceVector.length === 0) {
    const embedded = await generateArticleEmbedding(sourceArticle);
    sourceVector = embedded.vector;
    sourceModel = embedded.model;
  }

  const baseFilter = { moderationStatus: { $ne: "removed" } };
  const atlasDocs = await tryAtlasVectorSearch({
    queryVector: sourceVector,
    limit: safeLimit + 1,
    filter: baseFilter,
    excludeNewsId: newsId
  });

  if (Array.isArray(atlasDocs) && atlasDocs.length > 0) {
    const related = atlasDocs.slice(0, safeLimit).map(doc => {
      const jaccard = computeArticleSimilarity(sourceArticle, doc);
      const embSim = doc.semanticScore;
      const similarityScore = Number(
        Math.max(embSim, 0.75 * embSim + 0.25 * jaccard).toFixed(4)
      );
      return {
        ...doc,
        similarityScore,
        embeddingSimilarity: embSim,
        jaccardSimilarity: jaccard,
        similarityMethod: "embedding"
      };
    });

    return {
      newsId,
      sourceTitle: sourceArticle.title,
      count: related.length,
      method: "embedding",
      engine: "atlas-vector-search",
      related
    };
  }

  const others = await News.find({
    newsId: { $ne: newsId },
    moderationStatus: { $ne: "removed" }
  })
    .sort({ publishedAt: -1 })
    .lean();

  const withVectors = sourceVector.length > 0
    ? await resolveArticleVectors(others, sourceVector.length, sourceModel)
    : others;

  let usedEmbeddings = false;
  const scored = withVectors.map(candidate => {
    const jaccard = computeArticleSimilarity(sourceArticle, candidate);
    const canUseEmbedding =
      sourceVector.length > 0 &&
      Array.isArray(candidate.embedding) &&
      candidate.embedding.length === sourceVector.length;

    const embSim = canUseEmbedding
      ? Number(Math.max(0, cosineSimilarity(sourceVector, candidate.embedding)).toFixed(4))
      : 0;

    if (canUseEmbedding) usedEmbeddings = true;

    const similarityScore = canUseEmbedding
      ? Number(Math.max(embSim, 0.75 * embSim + 0.25 * jaccard).toFixed(4))
      : jaccard;

    return {
      ...stripEmbedding(candidate),
      similarityScore,
      embeddingSimilarity: embSim,
      jaccardSimilarity: jaccard,
      similarityMethod: canUseEmbedding ? "embedding" : "jaccard"
    };
  });

  scored.sort(
    (a, b) =>
      b.similarityScore - a.similarityScore ||
      b.embeddingSimilarity - a.embeddingSimilarity ||
      new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime()
  );

  const related = scored.slice(0, safeLimit);

  return {
    newsId,
    sourceTitle: sourceArticle.title,
    count: related.length,
    method: usedEmbeddings ? "embedding" : "jaccard",
    engine: "in-memory",
    related
  };
}
