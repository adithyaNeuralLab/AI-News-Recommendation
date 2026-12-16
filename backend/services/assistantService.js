import News from "../models/News.js";
import { compareArticles } from "./clusteringService.js";
import { findRelatedArticles, semanticSearch } from "./searchService.js";
import { escapeRegExp } from "../middleware/validate.js";
import { llmClient } from "./llm/llmClient.js";
import {
  INJECTION_DEFENSE_SYSTEM_RULE,
  stripInjectedInstructions,
  wrapUntrustedArticle
} from "./llm/promptGuard.js";

const DEFAULT_RAG_TOP_K = 4;

/**
 * Retrieve top-k relevant articles using Day 1 embeddings (semanticSearch + related articles),
 * falling back to cluster/keyword lookup if semantic retrieval yields no candidates.
 */
export async function retrieveRagContext({ question, newsId = "", topK = DEFAULT_RAG_TOP_K } = {}) {
  const cleanQuestion = String(question || "").trim();
  const safeTopK = Math.max(1, Math.min(8, Number(topK) || DEFAULT_RAG_TOP_K));
  const byId = new Map();

  let primaryArticle = null;
  if (newsId) {
    primaryArticle = await News.findOne({ newsId, moderationStatus: { $ne: "removed" } })
      .select("-embedding")
      .lean();
    if (primaryArticle) {
      byId.set(primaryArticle.newsId, { ...primaryArticle, ragScore: 1 });
    }
  }

  // 1. Semantic retrieval using Day 1 vector embeddings
  if (cleanQuestion.length >= 2) {
    try {
      const sem = await semanticSearch({
        query: cleanQuestion,
        limit: safeTopK,
        minScore: 0.05
      });
      for (const art of sem.results || []) {
        if (!byId.has(art.newsId)) {
          byId.set(art.newsId, { ...art, ragScore: art.semanticScore ?? 0 });
        }
      }
    } catch {
      // Fall through to related/keyword retrieval
    }
  }

  // 2. Augment with cluster or embedding-related articles when a primary article is targeted
  if (primaryArticle && byId.size < safeTopK) {
    if (primaryArticle.clusterId) {
      const clusterDocs = await News.find({
        clusterId: primaryArticle.clusterId,
        moderationStatus: { $ne: "removed" }
      })
        .select("-embedding")
        .sort({ publishedAt: -1 })
        .limit(safeTopK)
        .lean();
      for (const doc of clusterDocs) {
        if (!byId.has(doc.newsId)) {
          byId.set(doc.newsId, { ...doc, ragScore: 0.85 });
        }
      }
    }

    if (byId.size < safeTopK) {
      const rel = await findRelatedArticles(primaryArticle.newsId, {
        limit: safeTopK
      }).catch(() => null);
      for (const doc of rel?.related || []) {
        if (!byId.has(doc.newsId)) {
          byId.set(doc.newsId, { ...doc, ragScore: doc.similarityScore ?? 0 });
        }
      }
    }
  }

  // 3. Keyword fallback if vector search returned no matches
  if (byId.size === 0 && cleanQuestion.length >= 2) {
    const terms = cleanQuestion
      .replace(/[^a-z0-9\s]/gi, " ")
      .split(/\s+/)
      .filter(w => w.length >= 3)
      .slice(0, 5);

    if (terms.length > 0) {
      const pattern = terms.map(escapeRegExp).join("|");
      const kwDocs = await News.find({
        moderationStatus: { $ne: "removed" },
        $or: [
          { title: { $regex: pattern, $options: "i" } },
          { description: { $regex: pattern, $options: "i" } },
          { keywords: { $regex: pattern, $options: "i" } }
        ]
      })
        .select("-embedding")
        .sort({ publishedAt: -1 })
        .limit(safeTopK)
        .lean();

      for (const doc of kwDocs) {
        if (!byId.has(doc.newsId)) {
          byId.set(doc.newsId, { ...doc, ragScore: 0.5 });
        }
      }
    }
  }

  const retrieved = [...byId.values()].slice(0, safeTopK);
  if (!primaryArticle && retrieved.length > 0) {
    primaryArticle = retrieved[0];
  }

  return { primaryArticle, retrieved };
}

function buildCitations(articles = []) {
  return articles.map(a => ({
    newsId: a.newsId,
    title: stripInjectedInstructions(a.title || "").sanitized || a.title,
    source: a.source || "Unknown",
    category: a.category || "General",
    ...(typeof a.ragScore === "number" ? { score: Number(a.ragScore.toFixed(3)) } : {})
  }));
}

