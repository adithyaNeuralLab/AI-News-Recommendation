import { getEntityProfile, getIndiaLocationsCatalog } from "../services/entityService.js";
import { getTrending } from "../services/trendingService.js";
import { parsePositiveInt, sanitizeString } from "../middleware/validate.js";

export async function getTrendingHandler(req, res, next) {
  try {
    const windowParam = sanitizeString(req.query.window || "24h", 12);
    const limit = parsePositiveInt(req.query.limit, 10, 1, 30);
    const state = sanitizeString(req.query.state || "", 80);
    const city = sanitizeString(req.query.city || "", 80);

    const data = await getTrending({ window: windowParam, limit, state, city });
    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

export async function getEntityLocationsHandler(_req, res) {
  return res.json(getIndiaLocationsCatalog());
}

export async function getEntityProfileHandler(req, res, next) {
  try {
    const rawName = sanitizeString(req.params.name || "", 120);
    if (rawName.length < 2) {
      return res.status(400).json({ message: "Entity name must be at least 2 characters" });
    }

    const limit = parsePositiveInt(req.query.limit, 20, 1, 50);
    const data = await getEntityProfile(rawName, { limit });
    if (!data) {
      return res.status(404).json({ message: `No articles found for entity "${rawName}"` });
    }
    return res.json(data);
  } catch (error) {
    return next(error);
  }
}
