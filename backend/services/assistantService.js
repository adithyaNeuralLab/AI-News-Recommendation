import News from "../models/News.js";
import { compareArticles } from "./clusteringService.js";
import { escapeRegExp } from "../middleware/validate.js";

/**
 * Answer conversational questions grounded in an article, its news cluster, or related MongoDB articles.
 */
export async function answerAssistantQuery({ question, newsId = "", userInterests = [] }) {
  const cleanQuestion = String(question || "").trim();
  const lower = cleanQuestion.toLowerCase();

  let primaryArticle = null;
  if (newsId) {
    primaryArticle = await News.findOne({ newsId }).lean();
  }

  let relatedArticles = [];
  if (primaryArticle?.clusterId) {
    relatedArticles = await News.find({
      clusterId: primaryArticle.clusterId,
      moderationStatus: { $ne: "removed" }
    })
      .sort({ publishedAt: -1 })
      .limit(6)
      .lean();
  }

  if (relatedArticles.length <= 1) {
    const terms = cleanQuestion
      .replace(/[^a-z0-9\s]/gi, " ")
      .split(/\s+/)
      .filter(w => w.length >= 4)
      .slice(0, 4);

    if (terms.length > 0) {
      const pattern = terms.map(escapeRegExp).join("|");
      relatedArticles = await News.find({
        moderationStatus: { $ne: "removed" },
        $or: [
          { title: { $regex: pattern, $options: "i" } },
          { description: { $regex: pattern, $options: "i" } },
          { keywords: { $regex: pattern, $options: "i" } }
        ]
      })
        .sort({ publishedAt: -1 })
        .limit(5)
        .lean();
    }
  }

  if (!primaryArticle && relatedArticles.length > 0) {
    primaryArticle = relatedArticles[0];
  }

  // Compare intent
  if (/\b(compare|difference|sources|bias|perspectives|publishers)\b/.test(lower) && relatedArticles.length > 0) {
    const comparison = compareArticles(relatedArticles);
    const lines = comparison.differences.map(
      d => `- **${d.source}**: ${d.sentiment} (${d.bias.label}, credibility ${d.credibility.score}/100) — "${d.title}"`
    );
    return {
      answer: `Cross-source comparison across ${comparison.coverageCount} article(s):\n${lines.join("\n")}`,
      citations: relatedArticles.map(a => ({ newsId: a.newsId, title: a.title, source: a.source })),
      suggestedFollowUps: [
        "Summarize the key facts in bullet points",
        "Check credibility and bias risks",
        "What related topics should I read next?"
      ]
    };
  }

  // Credibility / fact-check intent
  if (/\b(fake|credib|trust|verify|reliable|fact|bias)\b/.test(lower) && primaryArticle) {
    const cred = primaryArticle.credibility || { score: 80, label: "Corroborated", flags: [] };
    const bias = primaryArticle.bias || { score: 15, label: "Factual / Neutral", indicators: [] };
    return {
      answer: `Credibility check for "${primaryArticle.title}" (${primaryArticle.source}):\n• Reliability: ${cred.label} (${cred.score}/100) — ${(cred.flags || []).join("; ")}\n• Neutrality: ${bias.label} (${bias.score}/100 bias index) — ${(bias.indicators || []).join("; ")}`,
      citations: [{ newsId: primaryArticle.newsId, title: primaryArticle.title, source: primaryArticle.source }],
      suggestedFollowUps: [
        "Compare this with other publishers",
        "Give me a detailed summary",
        "Translate summary to Kannada or Hindi"
      ]
    };
  }

  // Summary / explain intent
  if (primaryArticle) {
    const detailed = primaryArticle.summaries?.detailed || primaryArticle.description || primaryArticle.title;
    const kw = (primaryArticle.keywords || []).join(", ");
    const relatedTitles = relatedArticles
      .filter(a => a.newsId !== primaryArticle.newsId)
      .slice(0, 3)
      .map(a => `${a.title} (${a.source})`);

    let answer = `Based on "${primaryArticle.title}" (${primaryArticle.source}): ${detailed}`;
    if (kw) answer += `\n\nKey concepts: ${kw}.`;
    if (relatedTitles.length) {
      answer += `\n\nRelated coverage: ${relatedTitles.join(" • ")}`;
    }

    return {
      answer,
      citations: [
        { newsId: primaryArticle.newsId, title: primaryArticle.title, source: primaryArticle.source },
        ...relatedArticles
          .filter(a => a.newsId !== primaryArticle.newsId)
          .slice(0, 2)
          .map(a => ({ newsId: a.newsId, title: a.title, source: a.source }))
      ],
      suggestedFollowUps: [
        "Is this source credible and unbiased?",
        "Compare perspectives across sources",
        `How does this relate to ${userInterests[0] || primaryArticle.category}?`
      ]
    };
  }

  return {
    answer: `I couldn't find a specific matching article in the current catalog for "${cleanQuestion}". Try opening Quick Read on an article or searching for topics like AI, Cloud, Cricket, Space, or Health.`,
    citations: [],
    suggestedFollowUps: [
      "Summarize the top Technology story",
      "Check credibility of the latest Business news",
      "Compare Science articles"
    ]
  };
}
