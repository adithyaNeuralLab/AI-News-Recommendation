import User from "../models/User.js";
import Interaction from "../models/Interaction.js";
import Notification from "../models/Notification.js";
import { isValidId, sanitizeString } from "../middleware/validate.js";

export async function getSyncSnapshot(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const [user, bookmarks, recentReads] = await Promise.all([
      User.findOne({ userId }).select("userId name interests preferences gamification").lean(),
      Interaction.find({ userId, action: "bookmark" }).sort({ timestamp: -1 }).lean(),
      Interaction.find({ userId, action: "read" }).sort({ timestamp: -1 }).limit(30).lean()
    ]);

    if (!user) return res.status(404).json({ message: "User not found" });

    return res.json({
      syncedAt: new Date().toISOString(),
      userId: user.userId,
      interests: user.interests,
      preferences: user.preferences,
      gamification: user.gamification,
      bookmarkNewsIds: Array.from(new Set(bookmarks.map(b => b.newsId))),
      readNewsIds: Array.from(new Set(recentReads.map(r => r.newsId)))
    });
  } catch (error) {
    return next(error);
  }
}

export async function pushSyncSnapshot(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const bookmarkIds = Array.isArray(req.body?.bookmarkNewsIds) ? req.body.bookmarkNewsIds : [];
    for (const newsId of bookmarkIds.slice(0, 30)) {
      if (!isValidId(newsId)) continue;
      const exists = await Interaction.findOne({ userId, newsId, action: "bookmark" }).lean();
      if (!exists) {
        await Interaction.create({ userId, newsId, action: "bookmark" });
      }
    }

    return res.json({ merged: true, syncedAt: new Date().toISOString() });
  } catch (error) {
    return next(error);
  }
}

export async function getNotifications(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const list = await Notification.find({ userId: { $in: [userId, "*"] } })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    return res.json(
      list.map(item => ({
        ...item,
        isRead: (item.readBy || []).includes(userId)
      }))
    );
  } catch (error) {
    return next(error);
  }
}

export async function markNotificationsRead(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    await Notification.updateMany(
      { userId: { $in: [userId, "*"] } },
      { $addToSet: { readBy: userId } }
    );
    return res.json({ markedRead: true });
  } catch (error) {
    return next(error);
  }
}
