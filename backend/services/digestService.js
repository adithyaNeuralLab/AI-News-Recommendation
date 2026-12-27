import { buildRecommendationsForUser } from "./recommendationService.js";
import { CACHE_TTLS, cacheService } from "./cacheService.js";
import { dispatchWebhookEvent } from "./webhookService.js";

/**
 * Build a Morning or Evening AI-generated personalized news digest for a reader,
 * cached with tag-based invalidation (`digests`, `news`, `user:<userId>`).
 */
export async function generateUserDigest(userId, period = "") {
  const hour = new Date().getHours();
  const resolvedPeriod = period === "morning" || period === "evening"
    ? period
    : (hour < 14 ? "morning" : "evening");

  const cacheKey = `digest:${userId}:${resolvedPeriod}`;
  const { value } = await cacheService.wrap(
    cacheKey,
    async () => {
      const recData = await buildRecommendationsForUser(userId, { limit: 6, excludeRead: false });
      if (!recData) return null;

      const { user, recommendations } = recData;
      const totalMinutes = recommendations.reduce((sum, a) => sum + (a.readingTimeMinutes || 1), 0);

      const items = recommendations.map((article, idx) => ({
        rank: idx + 1,
        newsId: article.newsId,
        title: article.title,
        category: article.category,
        source: article.source,
        summaryShort: article.summaries?.short || article.description || article.title,
        readingTimeMinutes: article.readingTimeMinutes || 1,
        credibilityLabel: article.credibility?.label || "Corroborated",
        score: article.score
      }));

      const greeting = resolvedPeriod === "morning"
        ? `Good morning, ${user.name}! Here is your Morning AI Briefing.`
        : `Good evening, ${user.name}! Here is your Evening Catch-Up Digest.`;

      const digestPayload = {
        period: resolvedPeriod,
        generatedAt: new Date().toISOString(),
        greeting,
        interests: user.interests,
        estimatedMinutes: totalMinutes,
        articleCount: items.length,
        items
      };
      dispatchWebhookEvent("digest.ready", {
        userId,
        period: resolvedPeriod,
        articleCount: items.length,
        generatedAt: digestPayload.generatedAt
      }).catch(() => {});
      return digestPayload;
    },
    { ttlSeconds: CACHE_TTLS.digest, tags: ["digests", "news", `user:${userId}`] }
  );

  return value;
}
