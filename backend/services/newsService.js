import News from "../models/News.js";
import { analyzeArticle } from "../utils/ai.js";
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
    const err = new Error("NEWS_API_KEY is not configured in .env. Add a free NewsAPI key or use seeded & custom articles.");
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
    const safeUrl = sanitizeHttpUrl(article.url || "#") || "#";

    const existing = await News.findOne({
      $or: [{ title }, ...(safeUrl !== "#" ? [{ url: safeUrl }] : [])]
    }).lean();

    if (existing) continue;

    const analysis = analyzeArticle(title, description);

    await News.create({
      newsId: makeId(),
      title,
      description,
      source: sanitizeString(article.source?.name || "NewsAPI", 120) || "NewsAPI",
      url: safeUrl,
      publishedAt: article.publishedAt ? new Date(article.publishedAt) : new Date(),
      ...analysis
    });

    inserted++;
  }

  return inserted;
}
