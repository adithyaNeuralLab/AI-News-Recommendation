import User from "../models/User.js";
import {
  isValidEmail,
  isValidId,
  sanitizeString
} from "../middleware/validate.js";

function normalizeInterests(interests) {
  if (!Array.isArray(interests)) return [];
  const unique = new Set();
  for (const item of interests) {
    const clean = sanitizeString(item, 40);
    if (clean) unique.add(clean);
  }
  return Array.from(unique).slice(0, 15);
}

export async function getUsers(_req, res, next) {
  try {
    const users = await User.find().sort({ name: 1 }).lean();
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

    const user = await User.findOne({ userId }).lean();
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
    const interests = normalizeInterests(req.body?.interests);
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

    const created = await User.create({ userId, name, email, interests });
    return res.status(201).json(created);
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
      const interests = normalizeInterests(req.body.interests);
      if (interests.length === 0) {
        return res.status(400).json({ message: "Keep at least one interest topic" });
      }
      updates.interests = interests;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "No valid update fields supplied" });
    }

    const updated = await User.findOneAndUpdate(
      { userId },
      { $set: updates },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) return res.status(404).json({ message: "User not found" });
    return res.json(updated);
  } catch (error) {
    return next(error);
  }
}
