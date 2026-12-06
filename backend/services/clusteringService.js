import News from "../models/News.js";

const TOKEN_STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "over", "after", "new"]);

function tokenize(text = "") {
  return new Set(
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(w => w.length >= 3 && !TOKEN_STOP.has(w))
  );
}

/**
 * Compute Jaccard token similarity between two articles (0..1).
 */
export function computeArticleSimilarity(a, b) {
  const setA = tokenize(`${a.title} ${a.description} ${(a.keywords || []).join(" ")}`);
  const setB = tokenize(`${b.title} ${b.description} ${(b.keywords || []).join(" ")}`);
  if (!setA.size || !setB.size) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union ? Number((intersection / union).toFixed(3)) : 0;
}

/**
 * Assign a clusterId to a newly created article by checking similarity against recent articles.
 */
export async function assignClusterForArticle(candidate) {
  const recent = await News.find({ moderationStatus: { $ne: "removed" } })
    .sort({ publishedAt: -1 })
    .limit(60)
    .lean();

  let bestMatch = null;
  let bestScore = 0;

  for (const item of recent) {
    if (item.newsId === candidate.newsId) continue;
    const sim = computeArticleSimilarity(candidate, item);
    if (sim > bestScore) {
      bestScore = sim;
      bestMatch = item;
    }
  }

  if (bestMatch && bestScore >= 0.28) {
    const clusterId = bestMatch.clusterId || `CL-${bestMatch.newsId}`;
    if (!bestMatch.clusterId) {
      await News.updateOne({ newsId: bestMatch.newsId }, { $set: { clusterId } });
    }
    return { clusterId, similarity: bestScore, matchedWith: bestMatch.newsId };
  }

  return { clusterId: `CL-${candidate.newsId}`, similarity: 0, matchedWith: null };
}

/**
 * Build chronological story evolution timeline and cross-publisher comparison for a cluster or list of articles.
 */
export function compareArticles(articles = []) {
  if (!articles.length) {
    return { sharedKeywords: [], coverageCount: 0, articles: [], timeline: [], differences: [] };
  }

  const sorted = [...articles].sort(
    (a, b) => new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime()
  );

  const keywordFreq = new Map();
  for (const art of sorted) {
    const seen = new Set();
    for (const kw of art.keywords || []) {
      const norm = String(kw).trim();
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      keywordFreq.set(norm, (keywordFreq.get(norm) || 0) + 1);
    }
  }

  const sharedKeywords = [...keywordFreq.entries()]
    .filter(([, count]) => count >= Math.min(2, sorted.length))
    .map(([kw]) => kw);

  const differences = sorted.map(art => {
    const uniqueKeywords = (art.keywords || []).filter(k => !sharedKeywords.includes(k));
    return {
      newsId: art.newsId,
      title: art.title,
      source: art.source,
      publishedAt: art.publishedAt,
      sentiment: art.sentiment || "Neutral",
      emotion: art.emotion || "Neutral",
      bias: art.bias || { score: 15, label: "Factual / Neutral" },
      credibility: art.credibility || { score: 80, label: "Corroborated" },
      summaryShort: art.summaries?.short || art.description || art.title,
      uniqueAngles: uniqueKeywords
    };
  });

  const timeline = sorted.map((art, index) => ({
    step: index + 1,
    newsId: art.newsId,
    title: art.title,
    source: art.source,
    publishedAt: art.publishedAt,
    summary: art.summaries?.short || art.description || ""
  }));

  return {
    coverageCount: sorted.length,
    sharedKeywords,
    differences,
    timeline
  };
}
