import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import { escapeRegExp } from "../middleware/validate.js";
import { CACHE_TTLS, cacheService } from "./cacheService.js";

const WINDOW_CONFIG = {
  "24h": { windowHours: 24, halfLifeHours: 6 },
  "7d": { windowHours: 168, halfLifeHours: 36 }
};

export function resolveTrendingWindow(rawWindow = "24h") {
  const key = String(rawWindow || "24h").trim().toLowerCase();
  if (key === "7d" || key === "week" || key === "168h") {
    return { window: "7d", ...WINDOW_CONFIG["7d"] };
  }
  return { window: "24h", ...WINDOW_CONFIG["24h"] };
}

/**
 * Exponential time-decay weight: 1.0 at age=0, 0.5 at age=halfLifeHours, 0.25 at 2*halfLifeHours.
 */
export function computeDecayWeight(ageHours, halfLifeHours = 6) {
  const safeAge = Math.max(0, Number(ageHours) || 0);
  const safeHalfLife = Math.max(0.5, Number(halfLifeHours) || 6);
  return Number(Math.exp(-Math.LN2 * (safeAge / safeHalfLife)).toFixed(6));
}

function finalizeBucket(entry) {
  const velocity = Number(((entry.recentWeight + 0.1) / (entry.olderWeight + 0.1)).toFixed(2));
  let trend = "steady";
  if (velocity >= 1.45) trend = "rising";
  else if (velocity <= 0.72) trend = "cooling";

  const velocityMultiplier = 1 + Math.max(-0.2, Math.min(0.5, (velocity - 1) * 0.12));
  const score = Number((entry.decayedWeight * velocityMultiplier).toFixed(3));

  return {
    score,
    mentions: entry.mentions,
    recentMentions: entry.recentMentions,
    velocity,
    trend,
    sampleNewsIds: Array.from(entry.newsIds).slice(0, 4),
    latestPublishedAt: entry.latestPublishedAt
      ? new Date(entry.latestPublishedAt).toISOString()
      : null
  };
}

/**
 * Pure computation of time-decayed trending topics and entities from an article array.
 */
export function computeTrendingFromArticles(
  articles = [],
  {
    window = "24h",
    now = Date.now(),
    limit = 10,
    interactionCounts = new Map(),
    strictWindow = true
  } = {}
) {
  const cfg = resolveTrendingWindow(window);
  const safeLimit = Math.max(1, Math.min(30, Number(limit) || 10));
  const halfWindowHours = cfg.windowHours / 2;

  const topicMap = new Map();
  const entityMap = new Map();
  let analyzed = 0;

  for (const art of articles) {
    const pubMs = new Date(art.publishedAt || art.createdAt || now).getTime();
    const ageHours = Math.max(0, (now - pubMs) / 3600000);
    if (strictWindow && ageHours > cfg.windowHours) continue;

    analyzed++;
    const decay = computeDecayWeight(ageHours, cfg.halfLifeHours);
    const engagements = interactionCounts.get(art.newsId) || 0;
    const engagementBoost = 1 + Math.min(0.6, engagements * 0.08) + (art.isBreaking ? 0.15 : 0);
    const articleWeight = decay * engagementBoost;
    const isRecentHalf = ageHours <= halfWindowHours;

    // 1. Topics (fall back to keywords if article has no topics yet)
    const artTopics = Array.isArray(art.topics) && art.topics.length > 0
      ? art.topics
      : (art.keywords || []);
    const seenTopicInArt = new Set();

    for (const rawTopic of artTopics) {
      const label = String(rawTopic || "").trim();
      const norm = label.toLowerCase();
      if (!label || seenTopicInArt.has(norm)) continue;
      seenTopicInArt.add(norm);

      if (!topicMap.has(norm)) {
        topicMap.set(norm, {
          topic: label,
          decayedWeight: 0,
          recentWeight: 0,
          olderWeight: 0,
          mentions: 0,
          recentMentions: 0,
          newsIds: new Set(),
          latestPublishedAt: 0
        });
      }
      const bucket = topicMap.get(norm);
      bucket.decayedWeight += articleWeight;
      if (isRecentHalf) {
        bucket.recentWeight += articleWeight;
        bucket.recentMentions++;
      } else {
        bucket.olderWeight += articleWeight;
      }
      bucket.mentions++;
      if (art.newsId) bucket.newsIds.add(art.newsId);
      if (pubMs > bucket.latestPublishedAt) bucket.latestPublishedAt = pubMs;
    }

    // 2. Named Entities
    const seenEntityInArt = new Set();
    for (const ent of art.entities || []) {
      const name = String(ent?.name || "").trim();
      const type = String(ent?.type || "").toUpperCase();
      const norm = (ent?.normalized || name).toLowerCase();
      if (!name || !type || seenEntityInArt.has(norm)) continue;
      seenEntityInArt.add(norm);

      const mentionScale = 1 + Math.min(0.4, ((ent.count || 1) - 1) * 0.12);
      const entWeight = articleWeight * mentionScale;

      if (!entityMap.has(norm)) {
        entityMap.set(norm, {
          name,
          normalized: norm,
          type,
          decayedWeight: 0,
          recentWeight: 0,
          olderWeight: 0,
          mentions: 0,
          recentMentions: 0,
          newsIds: new Set(),
          latestPublishedAt: 0
        });
      }
      const bucket = entityMap.get(norm);
      bucket.decayedWeight += entWeight;
      if (isRecentHalf) {
        bucket.recentWeight += entWeight;
        bucket.recentMentions++;
      } else {
        bucket.olderWeight += entWeight;
      }
      bucket.mentions += ent.count || 1;
      if (art.newsId) bucket.newsIds.add(art.newsId);
      if (pubMs > bucket.latestPublishedAt) bucket.latestPublishedAt = pubMs;
    }
  }

  const trendingTopics = [...topicMap.values()]
    .map(entry => ({
      topic: entry.topic,
      ...finalizeBucket(entry)
    }))
    .sort((a, b) => b.score - a.score || b.mentions - a.mentions || a.topic.localeCompare(b.topic))
    .slice(0, safeLimit);

  const trendingEntities = [...entityMap.values()]
    .map(entry => ({
      name: entry.name,
      normalized: entry.normalized,
      type: entry.type,
      ...finalizeBucket(entry)
    }))
    .sort((a, b) => b.score - a.score || b.mentions - a.mentions || a.name.localeCompare(b.name))
    .slice(0, safeLimit);

  return {
    window: cfg.window,
    windowHours: cfg.windowHours,
    halfLifeHours: cfg.halfLifeHours,
    articlesAnalyzed: analyzed,
    generatedAt: new Date(now).toISOString(),
    trendingTopics,
    trendingEntities
  };
}

