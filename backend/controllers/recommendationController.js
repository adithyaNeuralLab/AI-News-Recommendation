import { buildRecommendationsForUser } from "../services/recommendationService.js";
import { isValidId, parsePositiveInt, sanitizeString } from "../middleware/validate.js";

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

    const result = await buildRecommendationsForUser(userId, {
      limit,
      category: category && category !== "All" ? category : "",
      excludeRead,
      algorithmOverride,
      state,
      city,
      localOnly
    });

    if (!result) return res.status(404).json({ message: "User not found" });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}
