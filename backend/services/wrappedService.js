import User from "../models/User.js";
import Interaction from "../models/Interaction.js";
import News from "../models/News.js";
import { computeLeagueTier } from "./gamificationService.js";

function computeReaderPersona({ topTopics, languagesRead, biasBalance, articlesRead }) {
  if ((languagesRead || []).length >= 2) return "Global Polyglot Reader";
  if ((biasBalance?.balanceScore || 0) >= 80 && articlesRead >= 3) return "Balanced Fact-Seeker";
  const leadTopic = topTopics[0]?.name || "";
  if (/tech|ai|science/i.test(leadTopic)) return "Future & Innovation Scout";
  if (/business|finance/i.test(leadTopic)) return "Market & Policy Analyst";
  if (/sports/i.test(leadTopic)) return "Live Action Enthusiast";
  return "Curious News Explorer";
}

/**
 * Generate a personal "Weekly Wrapped" (7d) or "Year in News" (365d) report for a reader
 * including reading stats, top topics, bias balance, languages read, streak, badges, and share-card payload.
 */
export async function generateWrappedReport(userId, { period = "weekly" } = {}) {
  const user = await User.findOne({ userId }).lean();
  if (!user) return null;

  const normalizedPeriod = String(period || "weekly").toLowerCase() === "yearly" ? "yearly" : "weekly";
  const windowDays = normalizedPeriod === "yearly" ? 365 : 7;
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

  let interactions = await Interaction.find({
    userId,
    timestamp: { $gte: since }
  })
    .sort({ timestamp: -1 })
    .lean();

  let windowFallback = false;
  if (interactions.length === 0) {
    interactions = await Interaction.find({ userId }).sort({ timestamp: -1 }).limit(100).lean();
    windowFallback = interactions.length > 0;
  }

  const newsIds = Array.from(new Set(interactions.map(i => i.newsId).filter(Boolean)));
  const articles = newsIds.length
    ? await News.find({ newsId: { $in: newsIds } })
      .select("newsId title category source language topics bias readingTimeMinutes credibility")
      .lean()
    : [];
  const newsById = new Map(articles.map(a => [a.newsId, a]));

  const stats = {
    totalEngagements: interactions.length,
    articlesRead: 0,
    articlesLiked: 0,
    articlesBookmarked: 0,
    articlesShared: 0,
    totalDurationSeconds: 0,
    estimatedMinutes: 0
  };

  const topicCounts = new Map();
  const publisherCounts = new Map();
  const languageCounts = new Map();
  const biasCounts = { factual: 0, slightFraming: 0, opinion: 0 };

  for (const item of interactions) {
    if (item.action === "read") stats.articlesRead += 1;
    else if (item.action === "like") stats.articlesLiked += 1;
    else if (item.action === "bookmark") stats.articlesBookmarked += 1;
    else if (item.action === "share") stats.articlesShared += 1;

    stats.totalDurationSeconds += Math.max(0, Number(item.durationSeconds) || 0);

    const art = newsById.get(item.newsId);
    if (!art) continue;

    const cat = art.category || "General";
    topicCounts.set(cat, (topicCounts.get(cat) || 0) + 1);

    if (art.source) {
      publisherCounts.set(art.source, (publisherCounts.get(art.source) || 0) + 1);
    }

    const lang = (art.language || "en").toLowerCase();
    languageCounts.set(lang, (languageCounts.get(lang) || 0) + 1);

    const biasLabel = String(art.bias?.label || "Neutral / Factual").toLowerCase();
    if (biasLabel.includes("opinion") || biasLabel.includes("partisan")) {
      biasCounts.opinion += 1;
    } else if (biasLabel.includes("slight") || biasLabel.includes("framing")) {
      biasCounts.slightFraming += 1;
    } else {
      biasCounts.factual += 1;
    }
  }

  stats.estimatedMinutes = Math.max(
    Math.round(stats.totalDurationSeconds / 60),
    stats.articlesRead * 2
  );

  const totalCategorized = Array.from(topicCounts.values()).reduce((s, v) => s + v, 0) || 1;
  const topTopics = Array.from(topicCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, count]) => ({
      name,
      count,
      pct: Math.round((count / totalCategorized) * 100)
    }));

  const topPublishers = Array.from(publisherCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }));

  const totalLang = Array.from(languageCounts.values()).reduce((s, v) => s + v, 0) || 1;
  const languagesRead = Array.from(languageCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([code, count]) => ({
      code,
      count,
      pct: Math.round((count / totalLang) * 100)
    }));

  const totalBias = biasCounts.factual + biasCounts.slightFraming + biasCounts.opinion;
  const factualPct = totalBias ? Math.round((biasCounts.factual / totalBias) * 100) : 100;
  const slightFramingPct = totalBias ? Math.round((biasCounts.slightFraming / totalBias) * 100) : 0;
  const opinionPct = totalBias ? Math.max(0, 100 - factualPct - slightFramingPct) : 0;
  // Higher balance score when factual share is strong and opinion isn't dominating
  const balanceScore = totalBias
    ? Math.max(20, Math.min(100, Math.round(factualPct * 0.85 + slightFramingPct * 0.55 + Math.min(opinionPct, 25) * 0.6)))
    : 85;

  const biasBalance = {
    factual: biasCounts.factual,
    slightFraming: biasCounts.slightFraming,
    opinion: biasCounts.opinion,
    factualPct,
    slightFramingPct,
    opinionPct,
    balanceScore
  };

  const gam = user.gamification || {};
  const xp = gam.xp || 0;
  const streakDays = gam.streakDays || 1;
  const badges = Array.isArray(gam.badges) ? gam.badges : [];
  const leagueTier = gam.leagueTier || computeLeagueTier(xp);

  const readerPersona = computeReaderPersona({
    topTopics,
    languagesRead,
    biasBalance,
    articlesRead: stats.articlesRead
  });

  const periodLabel = normalizedPeriod === "yearly" ? "Year in News" : "Weekly Wrapped";
  return {
    userId: user.userId,
    userName: user.name,
    period: normalizedPeriod,
    periodLabel,
    windowDays,
    windowFallback,
    generatedAt: new Date().toISOString(),
    readerPersona,
    stats,
    topTopics,
    topPublishers,
    biasBalance,
    languagesRead,
    gamification: {
      xp,
      weeklyXp: gam.weeklyXp || 0,
      leagueTier,
      streakDays,
      badges
    },
    shareCard: {
      headline: `${user.name}'s ${periodLabel}`,
      subtitle: `${readerPersona} • ${leagueTier} League`,
      highlights: [
        `${stats.articlesRead} stories read (${stats.estimatedMinutes} min)`,
        topTopics[0] ? `Top beat: ${topTopics[0].name} (${topTopics[0].pct}%)` : "Exploring all beats",
        `${biasBalance.balanceScore}/100 Perspective Balance • ${streakDays}-day streak`,
        `${languagesRead.length || 1} language${languagesRead.length === 1 ? "" : "s"} read • ${badges.length} badges`
      ]
    }
  };
}
