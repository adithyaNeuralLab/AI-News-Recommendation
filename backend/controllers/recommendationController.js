import User from "../models/User.js";
import News from "../models/News.js";
import Publisher from "../models/Publisher.js";
import Interaction from "../models/Interaction.js";
import { buildRecommendationsForUser } from "../services/recommendationService.js";
import { VALID_LANGUAGE_CODES } from "../services/languageService.js";
import {
  assignExperimentArm,
  buildUserInterestVector,
  mmrRerank
} from "../services/modelCService.js";
import { isValidId, parsePositiveInt, sanitizeString } from "../middleware/validate.js";

const ONBOARDING_TOPICS = [
  "Technology",
  "AI",
  "Business",
  "Science",
  "Sports",
  "Health",
  "Education",
  "Cloud",
  "Climate",
  "Startups"
];

export async function getRecommendations(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }

    const limit = parsePositiveInt(req.query.limit, 12, 1, 50);
    const category = sanitizeString(req.query.category, 60);
    const excludeRead = req.query.excludeRead === "true";
    const algorithmOverride = sanitizeString(req.query.algorithm, 4);
    const state = sanitizeString(req.query.state, 80);
    const city = sanitizeString(req.query.city, 80);
    const localOnly = req.query.localOnly === "true";
    const allLanguages = req.query.allLanguages === "true";
    const rawLangs = sanitizeString(req.query.languages || req.query.language || "", 80);
    const languages = rawLangs && rawLangs !== "All"
      ? rawLangs.split(",").map(s => s.trim().toLowerCase()).filter(Boolean)
      : [];

    const rawExplore = req.query.explore ?? req.query.explorationWeight;
    const parsedExplore = rawExplore !== undefined && rawExplore !== ""
      ? Number(rawExplore)
      : null;
    const explorationWeight = parsedExplore !== null && Number.isFinite(parsedExplore)
      ? Math.max(0, Math.min(1, parsedExplore))
      : null;

    const result = await buildRecommendationsForUser(userId, {
      limit,
      category: category && category !== "All" ? category : "",
      excludeRead,
      algorithmOverride,
      state,
      city,
      localOnly,
      languages,
      allLanguages,
      explorationWeight
    });

    if (!result) return res.status(404).json({ message: "User not found" });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

/**
 * Cold-start onboarding payload: topic/publisher/language options + 10 diverse "swipe to teach" cards.
 * GET /api/v1/recommendations/:userId/onboarding
 */
export async function getOnboardingCalibration(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }

    const [user, publishers, allArticles] = await Promise.all([
      User.findOne({ userId }).select("userId name interests preferences onboarding").lean(),
      Publisher.find().select("publisherId name category language reputation").sort({ reputation: -1 }).lean(),
      News.find({ moderationStatus: { $ne: "removed" } }).sort({ publishedAt: -1 }).limit(40).lean()
    ]);

    if (!user) return res.status(404).json({ message: "User not found" });

    // Pick 10 diverse calibration cards using MMR at high exploration (lambda=0.35)
    const scoredForDiversity = allArticles.map(art => ({
      ...art,
      score: Number(art.credibility?.score || 80)
    }));
    const diverseCards = mmrRerank(scoredForDiversity, { limit: 10, explorationWeight: 0.9 })
      .map(art => ({
        newsId: art.newsId,
        title: art.title,
        summaryShort: art.summaries?.short || art.description || art.title,
        category: art.category,
        source: art.source,
        language: art.language || "en",
        bias: art.bias || { label: "Factual / Neutral" },
        sentiment: art.sentiment || "Neutral",
        keywords: (art.keywords || []).slice(0, 4)
      }));

    return res.json({
      userId: user.userId,
      onboarding: user.onboarding || { completed: false, swipesCount: 0 },
      currentSelection: {
        interests: user.interests || [],
        preferredPublishers: user.preferences?.preferredPublishers || [],
        readingLanguages: user.preferences?.readingLanguages || [],
        explorationWeight: user.preferences?.explorationWeight ?? 0.3
      },
      options: {
        topics: ONBOARDING_TOPICS,
        publishers,
        languages: VALID_LANGUAGE_CODES
      },
      calibrationCards: diverseCards
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Complete cold-start onboarding: save topic/publisher/language picks + 10-card swipe calibration,
 * build initial User.interestProfile embedding vector, and mark onboarding completed.
 * POST /api/v1/recommendations/:userId/onboarding
 */
export async function completeOnboardingCalibration(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }

    const user = await User.findOne({ userId });
    if (!user) return res.status(404).json({ message: "User not found" });

    if (Array.isArray(req.body?.interests) && req.body.interests.length > 0) {
      user.interests = Array.from(
        new Set(req.body.interests.map(i => sanitizeString(i, 40)).filter(Boolean))
      ).slice(0, 15);
    }

    user.preferences = user.preferences || {};
    if (Array.isArray(req.body?.preferredPublishers)) {
      user.preferences.preferredPublishers = Array.from(
        new Set(req.body.preferredPublishers.map(p => sanitizeString(p, 80)).filter(Boolean))
      ).slice(0, 15);
    }
    if (Array.isArray(req.body?.readingLanguages)) {
      user.preferences.readingLanguages = Array.from(
        new Set(
          req.body.readingLanguages
            .map(l => sanitizeString(l, 10).toLowerCase())
            .filter(l => VALID_LANGUAGE_CODES.includes(l))
        )
      );
    }
    if (req.body?.explorationWeight !== undefined) {
      const ew = Number(req.body.explorationWeight);
      if (Number.isFinite(ew)) {
        user.preferences.explorationWeight = Math.max(0, Math.min(1, ew));
      }
    }

    const rawSwipes = Array.isArray(req.body?.swipes) ? req.body.swipes.slice(0, 20) : [];
    const experimentGroup = ["A", "B", "C"].includes(user.experimentGroup)
      ? user.experimentGroup
      : assignExperimentArm(user.userId);

    const swipeDocs = [];
    for (const sw of rawSwipes) {
      const newsId = sanitizeString(sw?.newsId, 64);
      const decision = sanitizeString(sw?.decision, 16).toLowerCase();
      if (!isValidId(newsId) || !["like", "skip"].includes(decision)) continue;
      swipeDocs.push({
        userId: user.userId,
        newsId,
        action: decision === "like" ? "swipe_like" : "swipe_skip",
        source: "onboarding",
        durationSeconds: decision === "like" ? 15 : 2,
        experimentGroup,
        timestamp: new Date()
      });
    }

    if (swipeDocs.length > 0) {
      await Interaction.insertMany(swipeDocs);
    }

    // Recompute User.interestProfile from all interactions including onboarding swipes
    const [allInteractions, allArticles] = await Promise.all([
      Interaction.find({ userId: user.userId }).lean(),
      News.find({ moderationStatus: { $ne: "removed" } }).lean()
    ]);
    const articlesById = new Map(allArticles.map(a => [a.newsId, a]));
    const builtProfile = buildUserInterestVector(allInteractions, articlesById);

    user.interestProfile = builtProfile;
    user.onboarding = {
      completed: true,
      completedAt: new Date(),
      swipesCount: swipeDocs.length
    };
    await user.save();

    return res.json({
      completed: true,
      userId: user.userId,
      swipesRecorded: swipeDocs.length,
      interests: user.interests,
      preferences: user.preferences,
      interestProfile: {
        hasVector: builtProfile.vector.length > 0,
        dimensions: builtProfile.vector.length,
        signalCount: builtProfile.signalCount,
        topAnchorArticles: builtProfile.topAnchorArticles
      }
    });
  } catch (error) {
    return next(error);
  }
}
