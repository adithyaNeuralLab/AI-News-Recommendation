import Publisher from "../models/Publisher.js";
import User from "../models/User.js";
import { syncRssFeeds } from "../services/rssService.js";
import { recomputeAllPublisherReputations } from "../services/reputationService.js";
import { VALID_LANGUAGE_CODES } from "../services/languageService.js";
import { metrics } from "../utils/metrics.js";
import { isValidId, sanitizeHttpUrl, sanitizeString } from "../middleware/validate.js";

export async function getPublishers(_req, res, next) {
  try {
    const publishers = await Publisher.find({ active: true })
      .sort({ reputation: -1, credibilityScore: -1, name: 1 })
      .lean();
    res.json(publishers);
  } catch (error) {
    next(error);
  }
}

export async function createPublisher(req, res, next) {
  try {
    const name = sanitizeString(req.body?.name, 120);
    const domain = sanitizeString(req.body?.domain || "", 160);
    const rssUrl = req.body?.rssUrl ? sanitizeHttpUrl(req.body.rssUrl) : "";
    const category = sanitizeString(req.body?.category || "General", 60) || "General";
    const rawLang = sanitizeString(req.body?.language || "en", 10).toLowerCase();
    const language = VALID_LANGUAGE_CODES.includes(rawLang) ? rawLang : "en";
    const credibilityScore = Math.max(20, Math.min(100, Number(req.body?.credibilityScore) || 80));

    if (name.length < 2) return res.status(400).json({ message: "Publisher name is required" });
    if (req.body?.rssUrl && !rssUrl) {
      return res.status(400).json({ message: "RSS URL must be a valid http/https URL" });
    }

    const exists = await Publisher.findOne({ name }).lean();
    if (exists) return res.status(409).json({ message: "Publisher already exists" });

    const created = await Publisher.create({
      publisherId: `PUB-${Date.now().toString().slice(-6)}`,
      name,
      domain,
      rssUrl: rssUrl === "#" ? "" : rssUrl,
      category,
      language,
      credibilityScore,
      reputation: credibilityScore
    });

    return res.status(201).json(created);
  } catch (error) {
    return next(error);
  }
}

export async function toggleFollowPublisher(req, res, next) {
  try {
    const publisherId = sanitizeString(req.params.publisherId, 64);
    const userId = sanitizeString(req.body?.userId, 64);

    if (!isValidId(publisherId) || !isValidId(userId)) {
      return res.status(400).json({ message: "Valid publisherId and userId required" });
    }

    const publisher = await Publisher.findOne({ publisherId });
    if (!publisher) return res.status(404).json({ message: "Publisher not found" });

    const isFollowing = publisher.followers.includes(userId);
    if (isFollowing) {
      publisher.followers = publisher.followers.filter(id => id !== userId);
      await Promise.all([
        publisher.save(),
        User.updateOne({ userId }, { $pull: { "preferences.preferredPublishers": publisher.name } })
      ]);
      return res.json({ following: false, publisherName: publisher.name, followersCount: publisher.followers.length });
    }

    publisher.followers.push(userId);
    await Promise.all([
      publisher.save(),
      User.updateOne({ userId }, { $addToSet: { "preferences.preferredPublishers": publisher.name } })
    ]);
    return res.json({ following: true, publisherName: publisher.name, followersCount: publisher.followers.length });
  } catch (error) {
    return next(error);
  }
}

export async function triggerRssSync(_req, res, next) {
  try {
    const summary = await syncRssFeeds();
    res.json(summary);
  } catch (error) {
    next(error);
  }
}

export async function getRssStatus(_req, res) {
  res.json(metrics.snapshot().rssScheduler);
}

export async function triggerReputationRecompute(_req, res, next) {
  try {
    const summary = await recomputeAllPublisherReputations();
    return res.json(summary);
  } catch (error) {
    return next(error);
  }
}
