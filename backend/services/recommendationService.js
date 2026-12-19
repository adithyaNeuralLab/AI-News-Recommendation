import User from "../models/User.js";
import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import Feedback from "../models/Feedback.js";
import { recommendationScoreDetails } from "../utils/ai.js";
import { metrics } from "../utils/metrics.js";

/**
 * Compute collaborative peer boosts by finding other readers with overlapping interests/history.
 */
async function buildPeerBoostMap(user, userInteractions) {
  const boostMap = new Map();
  const userInterests = new Set((user.interests || []).map(i => i.toLowerCase()));
  const userLikedSet = new Set(
    userInteractions.filter(i => i.action === "like" || i.action === "bookmark").map(i => i.newsId)
  );

  const otherUsers = await User.find({ userId: { $ne: user.userId } }).lean();
  const similarUserIds = [];

  for (const peer of otherUsers) {
    const overlap = (peer.interests || []).filter(i => userInterests.has(i.toLowerCase())).length;
    if (overlap > 0) similarUserIds.push(peer.userId);
  }

  if (similarUserIds.length === 0) return boostMap;

  const peerInteractions = await Interaction.find({
    userId: { $in: similarUserIds },
    action: { $in: ["like", "bookmark", "share"] }
  }).lean();

  for (const pi of peerInteractions) {
    if (userLikedSet.has(pi.newsId)) continue;
    const weight = pi.action === "bookmark" ? 1.5 : 1.0;
    boostMap.set(pi.newsId, Number(Math.min(4.5, (boostMap.get(pi.newsId) || 0) + weight).toFixed(2)));
  }

  return boostMap;
}

/**
 * Build ranked, explainable recommendations combining content-based, collaborative filtering,
 * user feedback adjustments, blocked topic/publisher filters, and A/B experiment tracking.
 */
export async function buildRecommendationsForUser(
  userId,
  {
    limit = 12,
    category = "",
    excludeRead = false,
    algorithmOverride = "",
    state = "",
    city = "",
    localOnly = false,
    languages = [],
    allLanguages = false
  } = {}
) {
  const user = await User.findOne({ userId }).lean();
  if (!user) return null;

  const activeLocation = {
    country: user.preferences?.location?.country || "India",
    state: state || user.preferences?.location?.state || "",
    city: city || user.preferences?.location?.city || ""
  };

  const effectiveLanguages = allLanguages
    ? []
    : (Array.isArray(languages) && languages.length > 0
        ? languages
        : (user.preferences?.readingLanguages || []));
  const allowedLangSet = new Set(
    effectiveLanguages.map(l => String(l || "").trim().toLowerCase()).filter(Boolean)
  );

  const [interactions, newsList, feedbacks] = await Promise.all([
    Interaction.find({ userId: user.userId }).lean(),
    News.find({
      moderationStatus: { $ne: "removed" },
      ...(category ? { category } : {})
    })
      .select("-embedding")
      .lean(),
    Feedback.find({ userId: user.userId }).lean()
  ]);

  const blockedPublishers = new Set(
    (user.preferences?.blockedPublishers || []).map(p => String(p).toLowerCase())
  );
  const blockedTopics = new Set(
    (user.preferences?.blockedTopics || []).map(t => String(t).toLowerCase())
  );

  const feedbackAdjustMap = new Map();
  for (const fb of feedbacks) {
    if (fb.feedbackType === "block_publisher" && fb.publisher) {
      blockedPublishers.add(fb.publisher.toLowerCase());
    } else if (fb.feedbackType === "relevant") {
      feedbackAdjustMap.set(fb.newsId, (feedbackAdjustMap.get(fb.newsId) || 0) + 5);
    } else if (fb.feedbackType === "not_interested") {
      feedbackAdjustMap.set(fb.newsId, (feedbackAdjustMap.get(fb.newsId) || 0) - 10);
    } else if (fb.feedbackType === "fewer_like_this") {
      feedbackAdjustMap.set(fb.newsId, (feedbackAdjustMap.get(fb.newsId) || 0) - 6);
    }
  }

  const experimentGroup = algorithmOverride === "A" || algorithmOverride === "B"
    ? algorithmOverride
    : (user.experimentGroup || "B");

  const peerBoostMap = experimentGroup === "B"
    ? await buildPeerBoostMap(user, interactions)
    : new Map();

  const readIds = new Set(interactions.filter(i => i.action === "read").map(i => i.newsId));

  const normState = activeLocation.state.trim().toLowerCase();
  const normCity = activeLocation.city.trim().toLowerCase();

  const scored = newsList
    .filter(article => {
      if (excludeRead && readIds.has(article.newsId)) return false;
      if (blockedPublishers.has(String(article.source || "").toLowerCase())) return false;
      if (blockedTopics.has(String(article.category || "").toLowerCase())) return false;
      if (allowedLangSet.size > 0) {
        const artLang = String(article.language || "en").toLowerCase();
        if (!allowedLangSet.has(artLang)) return false;
      }
      if (localOnly && (normCity || normState)) {
        const aCity = String(article.geo?.city || "").trim().toLowerCase();
        const aState = String(article.geo?.state || "").trim().toLowerCase();
        if (normCity && aCity !== normCity && (!normState || aState !== normState)) return false;
        if (!normCity && normState && aState !== normState) return false;
      }
      return true;
    })
    .map(article => {
      const details = recommendationScoreDetails(article, user, interactions, {
        peerBoostMap,
        feedbackAdjustMap,
        experimentGroup,
        locationOverride: activeLocation,
        localOnly
      });
      return {
        ...article,
        score: details.score,
        algorithm: details.algorithm,
        breakdown: details.breakdown,
        reasons: details.reasons,
        userState: details.userState
      };
    })
    .sort((a, b) => b.score - a.score || new Date(b.publishedAt) - new Date(a.publishedAt))
    .slice(0, limit);

  metrics.recordExperimentImpression(experimentGroup);

  return {
    user: {
      userId: user.userId,
      name: user.name,
      email: user.email,
      role: user.role || "reader",
      interests: user.interests,
      experimentGroup,
      preferences: user.preferences || {},
      gamification: user.gamification || { xp: 0, streakDays: 1, badges: [], totalReadSeconds: 0 }
    },
    recommendations: scored
  };
}