/**
 * Query MongoDB articles + interaction velocity for the requested time window (24h or 7d).
 */
export async function getTrending({ window = "24h", limit = 10, state = "", city = "" } = {}) {
  const cfg = resolveTrendingWindow(window);
  const cacheKey = `trending:${cfg.window}:${limit}:${String(state).toLowerCase()}:${String(city).toLowerCase()}`;
  const { value } = await cacheService.wrap(
    cacheKey,
    async () => {
      const now = Date.now();
      const cutoff = new Date(now - cfg.windowHours * 3600000);

      const baseFilter = {
        moderationStatus: { $ne: "removed" },
        "takedown.status": { $ne: "unpublished" }
      };
      if (state) {
        baseFilter["geo.state"] = { $regex: `^${escapeRegExp(state)}$`, $options: "i" };
      }
      if (city) {
        baseFilter["geo.city"] = { $regex: `^${escapeRegExp(city)}$`, $options: "i" };
      }

      let articles = await News.find({
        ...baseFilter,
        publishedAt: { $gte: cutoff }
      })
        .select("newsId title entities topics keywords category sentiment isBreaking geo publishedAt createdAt")
        .sort({ publishedAt: -1 })
        .limit(250)
        .lean();

      let strictWindow = true;
      if (articles.length === 0) {
        articles = await News.find(baseFilter)
          .select("newsId title entities topics keywords category sentiment isBreaking geo publishedAt createdAt")
          .sort({ publishedAt: -1 })
          .limit(100)
          .lean();
        strictWindow = false;
      }

      const newsIds = articles.map(a => a.newsId).filter(Boolean);
      const interactionCounts = new Map();
      if (newsIds.length > 0) {
        const agg = await Interaction.aggregate([
          { $match: { newsId: { $in: newsIds } } },
          { $group: { _id: "$newsId", total: { $sum: 1 } } }
        ]);
        for (const row of agg) {
          interactionCounts.set(row._id, row.total || 0);
        }
      }

      return computeTrendingFromArticles(articles, {
        window: cfg.window,
        now,
        limit,
        interactionCounts,
        strictWindow
      });
    },
    { ttlSeconds: CACHE_TTLS.trending, tags: ["trending", "news"] }
  );
  return value;
}
