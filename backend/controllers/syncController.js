import User from "../models/User.js";
import Interaction from "../models/Interaction.js";
import Notification from "../models/Notification.js";
import Annotation, { ANNOTATION_COLORS } from "../models/Annotation.js";
import Collection from "../models/Collection.js";
import { listTombstones } from "../services/takedownService.js";
import { isValidId, parsePositiveInt, sanitizeString } from "../middleware/validate.js";

export async function getTombstonesHandler(req, res, next) {
  try {
    const since = sanitizeString(req.query?.since || "", 64);
    const limit = parsePositiveInt(req.query?.limit, 200, 1, 500);
    const data = await listTombstones({ since, limit });
    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

export async function getSyncSnapshot(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) return res.status(400).json({ message: "Invalid userId format" });

    const [user, bookmarks, recentReads, annotations, collections] = await Promise.all([
      User.findOne({ userId }).select("userId name interests preferences gamification").lean(),
      Interaction.find({ userId, action: "bookmark" }).sort({ timestamp: -1 }).lean(),
      Interaction.find({ userId, action: "read" }).sort({ timestamp: -1 }).limit(30).lean(),
      Annotation.find({ userId }).sort({ createdAt: -1 }).limit(200).lean(),
      Collection.find({ userId }).sort({ updatedAt: -1 }).limit(50).lean()
    ]);

    if (!user) return res.status(404).json({ message: "User not found" });

    return res.json({
      syncedAt: new Date().toISOString(),
      userId: user.userId,
      interests: user.interests,
      preferences: user.preferences,
      gamification: user.gamification,
      bookmarkNewsIds: Array.from(new Set(bookmarks.map(b => b.newsId))),
      readNewsIds: Array.from(new Set(recentReads.map(r => r.newsId))),
      annotations,
      collections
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

    // Merge offline-created annotations across devices
    const offlineAnnotations = Array.isArray(req.body?.annotations) ? req.body.annotations : [];
    let syncedAnnotations = 0;
    for (const ann of offlineAnnotations.slice(0, 50)) {
      const newsId = sanitizeString(ann?.newsId, 64);
      const quote = sanitizeString(ann?.quote, 2000);
      if (!isValidId(newsId) || !quote) continue;
      const color = ANNOTATION_COLORS.includes(String(ann?.color || "").toLowerCase())
        ? String(ann.color).toLowerCase()
        : "yellow";
      const note = sanitizeString(ann?.note || "", 2000);
      const exists = await Annotation.findOne({ userId, newsId, quote }).select("_id").lean();
      if (!exists) {
        await Annotation.create({
          annotationId: `ANN${Date.now()}${Math.floor(Math.random() * 10000)}`,
          userId,
          newsId,
          range: {
            startOffset: Math.max(0, Number(ann?.range?.startOffset) || 0),
            endOffset: Math.max(0, Number(ann?.range?.endOffset) || quote.length),
            paragraphIndex: Math.max(0, Number(ann?.range?.paragraphIndex) || 0)
          },
          quote,
          note,
          color
        });
        syncedAnnotations += 1;
      }
    }

    return res.json({ merged: true, syncedAnnotations, syncedAt: new Date().toISOString() });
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
