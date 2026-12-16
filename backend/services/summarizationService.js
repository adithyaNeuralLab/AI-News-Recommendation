import { buildArticleSummaries } from "../utils/ai.js";
import { llmClient } from "./llm/llmClient.js";
import {
  INJECTION_DEFENSE_SYSTEM_RULE,
  wrapUntrustedArticle
} from "./llm/promptGuard.js";

export const SUPPORTED_SUMMARY_MODES = ["short", "medium", "detailed", "eli12", "bullets"];

const MODE_INSTRUCTIONS = {
  short: "Write a crisp 1-2 sentence abstractive news summary (under 40 words) capturing the core event.",
  medium: "Write a clear 3-4 sentence neutral news summary covering who, what, why, and key impact.",
  detailed: "Write a thorough 2-paragraph factual briefing covering the main facts, background context, and implications.",
  eli12: "Explain this news article as if explaining it to a curious 12-year-old. Use plain everyday words, avoid jargon, and explain why it matters in 3-5 friendly sentences.",
  bullets: "Extract 3 to 5 concise bullet takeaways from this article. Start each line with '- ' and keep every bullet factual and self-contained."
};

function normalizeMode(rawMode) {
  const clean = String(rawMode || "medium").trim().toLowerCase();
  if (clean === "explain12" || clean === "explain_like_12" || clean === "eli5") return "eli12";
  if (clean === "bullet" || clean === "takeaways" || clean === "bullet_takeaways") return "bullets";
  return SUPPORTED_SUMMARY_MODES.includes(clean) ? clean : "medium";
}

function parseBulletLines(text = "") {
  return String(text)
    .split(/\r?\n/)
    .map(line => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(line => line.length >= 4)
    .slice(0, 6);
}

/**
 * Compute deterministic extractive summary for any supported mode using sanitized article fields.
 */
export function buildExtractiveFallback(article = {}, mode = "medium", preWrapped = null) {
  const safeMode = normalizeMode(mode);
  const existing = article.summaries || {};

  // Always compute from sanitized article text so malicious instructions aren't echoed
  const wrapped = preWrapped || wrapUntrustedArticle(article);
  const computed = buildArticleSummaries(
    wrapped.sanitizedTitle || article.title || "",
    wrapped.sanitizedDescription || article.description || "",
    wrapped.sanitizedBody || article.content || "",
    article.keywords || []
  );

  if (safeMode === "bullets") {
    const bullets = Array.isArray(existing.bullets) && existing.bullets.length > 0 && !wrapped.injectionDetected
      ? existing.bullets
      : computed.bullets;
    return {
      summary: bullets.map(b => `- ${b}`).join("\n"),
      bullets,
      injectionDetected: wrapped.injectionDetected,
      injectionMatches: wrapped.matches
    };
  }

  const text = (!wrapped.injectionDetected && existing[safeMode])
    ? existing[safeMode]
    : (computed[safeMode] || computed.medium || wrapped.sanitizedTitle);

  return {
    summary: text,
    bullets: safeMode === "bullets" ? computed.bullets : undefined,
    injectionDetected: wrapped.injectionDetected,
    injectionMatches: wrapped.matches
  };
}

/**
 * Generate an abstractive summary (short, medium, detailed, eli12, or bullets)
 * via the pluggable LLM layer, falling back to the extractive summarizer on
 * 'none' provider, timeout, or any provider error.
 *
 * Note: QuotaExceededError (429) propagates to enforce per-user daily quotas.
 */
export async function summarizeArticle(
  article = {},
  { mode = "medium", userId = "anonymous", skipCache = false, llmOverrides = {} } = {}
) {
  const safeMode = normalizeMode(mode);
  const wrapped = wrapUntrustedArticle(article);

  const systemPrompt = [
    "You are an objective, accurate news editor for AI NewsHub.",
    "Summarize only facts present in the provided news article without inventing details.",
    INJECTION_DEFENSE_SYSTEM_RULE
  ].join(" ");

  const userPrompt = [
    MODE_INSTRUCTIONS[safeMode],
    "",
    "Source article:",
    wrapped.block
  ].join("\n");

  const llmRes = await llmClient.generate({
    systemPrompt,
    userPrompt,
    taskType: `summarize:${safeMode}`,
    userId,
    temperature: safeMode === "eli12" ? 0.35 : 0.2,
    maxTokens: safeMode === "detailed" ? 550 : 320,
    skipCache,
    ...llmOverrides
  });

  if (!llmRes.fallback && llmRes.text) {
    const bullets = safeMode === "bullets" ? parseBulletLines(llmRes.text) : undefined;
    const summaryText = safeMode === "bullets" && bullets?.length
      ? bullets.map(b => `- ${b}`).join("\n")
      : llmRes.text;

    return {
      newsId: article.newsId || null,
      mode: safeMode,
      summary: summaryText,
      ...(bullets ? { bullets } : {}),
      provider: llmRes.provider,
      model: llmRes.model,
      cached: llmRes.cached,
      fallback: false,
      injectionBlocked: wrapped.injectionDetected,
      quota: llmRes.quota || null
    };
  }

  // Graceful fallback to extractive summarization on 'none', provider error, or timeout
  const fallbackData = buildExtractiveFallback(article, safeMode, wrapped);
  return {
    newsId: article.newsId || null,
    mode: safeMode,
    summary: fallbackData.summary,
    ...(fallbackData.bullets ? { bullets: fallbackData.bullets } : {}),
    provider: llmRes.provider,
    model: "extractive-local",
    cached: false,
    fallback: true,
    fallbackReason: llmRes.fallbackReason || "Extractive fallback used",
    injectionBlocked: wrapped.injectionDetected || fallbackData.injectionDetected,
    quota: llmRes.quota || null
  };
}
