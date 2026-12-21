import User from "../models/User.js";
import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import Feedback from "../models/Feedback.js";
import { recommendationScoreDetails } from "../utils/ai.js";
import { metrics } from "../utils/metrics.js";
import { cosineSimilarity } from "./embeddingService.js";
import {
  assignExperimentArm,
  buildUserInterestVector,
  computePerspectiveBalance,
  mmrRerank
} from "./modelCService.js";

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
 * Find the strongest previously engaged anchor article that explains why this candidate is recommended.
 */
function findBestAnchorExplanation(article, engagedArticles = []) {
  if (!engagedArticles.length) return null;
  const candEmb = Array.isArray(article.embedding) ? article.embedding : [];
  let best = null;
  let bestSim = 0;

  for (const anchor of engagedArticles) {
    if (anchor.newsId === article.newsId) continue;
    let sim = 0;
    if (candEmb.length > 0 && Array.isArray(anchor.embedding) && anchor.embedding.length === candEmb.length) {
      sim = Math.max(0, cosineSimilarity(candEmb, anchor.embedding));
    } else if (anchor.category && article.category && anchor.category === article.category) {
      sim = 0.45;
    }

    if (sim > bestSim) {
      bestSim = sim;
      best = anchor;
    }
  }

  if (best && bestSim >= 0.35) {
    const shortTitle = String(best.title || "").length > 56
      ? `${String(best.title).slice(0, 53)}...`
      : best.title;
    return `Because you read "${shortTitle}"`;
  }
  return null;
}

