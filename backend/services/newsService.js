import News from "../models/News.js";
import { analyzeArticle } from "../utils/ai.js";
import { assignClusterForArticle } from "./clusteringService.js";
import { generateArticleEmbedding } from "./embeddingService.js";
import { extractArticleIntelligence } from "./entityService.js";
import { evaluateArticleCredibility } from "./factCheckService.js";
import { detectLanguage } from "./languageService.js";
import { emitNotification } from "./eventBus.js";
import { sanitizeHttpUrl, sanitizeString } from "../middleware/validate.js";

function makeId() {
  return `N${Date.now()}${Math.floor(Math.random() * 10000)}`;
}

/**
 * Fetch live headlines from NewsAPI using header-based authentication and deduplication.
 */
export async function fetchLiveNews() {
  const apiKey = (process.env.NEWS_API_KEY || "").trim();
  if (!apiKey) {
    const err = new Error("NEWS_API_KEY is not configured in .env. Use RSS Sync or publish custom articles.");
    err.status = 400;
    throw err;
  }

  const endpoint = "https://newsapi.org/v2/top-headlines?country=us&pageSize=20";
  const response = await fetch(endpoint, {
    headers: {
      "X-Api-Key": apiKey,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(10000)
  });

  const data = await response.json();

  if (!response.ok) {
    const err = new Error(data.message || "NewsAPI request failed");
    err.status = 502;
    throw err;
  }

  const articles = (data.articles || []).filter(
    a => a?.title && a.title !== "[Removed]"
  );

  let inserted = 0;

  for (const article of articles) {
    const title = sanitizeString(article.title, 300);
    const description = sanitizeString(article.description || "", 2000);
    const content = sanitizeString(article.content || "", 12000);
    const safeUrl = sanitizeHttpUrl(article.url || "#") || "#";

    const existing = await News.findOne({
      $or: [{ title }, ...(safeUrl !== "#" ? [{ url: safeUrl }] : [])]
    }).lean();

    if (existing) continue;

    const newsId = makeId();
    const analysis = analyzeArticle(title, description, { content, url: safeUrl });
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
        author: sanitizeString(article.author || "Staff Reporter", 120) || "Staff Reporter",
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

    const resolvedAuthor = sanitizeString(article.author || "Staff Reporter", 120) || "Staff Reporter";
    const resolvedSource = sanitizeString(article.source?.name || "NewsAPI", 120) || "NewsAPI";
    const resolvedPubDate = article.publishedAt ? new Date(article.publishedAt) : null;
    const safeImageUrl = article.urlToImage ? (sanitizeHttpUrl(article.urlToImage) || "") : "";

    const credibilityEval = await evaluateArticleCredibility({
      newsId,
      title,
      description,
      content,
      author: resolvedAuthor,
      source: resolvedSource,
      url: safeUrl,
      imageUrl: safeImageUrl === "#" ? "" : safeImageUrl,
      publishedAt: resolvedPubDate,
      missingPublishDate: !resolvedPubDate,
      clusterId: cluster.clusterId,
      entities: intelligence.entities,
      keywords: analysis.keywords,
      embedding: embedded.vector
    });

    const created = await News.create({
      newsId,
      title,
      description,
      content,
      author: resolvedAuthor,
      source: resolvedSource,
      language: langInfo.language,
      url: safeUrl,
      imageUrl: safeImageUrl === "#" ? "" : safeImageUrl,
      clusterId: cluster.clusterId,
      embedding: embedded.vector,
      embeddingModel: embedded.model,
      entities: intelligence.entities,
      topics: intelligence.topics,
      geo: intelligence.geo,
      publishedAt: resolvedPubDate || new Date(),
      ...analysis,
      credibility: credibilityEval
    });

    if (created.isBreaking) {
      await emitNotification({
        type: "breaking",
        title: `Breaking: ${created.title}`,
        message: `${created.source} • ${created.summaries?.short || description}`,
        newsId: created.newsId
      });
    }

    inserted++;
  }

  return inserted;
}
