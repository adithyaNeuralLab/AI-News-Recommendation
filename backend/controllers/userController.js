import User from "../models/User.js";
import { VALID_LANGUAGE_CODES } from "../services/languageService.js";
import { assignExperimentArm } from "../services/modelCService.js";
import {
  isValidEmail,
  isValidId,
  sanitizeString
} from "../middleware/validate.js";

function normalizeLanguageArray(arr) {
  if (!Array.isArray(arr)) return [];
  const valid = new Set();
  for (const code of arr) {
    const clean = sanitizeString(code, 10).toLowerCase();
    if (VALID_LANGUAGE_CODES.includes(clean)) valid.add(clean);
  }
  return Array.from(valid);
}

function normalizeStringArray(arr, maxItemLen = 60) {
  if (!Array.isArray(arr)) return [];
  const unique = new Set();
  for (const item of arr) {
    const clean = sanitizeString(item, maxItemLen);
    if (clean) unique.add(clean);
  }
  return Array.from(unique).slice(0, 20);
}

const PUBLIC_PROJECTION = "-passwordHash -passwordSalt -verificationToken -resetToken -resetTokenExpires";

export async function getUsers(_req, res, next) {
  try {
    const users = await User.find().select(PUBLIC_PROJECTION).sort({ name: 1 }).lean();
    res.json(users);
  } catch (error) {
    next(error);
  }
}

export async function getUser(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }

    const user = await User.findOne({ userId }).select(PUBLIC_PROJECTION).lean();
    if (!user) return res.status(404).json({ message: "User not found" });
    return res.json(user);
  } catch (error) {
    return next(error);
  }
}

export async function createUser(req, res, next) {
  try {
    const name = sanitizeString(req.body?.name, 80);
    const email = sanitizeString(req.body?.email, 160).toLowerCase();
    const interests = normalizeStringArray(req.body?.interests, 40);
    const requestedId = sanitizeString(req.body?.userId || "", 64);

    if (name.length < 2) {
      return res.status(400).json({ message: "Name must be at least 2 characters" });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ message: "Please provide a valid email address" });
    }
    if (interests.length === 0) {
      return res.status(400).json({ message: "Select at least one interest topic" });
    }

    const userId = requestedId && isValidId(requestedId)
      ? requestedId
      : `U${Date.now().toString().slice(-6)}`;

    const existing = await User.findOne({ userId }).lean();
    if (existing) {
      return res.status(409).json({ message: "A user with that ID already exists" });
    }

    const experimentGroup = assignExperimentArm(userId);
    const rawExplore = Number(req.body?.preferences?.explorationWeight);
    const explorationWeight = Number.isFinite(rawExplore) ? Math.max(0, Math.min(1, rawExplore)) : 0.3;
    const preferences = {
      preferredPublishers: normalizeStringArray(req.body?.preferences?.preferredPublishers, 80),
      blockedPublishers: normalizeStringArray(req.body?.preferences?.blockedPublishers, 80),
      blockedTopics: normalizeStringArray(req.body?.preferences?.blockedTopics, 60),
      preferredLanguage: sanitizeString(req.body?.preferences?.preferredLanguage || "en", 10) || "en",
      readingLanguages: normalizeLanguageArray(req.body?.preferences?.readingLanguages),
      explorationWeight,
      dailyGoalArticles: Math.max(1, Math.min(50, Number(req.body?.preferences?.dailyGoalArticles) || 3)),
      dailyGoalMinutes: Math.max(1, Math.min(300, Number(req.body?.preferences?.dailyGoalMinutes) || 10)),
      digestSchedule: ["morning", "evening", "both", "off"].includes(req.body?.preferences?.digestSchedule)
        ? req.body.preferences.digestSchedule
        : "both",
      breakingAlerts: req.body?.preferences?.breakingAlerts !== false,
      location: {
        country: sanitizeString(req.body?.preferences?.location?.country || "India", 80) || "India",
        state: sanitizeString(req.body?.preferences?.location?.state || "", 80),
        city: sanitizeString(req.body?.preferences?.location?.city || "", 80)
      }
    };

    const created = await User.create({
      userId,
      name,
      email,
      interests,
      experimentGroup,
      preferences
    });

    const safe = created.toObject();
    delete safe.passwordHash;
    delete safe.passwordSalt;
    return res.status(201).json(safe);
  } catch (error) {
    return next(error);
  }
}