/**
 * Build ranked, explainable recommendations supporting Model A (Content-Based),
 * Model B (Hybrid Collaborative), and Model C (Time-Decayed User Embedding Vector + MMR Diversity).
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
    allLanguages = false,
    explorationWeight = null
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
    }).lean(),
    Feedback.find({ userId: user.userId }).lean()
  ]);

  const articlesById = new Map(newsList.map(a => [a.newsId, a]));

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

  // Negative onboarding swipes reduce score for skipped articles
  for (const inter of interactions) {
    if (inter.action === "swipe_skip") {
      feedbackAdjustMap.set(inter.newsId, (feedbackAdjustMap.get(inter.newsId) || 0) - 8);
    }
  }

  const experimentGroup = ["A", "B", "C"].includes(algorithmOverride)
    ? algorithmOverride
    : (["A", "B", "C"].includes(user.experimentGroup)
        ? user.experimentGroup
        : assignExperimentArm(user.userId));

  const peerBoostMap = experimentGroup === "B" || experimentGroup === "C"
    ? await buildPeerBoostMap(user, interactions)
    : new Map();

  // Resolve Model C user embedding interest profile (stored incrementally or computed on-the-fly)
  let profileVector = Array.isArray(user.interestProfile?.vector) ? user.interestProfile.vector : [];
  if (profileVector.length === 0 && interactions.length > 0) {
    const computed = buildUserInterestVector(interactions, articlesById);
    profileVector = computed.vector;
  }

  const readIds = new Set(interactions.filter(i => i.action === "read").map(i => i.newsId));
  const engagedIds = Array.from(
    new Set(
      interactions
        .filter(i => i.action !== "swipe_skip")
        .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0))
        .map(i => i.newsId)
    )
  );
  const engagedArticles = engagedIds
    .slice(0, 15)
    .map(id => articlesById.get(id))
    .filter(Boolean);

  const normState = activeLocation.state.trim().toLowerCase();
  const normCity = activeLocation.city.trim().toLowerCase();

  const resolvedExplore =
    typeof explorationWeight === "number" && Number.isFinite(explorationWeight)
      ? Math.max(0, Math.min(1, explorationWeight))
      : Math.max(0, Math.min(1, Number(user.preferences?.explorationWeight ?? 0.3)));

  // Determine high-velocity / recent local articles for "Trending in your city" reason
  const nowMs = Date.now();
  const recentWindowMs = 72 * 60 * 60 * 1000;

  const candidates = newsList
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
        experimentGroup: experimentGroup === "C" ? "B" : experimentGroup,
        locationOverride: activeLocation,
        localOnly
      });

      let finalScore = details.score;
      let algorithm = details.algorithm;
      let vectorSimilarity = 0;
      const breakdown = { ...details.breakdown };
      const reasons = [...(details.reasons || [])];

      if (experimentGroup === "C") {
        if (
          profileVector.length > 0 &&
          Array.isArray(article.embedding) &&
          article.embedding.length === profileVector.length
        ) {
          vectorSimilarity = Math.max(0, cosineSimilarity(profileVector, article.embedding));
        }
        const vectorScore = Number((vectorSimilarity * 14).toFixed(2));
        finalScore = Number((details.score * 0.65 + vectorScore).toFixed(2));
        algorithm = "Model C (Embedding Vector + MMR)";
        breakdown.vectorSimilarity = Number(vectorSimilarity.toFixed(3));
        breakdown.vectorBoost = vectorScore;
      }

      // Rich explainability: "Because you read X" & "Trending in your city"
      const anchorReason = findBestAnchorExplanation(article, engagedArticles);
      if (anchorReason && !reasons.includes(anchorReason)) {
        reasons.unshift(anchorReason);
      }

      const artCity = String(article.geo?.city || "").trim();
      const artAgeMs = nowMs - new Date(article.publishedAt || nowMs).getTime();
      if (normCity && artCity.toLowerCase() === normCity && artAgeMs <= recentWindowMs) {
        const cityReason = `Trending in your city (${artCity})`;
        if (!reasons.includes(cityReason)) reasons.unshift(cityReason);
      } else if (article.isBreaking && artCity) {
        const cityReason = `Trending in ${artCity}`;
        if (!reasons.includes(cityReason)) reasons.unshift(cityReason);
      }

      return {
        ...article,
        score: finalScore,
        algorithm,
        breakdown,
        reasons: reasons.slice(0, 4),
        userState: details.userState
      };
    })
    .sort((a, b) => b.score - a.score || new Date(b.publishedAt) - new Date(a.publishedAt));

  // Apply Maximal Marginal Relevance (MMR) diversity re-ranking for Model C (or when exploration > 0)
  const reranked =
    experimentGroup === "C"
      ? mmrRerank(candidates.slice(0, Math.max(limit * 3, 24)), {
          limit,
          explorationWeight: resolvedExplore
        })
      : candidates.slice(0, limit);

  // Strip heavy embedding arrays before sending response payload
  const recommendations = reranked.map(({ embedding: _omit, ...rest }) => rest);

  // Compute Perspective Balance Meter from user's read history (or current recommendations if cold-start)
  const perspectiveSource = engagedArticles.length >= 2 ? engagedArticles : reranked;
  const perspectiveBalance = computePerspectiveBalance(perspectiveSource);

  metrics.recordExperimentImpression(experimentGroup);

  const safeProfile = {
    hasVector: profileVector.length > 0,
    dimensions: profileVector.length,
    signalCount: user.interestProfile?.signalCount || interactions.length,
    lastUpdatedAt: user.interestProfile?.lastUpdatedAt || null,
    topAnchorArticles: user.interestProfile?.topAnchorArticles || []
  };

  return {
    user: {
      userId: user.userId,
      name: user.name,
      email: user.email,
      role: user.role || "reader",
      interests: user.interests,
      experimentGroup,
      onboarding: user.onboarding || { completed: true, swipesCount: 0 },
      interestProfile: safeProfile,
      preferences: {
        ...(user.preferences || {}),
        explorationWeight: resolvedExplore
      },
      gamification: user.gamification || { xp: 0, streakDays: 1, badges: [], totalReadSeconds: 0 }
    },
    explorationWeight: resolvedExplore,
    perspectiveBalance,
    recommendations
  };
}
