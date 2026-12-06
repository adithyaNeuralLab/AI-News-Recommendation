import User from "../models/User.js";
import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import { recommendationScoreDetails } from "../utils/ai.js";

/**
 * Build ranked, explainable news recommendations for a given user.
 */
export async function buildRecommendationsForUser(
  userId,
  { limit = 12, category = "", excludeRead = false } = {}
) {
  const user = await User.findOne({ userId }).lean();
  if (!user) return null;

  const [interactions, newsList] = await Promise.all([
    Interaction.find({ userId: user.userId }).lean(),
    News.find(category ? { category } : {}).lean()
  ]);

  const readIds = new Set(
    interactions.filter(i => i.action === "read").map(i => i.newsId)
  );

  const scored = newsList
    .filter(article => !(excludeRead && readIds.has(article.newsId)))
    .map(article => {
      const details = recommendationScoreDetails(article, user, interactions);
      return {
        ...article,
        score: details.score,
        breakdown: details.breakdown,
        reasons: details.reasons,
        userState: details.userState
      };
    })
    .sort((a, b) => b.score - a.score || new Date(b.publishedAt) - new Date(a.publishedAt))
    .slice(0, limit);

  return {
    user: {
      userId: user.userId,
      name: user.name,
      email: user.email,
      interests: user.interests
    },
    recommendations: scored
  };
}