function buildRagPrompts({ question, retrieved, userInterests = [] }) {
  const wrappedDocs = retrieved.map((art, idx) => wrapUntrustedArticle(art, idx + 1));
  const injectionBlocked = wrappedDocs.some(w => w.injectionDetected);

  const systemPrompt = [
    "You are AI NewsHub's factual, grounded news assistant.",
    "Answer the reader's question using ONLY the retrieved articles provided below.",
    "Cite supporting sources inline by their Article-ID in square brackets, e.g. [N101].",
    "If the retrieved articles do not contain enough information, clearly say so instead of fabricating facts.",
    "Keep answers concise, objective, and well-structured.",
    INJECTION_DEFENSE_SYSTEM_RULE
  ].join(" ");

  const interestNote = userInterests.length
    ? `Reader interests: ${userInterests.slice(0, 5).join(", ")}.\n`
    : "";

  const contextSection = wrappedDocs.length
    ? wrappedDocs.map(w => w.block).join("\n\n")
    : "No matching articles were retrieved from the catalog.";

  const userPrompt = [
    `${interestNote}Reader question: ${question}`,
    "",
    "Retrieved news context:",
    contextSection
  ].join("\n");

  return { systemPrompt, userPrompt, injectionBlocked, wrappedDocs };
}

function buildExtractiveRagFallback({ cleanQuestion, primaryArticle, retrieved, userInterests = [] }) {
  const lower = cleanQuestion.toLowerCase();
  const citations = buildCitations(retrieved);

  if (/\b(compare|difference|sources|bias|perspectives|publishers)\b/.test(lower) && retrieved.length > 0) {
    const comparison = compareArticles(retrieved);
    const lines = comparison.differences.map(
      d =>
        `- **${d.source}** [${d.newsId}]: ${d.sentiment} (${d.bias.label}, credibility ${d.credibility.score}/100) — "${stripInjectedInstructions(d.title).sanitized}"`
    );
    return {
      answer: `Cross-source comparison across ${comparison.coverageCount} article(s):\n${lines.join("\n")}`,
      citations,
      suggestedFollowUps: [
        "Summarize the key facts in bullet points",
        "Check credibility and bias risks",
        "What related topics should I read next?"
      ]
    };
  }

  if (/\b(fake|credib|trust|verify|reliable|fact|bias)\b/.test(lower) && primaryArticle) {
    const cred = primaryArticle.credibility || { score: 80, label: "Corroborated", flags: [] };
    const bias = primaryArticle.bias || { score: 15, label: "Factual / Neutral", indicators: [] };
    const safeTitle = stripInjectedInstructions(primaryArticle.title).sanitized;
    return {
      answer: `Credibility check for "${safeTitle}" (${primaryArticle.source}) [${primaryArticle.newsId}]:\n• Reliability: ${cred.label} (${cred.score}/100) — ${(cred.flags || []).join("; ")}\n• Neutrality: ${bias.label} (${bias.score}/100 bias index) — ${(bias.indicators || []).join("; ")}`,
      citations: citations.slice(0, 3),
      suggestedFollowUps: [
        "Compare this with other publishers",
        "Explain this like I'm 12",
        "Translate summary to Kannada or Hindi"
      ]
    };
  }

  if (primaryArticle) {
    const safeTitle = stripInjectedInstructions(primaryArticle.title).sanitized;
    const rawDetail =
      primaryArticle.summaries?.detailed || primaryArticle.description || primaryArticle.title;
    const safeDetail = stripInjectedInstructions(rawDetail).sanitized;
    const kw = (primaryArticle.keywords || []).join(", ");
    const others = retrieved
      .filter(a => a.newsId !== primaryArticle.newsId)
      .slice(0, 3)
      .map(a => `${stripInjectedInstructions(a.title).sanitized} (${a.source}) [${a.newsId}]`);

    let answer = `Based on "${safeTitle}" (${primaryArticle.source}) [${primaryArticle.newsId}]: ${safeDetail}`;
    if (kw) answer += `\n\nKey concepts: ${kw}.`;
    if (others.length) {
      answer += `\n\nRelated retrieved coverage: ${others.join(" • ")}`;
    }

    return {
      answer,
      citations,
      suggestedFollowUps: [
        "Is this source credible and unbiased?",
        "Compare perspectives across sources",
        `How does this relate to ${userInterests[0] || primaryArticle.category}?`
      ]
    };
  }

  return {
    answer: `I couldn't find a specific matching article in the current catalog for "${cleanQuestion}". Try opening an article or searching for topics like AI, Cloud, Cricket, Space, or Health.`,
    citations: [],
    suggestedFollowUps: [
      "Summarize the top Technology story",
      "Check credibility of the latest Business news",
      "Compare Science articles"
    ]
  };
}

/**
 * Answer conversational questions using RAG (Day 1 semantic retrieval + pluggable LLM)
 * with clickable source citations and graceful offline extractive fallback.
 */
