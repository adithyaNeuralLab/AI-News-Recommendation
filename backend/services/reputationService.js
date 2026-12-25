import Publisher from "../models/Publisher.js";
import News from "../models/News.js";
import { logger } from "../utils/logger.js";

function clamp01(val) {
  return Math.max(0, Math.min(1, Number(val) || 0));
}

/**
 * Compute Publisher.reputation (0-100) from:
 * - historicalCorrectionRate (0..1, lower is better, weight 40)
 * - clickbaitRatio (0..1, lower is better, weight 30)
 * - corroborationRate (0..1, higher is better, weight 30)
 * Smoothly blends with editorial baseline when sample size is small (< 5 articles).
 */
export function computePublisherReputation({
  historicalCorrectionRate = 0,
  clickbaitRatio = 0,
  corroborationRate = 0.5,
  articlesEvaluated = 5,
  baseScore = 82
} = {}) {
  const corr = clamp01(historicalCorrectionRate);
  const click = clamp01(clickbaitRatio);
  const corrob = clamp01(corroborationRate);

  const rawEmpirical = (1 - corr) * 40 + (1 - click) * 30 + corrob * 30;
  const confidence = Math.min(1, Math.max(0, Number(articlesEvaluated) || 0) / 5);
  const blended = confidence * rawEmpirical + (1 - confidence) * Math.max(20, Math.min(100, Number(baseScore) || 82));

  return Math.max(0, Math.min(100, Math.round(blended)));
}

/**
 * Recompute Publisher.reputation and reputationMetrics for all active publishers.
 */
export async function recomputeAllPublisherReputations() {
  const publishers = await Publisher.find({ active: true });
  const allNews = await News.find({ moderationStatus: { $ne: "removed" } })
    .select("newsId source clusterId credibility")
    .lean();

  // Map clusterId -> Set of distinct publishers for corroboration tracking
  const clusterPublishers = new Map();
  for (const art of allNews) {
    if (!art.clusterId) continue;
    if (!clusterPublishers.has(art.clusterId)) {
      clusterPublishers.set(art.clusterId, new Set());
    }
    clusterPublishers.get(art.clusterId).add(String(art.source || "").toLowerCase());
  }

  const updates = [];
  const now = new Date();

  for (const pub of publishers) {
    const pubNorm = String(pub.name || "").toLowerCase();
    const pubArticles = allNews.filter(a => String(a.source || "").toLowerCase() === pubNorm);
    const total = pubArticles.length;

    let corrections = 0;
    let clickbaitHits = 0;
    let corroboratedCount = 0;

    for (const art of pubArticles) {
      const cred = art.credibility || {};
      const hasFalseOrMisleading = (cred.factChecks || []).some(
        fc => fc.verdict === "False" || fc.verdict === "Misleading"
      );
      const hasNegativeOverride =
        cred.editorOverride?.active &&
        (cred.editorOverride.verdict === "Low Credibility" || cred.editorOverride.verdict === "Needs Review");

      if (hasFalseOrMisleading || hasNegativeOverride) {
        corrections++;
      }

      const flagsStr = (cred.flags || []).join(" ").toLowerCase();
      if (
        flagsStr.includes("clickbait") ||
        flagsStr.includes("sensational") ||
        (cred.breakdown?.clickbait?.score !== undefined && cred.breakdown.clickbait.score < 65)
      ) {
        clickbaitHits++;
      }

      const clusterCount = art.clusterId ? (clusterPublishers.get(art.clusterId)?.size || 1) : 1;
      const explicitCorrob = (cred.corroboratingPublishers || []).length;
      if (clusterCount >= 2 || explicitCorrob >= 1 || (cred.corroborationScore || 0) >= 65) {
        corroboratedCount++;
      }
    }

    const historicalCorrectionRate = total ? Number((corrections / total).toFixed(3)) : 0;
    const clickbaitRatio = total ? Number((clickbaitHits / total).toFixed(3)) : 0;
    const corroborationRate = total ? Number((corroboratedCount / total).toFixed(3)) : 0.5;

    const reputation = computePublisherReputation({
      historicalCorrectionRate,
      clickbaitRatio,
      corroborationRate,
      articlesEvaluated: total,
      baseScore: pub.credibilityScore || 82
    });

    pub.reputation = reputation;
    pub.reputationMetrics = {
      historicalCorrectionRate,
      clickbaitRatio,
      corroborationRate,
      articlesEvaluated: total,
      lastComputedAt: now
    };
    pub.ingestionHealth = pub.ingestionHealth || {};
    const repHistory = Array.isArray(pub.ingestionHealth.reputationHistory)
      ? [...pub.ingestionHealth.reputationHistory]
      : [];
    repHistory.push({ date: now, score: reputation });
    pub.ingestionHealth.reputationHistory = repHistory.slice(-30);
    await pub.save();

    updates.push({
      publisherId: pub.publisherId,
      name: pub.name,
      reputation,
      reputationMetrics: pub.reputationMetrics
    });
  }

  logger.info("publisher_reputation_recomputed", { publishersUpdated: updates.length });
  return {
    publishersUpdated: updates.length,
    computedAt: now.toISOString(),
    publishers: updates
  };
}

let reputationTimer = null;

/**
 * Start nightly background scheduler to recompute Publisher.reputation scores.
 */
export function startReputationScheduler(intervalHours = 24) {
  if (reputationTimer) return reputationTimer;
  const ms = Math.max(1, Number(intervalHours) || 24) * 60 * 60 * 1000;
  reputationTimer = setInterval(() => {
    recomputeAllPublisherReputations().catch(err =>
      logger.warn("reputation_scheduler_error", { error: err.message })
    );
  }, ms);
  reputationTimer.unref?.();
  return reputationTimer;
}

export function stopReputationScheduler() {
  if (reputationTimer) {
    clearInterval(reputationTimer);
    reputationTimer = null;
  }
}