export async function updateUser(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }

    const updates = {};
    if (req.body?.name !== undefined) {
      const name = sanitizeString(req.body.name, 80);
      if (name.length < 2) {
        return res.status(400).json({ message: "Name must be at least 2 characters" });
      }
      updates.name = name;
    }

    if (req.body?.email !== undefined) {
      const email = sanitizeString(req.body.email, 160).toLowerCase();
      if (!isValidEmail(email)) {
        return res.status(400).json({ message: "Please provide a valid email address" });
      }
      updates.email = email;
    }

    if (req.body?.interests !== undefined) {
      const interests = normalizeStringArray(req.body.interests, 40);
      if (interests.length === 0) {
        return res.status(400).json({ message: "Keep at least one interest topic" });
      }
      updates.interests = interests;
    }

    if (req.body?.preferences && typeof req.body.preferences === "object") {
      const p = req.body.preferences;
      if (p.preferredPublishers !== undefined) {
        updates["preferences.preferredPublishers"] = normalizeStringArray(p.preferredPublishers, 80);
      }
      if (p.blockedPublishers !== undefined) {
        updates["preferences.blockedPublishers"] = normalizeStringArray(p.blockedPublishers, 80);
      }
      if (p.blockedTopics !== undefined) {
        updates["preferences.blockedTopics"] = normalizeStringArray(p.blockedTopics, 60);
      }
      if (p.preferredLanguage !== undefined) {
        updates["preferences.preferredLanguage"] = sanitizeString(p.preferredLanguage, 10) || "en";
      }
      if (p.readingLanguages !== undefined) {
        updates["preferences.readingLanguages"] = normalizeLanguageArray(p.readingLanguages);
      }
      if (p.explorationWeight !== undefined) {
        const ew = Number(p.explorationWeight);
        if (Number.isFinite(ew)) {
          updates["preferences.explorationWeight"] = Math.max(0, Math.min(1, ew));
        }
      }
      if (p.dailyGoalArticles !== undefined) {
        updates["preferences.dailyGoalArticles"] = Math.max(1, Math.min(50, Number(p.dailyGoalArticles) || 3));
      }
      if (p.dailyGoalMinutes !== undefined) {
        updates["preferences.dailyGoalMinutes"] = Math.max(1, Math.min(300, Number(p.dailyGoalMinutes) || 10));
      }
      if (["morning", "evening", "both", "off"].includes(p.digestSchedule)) {
        updates["preferences.digestSchedule"] = p.digestSchedule;
      }
      if (p.breakingAlerts !== undefined) {
        updates["preferences.breakingAlerts"] = Boolean(p.breakingAlerts);
      }
      if (p.location && typeof p.location === "object") {
        if (p.location.country !== undefined) {
          updates["preferences.location.country"] = sanitizeString(p.location.country, 80) || "India";
        }
        if (p.location.state !== undefined) {
          updates["preferences.location.state"] = sanitizeString(p.location.state, 80);
        }
        if (p.location.city !== undefined) {
          updates["preferences.location.city"] = sanitizeString(p.location.city, 80);
        }
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "No valid update fields supplied" });
    }

    const updated = await User.findOneAndUpdate(
      { userId },
      { $set: updates },
      { new: true, runValidators: true }
    )
      .select(PUBLIC_PROJECTION)
      .lean();

    if (!updated) return res.status(404).json({ message: "User not found" });
    return res.json(updated);
  } catch (error) {
    return next(error);
  }
}