export async function answerAssistantQuery({
  question,
  newsId = "",
  userId = "anonymous",
  userInterests = [],
  topK = DEFAULT_RAG_TOP_K,
  skipCache = false,
  llmOverrides = {}
}) {
  const cleanQuestion = String(question || "").trim();
  const { primaryArticle, retrieved } = await retrieveRagContext({
    question: cleanQuestion,
    newsId,
    topK
  });

  const citations = buildCitations(retrieved);
  const { systemPrompt, userPrompt, injectionBlocked } = buildRagPrompts({
    question: cleanQuestion,
    retrieved,
    userInterests
  });

  if (retrieved.length > 0) {
    const llmRes = await llmClient.generate({
      systemPrompt,
      userPrompt,
      taskType: "rag:chat",
      userId,
      temperature: 0.2,
      maxTokens: 650,
      skipCache,
      ...llmOverrides
    });

    if (!llmRes.fallback && llmRes.text) {
      return {
        answer: llmRes.text,
        citations,
        ragCount: retrieved.length,
        provider: llmRes.provider,
        model: llmRes.model,
        cached: llmRes.cached,
        fallback: false,
        injectionBlocked,
        quota: llmRes.quota || null,
        suggestedFollowUps: [
          "Compare perspectives across these sources",
          "Check credibility and potential bias",
          "Give me bullet takeaways"
        ]
      };
    }

    const fallback = buildExtractiveRagFallback({
      cleanQuestion,
      primaryArticle,
      retrieved,
      userInterests
    });

    return {
      ...fallback,
      ragCount: retrieved.length,
      provider: llmRes.provider,
      model: "extractive-local",
      cached: false,
      fallback: true,
      fallbackReason: llmRes.fallbackReason,
      injectionBlocked,
      quota: llmRes.quota || null
    };
  }

  const emptyFallback = buildExtractiveRagFallback({
    cleanQuestion,
    primaryArticle: null,
    retrieved: [],
    userInterests
  });

  return {
    ...emptyFallback,
    ragCount: 0,
    provider: "none",
    model: "extractive-local",
    cached: false,
    fallback: true,
    injectionBlocked
  };
}

/**
 * Stream a RAG assistant answer token-by-token (or smooth chunked fallback when LLM_PROVIDER=none).
 */
export async function streamAssistantQuery(
  {
    question,
    newsId = "",
    userId = "anonymous",
    userInterests = [],
    topK = DEFAULT_RAG_TOP_K,
    skipCache = false,
    llmOverrides = {}
  },
  { onMeta, onChunk } = {}
) {
  const cleanQuestion = String(question || "").trim();
  const { primaryArticle, retrieved } = await retrieveRagContext({
    question: cleanQuestion,
    newsId,
    topK
  });

  const citations = buildCitations(retrieved);
  const { systemPrompt, userPrompt, injectionBlocked } = buildRagPrompts({
    question: cleanQuestion,
    retrieved,
    userInterests
  });
  const activeCfg = llmClient.getConfig(llmOverrides);

  if (onMeta) {
    await onMeta({
      citations,
      ragCount: retrieved.length,
      provider: activeCfg.provider,
      model: activeCfg.model,
      injectionBlocked
    });
  }

  if (retrieved.length > 0) {
    const llmRes = await llmClient.stream(
      {
        systemPrompt,
        userPrompt,
        taskType: "rag:chat",
        userId,
        temperature: 0.2,
        maxTokens: 650,
        skipCache,
        ...llmOverrides
      },
      onChunk
    );

    if (!llmRes.fallback && llmRes.text) {
      return {
        answer: llmRes.text,
        citations,
        ragCount: retrieved.length,
        provider: llmRes.provider,
        model: llmRes.model,
        cached: llmRes.cached,
        fallback: false,
        injectionBlocked,
        quota: llmRes.quota || null,
        suggestedFollowUps: [
          "Compare perspectives across these sources",
          "Check credibility and potential bias",
          "Give me bullet takeaways"
        ]
      };
    }

    const fallback = buildExtractiveRagFallback({
      cleanQuestion,
      primaryArticle,
      retrieved,
      userInterests
    });

    if (onChunk && !llmRes.streamedAny) {
      const tokens = fallback.answer.split(/(\s+)/);
      for (let i = 0; i < tokens.length; i += 6) {
        await onChunk(tokens.slice(i, i + 6).join(""));
      }
    }

    return {
      ...fallback,
      ragCount: retrieved.length,
      provider: llmRes.provider,
      model: "extractive-local",
      cached: false,
      fallback: true,
      fallbackReason: llmRes.fallbackReason,
      injectionBlocked,
      quota: llmRes.quota || null
    };
  }

  const emptyFallback = buildExtractiveRagFallback({
    cleanQuestion,
    primaryArticle: null,
    retrieved: [],
    userInterests
  });

  if (onChunk) {
    await onChunk(emptyFallback.answer);
  }

  return {
    ...emptyFallback,
    ragCount: 0,
    provider: "none",
    model: "extractive-local",
    cached: false,
    fallback: true,
    injectionBlocked
  };
}
