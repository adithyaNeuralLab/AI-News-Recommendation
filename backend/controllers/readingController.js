import User from "../models/User.js";
import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import Annotation, { ANNOTATION_COLORS } from "../models/Annotation.js";
import Collection from "../models/Collection.js";
import { getOrExtractArticleFullText } from "../services/readabilityService.js";
import {
  buildAnnotationsMarkdown,
  buildAnnotationsPdf,
  buildCollectionMarkdown,
  buildCollectionPdf
} from "../services/exportService.js";
import { escapeTemplateHtml } from "../templates/index.js";
import { isValidId, sanitizeString } from "../middleware/validate.js";

function resolveActorUserId(req) {
  return (
    req.authUser?.userId ||
    sanitizeString(req.body?.userId || req.query?.userId || req.headers["x-user-id"] || "", 64)
  );
}

function slugifyName(name = "") {
  const base = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${base || "collection"}-${suffix}`;
}

function safeFileSlug(name = "export") {
  return (
    String(name || "export")
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "export"
  );
}

// ---------------------------------------------------------------------------
// Full-Text Readability & Shareable SVG Card
// ---------------------------------------------------------------------------

export async function getArticleFullText(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    if (!isValidId(newsId)) {
      return res.status(400).json({ message: "Invalid newsId format" });
    }
    const force = req.query?.force === "true";
    const result = await getOrExtractArticleFullText(newsId, { force });
    if (!result) return res.status(404).json({ message: "Article not found" });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function getShareCardSvg(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 64);
    if (!isValidId(newsId)) {
      return res.status(400).json({ message: "Invalid newsId format" });
    }
    const art = await News.findOne({ newsId }).select("-embedding").lean();
    if (!art) return res.status(404).json({ message: "Article not found" });

    const title = escapeTemplateHtml(String(art.title || "").slice(0, 95));
    const summary = escapeTemplateHtml(String(art.summaries?.short || art.description || "").slice(0, 175));
    const source = escapeTemplateHtml(art.source || "AI NewsHub");
    const category = escapeTemplateHtml(art.category || "General");
    const credLabel = escapeTemplateHtml(`${art.credibility?.label || "Corroborated"} (${art.credibility?.score ?? 80}/100)`);
    const readMin = escapeTemplateHtml(`${art.fullText?.readingTimeMinutes || art.readingTimeMinutes || 1} min read`);

    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e3a8a"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" rx="28" fill="url(#bg)"/>
  <rect x="48" y="48" width="1104" height="534" rx="20" fill="#ffffff" fill-opacity="0.06" stroke="#93c5fd" stroke-opacity="0.35"/>
  <text x="84" y="114" fill="#93c5fd" font-family="system-ui, sans-serif" font-size="24" font-weight="700">AI NEWSHUB • ${category.toUpperCase()} • ${readMin.toUpperCase()}</text>
  <rect x="84" y="138" width="340" height="44" rx="22" fill="#16a34a"/>
  <text x="108" y="167" fill="#ffffff" font-family="system-ui, sans-serif" font-size="20" font-weight="700">Credibility: ${credLabel}</text>
  <foreignObject x="84" y="210" width="1032" height="170">
    <div xmlns="http://www.w3.org/1999/xhtml" style="color:#ffffff;font-family:system-ui,sans-serif;font-size:40px;font-weight:800;line-height:1.22;">${title}</div>
  </foreignObject>
  <foreignObject x="84" y="388" width="1032" height="120">
    <div xmlns="http://www.w3.org/1999/xhtml" style="color:#cbd5e1;font-family:system-ui,sans-serif;font-size:24px;line-height:1.45;">${summary}</div>
  </foreignObject>
  <text x="84" y="544" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="22" font-weight="600">Source: ${source}</text>
</svg>`;

    res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
    return res.send(svg);
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Read-Later Queue with Estimated Total Time
// ---------------------------------------------------------------------------

export async function getReadLaterQueue(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }
    const includeRead = req.query?.includeRead === "true";

    const [bookmarks, reads] = await Promise.all([
      Interaction.find({ userId, action: "bookmark" }).sort({ timestamp: -1 }).lean(),
      Interaction.find({ userId, action: "read" }).select("newsId").lean()
    ]);

    const readSet = new Set(reads.map(r => r.newsId));
    const uniqueBookmarkedIds = [];
    const seen = new Set();
    for (const bm of bookmarks) {
      if (seen.has(bm.newsId)) continue;
      seen.add(bm.newsId);
      if (!includeRead && readSet.has(bm.newsId)) continue;
      uniqueBookmarkedIds.push(bm.newsId);
    }

    const articles = uniqueBookmarkedIds.length
      ? await News.find({ newsId: { $in: uniqueBookmarkedIds }, moderationStatus: { $ne: "removed" } })
          .select("-embedding")
          .lean()
      : [];
    const byId = new Map(articles.map(a => [a.newsId, a]));

    const items = [];
    let totalReadingMinutes = 0;
    for (const id of uniqueBookmarkedIds) {
      const art = byId.get(id);
      if (!art) continue;
      const mins = Math.max(1, Number(art.fullText?.readingTimeMinutes || art.readingTimeMinutes || 1));
      totalReadingMinutes += mins;
      items.push({
        ...art,
        estimatedReadingMinutes: mins,
        isRead: readSet.has(id)
      });
    }

    return res.json({
      userId,
      count: items.length,
      totalReadingMinutes,
      summaryText: `You have ${totalReadingMinutes} min of reading`,
      items
    });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Highlights & Notes (Annotations) with Strict Ownership & Validation
// ---------------------------------------------------------------------------

export async function listAnnotations(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }
    const newsId = sanitizeString(req.query?.newsId || "", 64);
    const filter = { userId };
    if (newsId) {
      if (!isValidId(newsId)) return res.status(400).json({ message: "Invalid newsId format" });
      filter.newsId = newsId;
    }

    const annotations = await Annotation.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    return res.json(annotations);
  } catch (error) {
    return next(error);
  }
}

export async function createAnnotation(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const newsId = sanitizeString(req.body?.newsId, 64);
    const quote = sanitizeString(req.body?.quote, 2000);
    const note = sanitizeString(req.body?.note || "", 2000);
    const color = sanitizeString(req.body?.color || "yellow", 20).toLowerCase();

    if (!isValidId(userId) || !isValidId(newsId)) {
      return res.status(400).json({ message: "Valid userId and newsId are required" });
    }
    if (!quote || quote.length < 1) {
      return res.status(400).json({ message: "Highlighted quote text is required" });
    }
    if (!ANNOTATION_COLORS.includes(color)) {
      return res.status(400).json({
        message: `Color must be one of: ${ANNOTATION_COLORS.join(", ")}`
      });
    }

    const [user, news] = await Promise.all([
      User.findOne({ userId }).select("userId").lean(),
      News.findOne({ newsId }).select("newsId").lean()
    ]);
    if (!user) return res.status(404).json({ message: "User not found" });
    if (!news) return res.status(404).json({ message: "Article not found" });

    const startOffset = Math.max(0, Number.parseInt(String(req.body?.range?.startOffset ?? 0), 10) || 0);
    const endOffset = Math.max(startOffset, Number.parseInt(String(req.body?.range?.endOffset ?? quote.length), 10) || quote.length);
    const paragraphIndex = Math.max(0, Number.parseInt(String(req.body?.range?.paragraphIndex ?? 0), 10) || 0);

    const created = await Annotation.create({
      annotationId: `ANN${Date.now()}${Math.floor(Math.random() * 1000)}`,
      userId,
      newsId,
      range: { startOffset, endOffset, paragraphIndex },
      quote,
      note,
      color
    });

    return res.status(201).json(created);
  } catch (error) {
    return next(error);
  }
}

export async function updateAnnotation(req, res, next) {
  try {
    const annotationId = sanitizeString(req.params.annotationId, 64);
    const actorUserId = resolveActorUserId(req);
    if (!isValidId(annotationId) || !isValidId(actorUserId)) {
      return res.status(400).json({ message: "Valid annotationId and userId are required" });
    }

    const existing = await Annotation.findOne({ annotationId });
    if (!existing) return res.status(404).json({ message: "Annotation not found" });
    if (existing.userId !== actorUserId) {
      return res.status(403).json({ message: "Forbidden: you can only modify your own highlights and notes" });
    }

    if (req.body?.note !== undefined) {
      existing.note = sanitizeString(req.body.note, 2000);
    }
    if (req.body?.color !== undefined) {
      const color = sanitizeString(req.body.color, 20).toLowerCase();
      if (!ANNOTATION_COLORS.includes(color)) {
        return res.status(400).json({
          message: `Color must be one of: ${ANNOTATION_COLORS.join(", ")}`
        });
      }
      existing.color = color;
    }

    await existing.save();
    return res.json(existing);
  } catch (error) {
    return next(error);
  }
}

export async function deleteAnnotation(req, res, next) {
  try {
    const annotationId = sanitizeString(req.params.annotationId, 64);
    const actorUserId = resolveActorUserId(req);
    if (!isValidId(annotationId) || !isValidId(actorUserId)) {
      return res.status(400).json({ message: "Valid annotationId and userId are required" });
    }

    const existing = await Annotation.findOne({ annotationId }).lean();
    if (!existing) return res.status(404).json({ message: "Annotation not found" });
    if (existing.userId !== actorUserId) {
      return res.status(403).json({ message: "Forbidden: you can only delete your own highlights and notes" });
    }

    await Annotation.deleteOne({ annotationId });
    return res.json({ deleted: true, annotationId });
  } catch (error) {
    return next(error);
  }
}

export async function exportUserAnnotations(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    const format = sanitizeString(req.query?.format || "md", 10).toLowerCase();
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }

    const [user, annotations] = await Promise.all([
      User.findOne({ userId }).select("userId name").lean(),
      Annotation.find({ userId }).sort({ createdAt: -1 }).lean()
    ]);
    if (!user) return res.status(404).json({ message: "User not found" });

    const newsIds = Array.from(new Set(annotations.map(a => a.newsId)));
    const newsDocs = newsIds.length
      ? await News.find({ newsId: { $in: newsIds } }).select("newsId title").lean()
      : [];
    const titleMap = new Map(newsDocs.map(n => [n.newsId, n.title]));

    if (format === "pdf") {
      const pdfBuf = buildAnnotationsPdf(user.name, annotations, titleMap);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="highlights-${safeFileSlug(userId)}.pdf"`);
      return res.send(pdfBuf);
    }

    const md = buildAnnotationsMarkdown(user.name, annotations, titleMap);
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="highlights-${safeFileSlug(userId)}.md"`);
    return res.send(md);
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Collections / Folders, Drag-and-Drop Reorder, Public Slug & Export
// ---------------------------------------------------------------------------

async function hydrateCollectionItems(collectionDoc) {
  const ordered = [...(collectionDoc.items || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const ids = ordered.map(i => i.newsId);
  const docs = ids.length
    ? await News.find({ newsId: { $in: ids }, moderationStatus: { $ne: "removed" } })
        .select("-embedding")
        .lean()
    : [];
  const byId = new Map(docs.map(d => [d.newsId, d]));

  const articles = [];
  let totalReadingMinutes = 0;
  for (const item of ordered) {
    const art = byId.get(item.newsId);
    if (!art) continue;
    const mins = Math.max(1, Number(art.fullText?.readingTimeMinutes || art.readingTimeMinutes || 1));
    totalReadingMinutes += mins;
    articles.push({
      ...art,
      collectionOrder: item.order,
      collectionNote: item.note || "",
      addedAt: item.addedAt,
      estimatedReadingMinutes: mins
    });
  }
  return { articles, totalReadingMinutes };
}

export async function listUserCollections(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 64);
    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Invalid userId format" });
    }

    const list = await Collection.find({ userId }).sort({ updatedAt: -1 }).lean();
    const hydrated = await Promise.all(
      list.map(async col => {
        const { articles, totalReadingMinutes } = await hydrateCollectionItems(col);
        return {
          ...col,
          articleCount: articles.length,
          totalReadingMinutes,
          articles
        };
      })
    );
    return res.json(hydrated);
  } catch (error) {
    return next(error);
  }
}

export async function createCollection(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const name = sanitizeString(req.body?.name, 120);
    const description = sanitizeString(req.body?.description || "", 500);
    const isPublic = Boolean(req.body?.isPublic);

    if (!isValidId(userId)) {
      return res.status(400).json({ message: "Valid userId is required" });
    }
    if (name.length < 2) {
      return res.status(400).json({ message: "Collection name must be at least 2 characters" });
    }

    const user = await User.findOne({ userId }).select("userId").lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    const requestedSlug = sanitizeString(req.body?.slug || "", 60)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const slug = requestedSlug.length >= 3 ? requestedSlug : slugifyName(name);

    const existingSlug = await Collection.findOne({ slug }).select("_id").lean();
    const finalSlug = existingSlug ? slugifyName(name) : slug;

    const initialNewsIds = Array.isArray(req.body?.newsIds)
      ? req.body.newsIds.map(id => sanitizeString(id, 64)).filter(id => isValidId(id))
      : [];

    const created = await Collection.create({
      collectionId: `COL${Date.now()}${Math.floor(Math.random() * 1000)}`,
      userId,
      name,
      description,
      slug: finalSlug,
      isPublic,
      items: initialNewsIds.map((newsId, idx) => ({ newsId, order: idx }))
    });

    return res.status(201).json(created);
  } catch (error) {
    return next(error);
  }
}

export async function updateCollection(req, res, next) {
  try {
    const collectionId = sanitizeString(req.params.collectionId, 64);
    const actorUserId = resolveActorUserId(req);
    if (!isValidId(collectionId) || !isValidId(actorUserId)) {
      return res.status(400).json({ message: "Valid collectionId and userId are required" });
    }

    const col = await Collection.findOne({ collectionId });
    if (!col) return res.status(404).json({ message: "Collection not found" });
    if (col.userId !== actorUserId) {
      return res.status(403).json({ message: "Forbidden: you can only modify your own collections" });
    }

    if (req.body?.name !== undefined) {
      const name = sanitizeString(req.body.name, 120);
      if (name.length < 2) {
        return res.status(400).json({ message: "Collection name must be at least 2 characters" });
      }
      col.name = name;
    }
    if (req.body?.description !== undefined) {
      col.description = sanitizeString(req.body.description, 500);
    }
    if (req.body?.isPublic !== undefined) {
      col.isPublic = Boolean(req.body.isPublic);
      if (!col.slug) col.slug = slugifyName(col.name);
    }

    await col.save();
    return res.json(col);
  } catch (error) {
    return next(error);
  }
}

export async function deleteCollection(req, res, next) {
  try {
    const collectionId = sanitizeString(req.params.collectionId, 64);
    const actorUserId = resolveActorUserId(req);
    if (!isValidId(collectionId) || !isValidId(actorUserId)) {
      return res.status(400).json({ message: "Valid collectionId and userId are required" });
    }

    const col = await Collection.findOne({ collectionId }).lean();
    if (!col) return res.status(404).json({ message: "Collection not found" });
    if (col.userId !== actorUserId) {
      return res.status(403).json({ message: "Forbidden: you can only delete your own collections" });
    }

    await Collection.deleteOne({ collectionId });
    return res.json({ deleted: true, collectionId });
  } catch (error) {
    return next(error);
  }
}

export async function addArticleToCollection(req, res, next) {
  try {
    const collectionId = sanitizeString(req.params.collectionId, 64);
    const actorUserId = resolveActorUserId(req);
    const newsId = sanitizeString(req.body?.newsId, 64);
    const note = sanitizeString(req.body?.note || "", 500);

    if (!isValidId(collectionId) || !isValidId(actorUserId) || !isValidId(newsId)) {
      return res.status(400).json({ message: "Valid collectionId, userId, and newsId are required" });
    }

    const [col, news] = await Promise.all([
      Collection.findOne({ collectionId }),
      News.findOne({ newsId }).select("newsId").lean()
    ]);
    if (!col) return res.status(404).json({ message: "Collection not found" });
    if (col.userId !== actorUserId) {
      return res.status(403).json({ message: "Forbidden: you can only modify your own collections" });
    }
    if (!news) return res.status(404).json({ message: "Article not found" });

    if (!col.items.some(i => i.newsId === newsId)) {
      col.items.push({ newsId, order: col.items.length, note, addedAt: new Date() });
      await col.save();
    }
    return res.json(col);
  } catch (error) {
    return next(error);
  }
}

export async function removeArticleFromCollection(req, res, next) {
  try {
    const collectionId = sanitizeString(req.params.collectionId, 64);
    const newsId = sanitizeString(req.params.newsId, 64);
    const actorUserId = resolveActorUserId(req);

    if (!isValidId(collectionId) || !isValidId(newsId) || !isValidId(actorUserId)) {
      return res.status(400).json({ message: "Valid collectionId, newsId, and userId are required" });
    }

    const col = await Collection.findOne({ collectionId });
    if (!col) return res.status(404).json({ message: "Collection not found" });
    if (col.userId !== actorUserId) {
      return res.status(403).json({ message: "Forbidden: you can only modify your own collections" });
    }

    col.items = col.items
      .filter(i => i.newsId !== newsId)
      .map((i, idx) => ({ ...i.toObject(), order: idx }));
    await col.save();
    return res.json(col);
  } catch (error) {
    return next(error);
  }
}

export async function reorderCollectionItems(req, res, next) {
  try {
    const collectionId = sanitizeString(req.params.collectionId, 64);
    const actorUserId = resolveActorUserId(req);
    const orderedNewsIds = Array.isArray(req.body?.orderedNewsIds)
      ? req.body.orderedNewsIds.map(id => sanitizeString(id, 64)).filter(id => isValidId(id))
      : [];

    if (!isValidId(collectionId) || !isValidId(actorUserId)) {
      return res.status(400).json({ message: "Valid collectionId and userId are required" });
    }
    if (orderedNewsIds.length === 0) {
      return res.status(400).json({ message: "orderedNewsIds array is required" });
    }

    const col = await Collection.findOne({ collectionId });
    if (!col) return res.status(404).json({ message: "Collection not found" });
    if (col.userId !== actorUserId) {
      return res.status(403).json({ message: "Forbidden: you can only reorder your own collections" });
    }

    const itemMap = new Map(col.items.map(i => [i.newsId, i.toObject()]));
    const reordered = [];
    const placed = new Set();

    for (const id of orderedNewsIds) {
      if (itemMap.has(id) && !placed.has(id)) {
        reordered.push({ ...itemMap.get(id), order: reordered.length });
        placed.add(id);
      }
    }
    for (const item of col.items) {
      if (!placed.has(item.newsId)) {
        reordered.push({ ...item.toObject(), order: reordered.length });
      }
    }

    col.items = reordered;
    await col.save();
    return res.json(col);
  } catch (error) {
    return next(error);
  }
}

/**
 * Public shareable collection page by slug.
 * STRICT PRIVACY: private collections MUST return 404 and never expose owner details.
 */
export async function getPublicCollectionBySlug(req, res, next) {
  try {
    const slug = sanitizeString(req.params.slug || "", 80).toLowerCase();
    if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
      return res.status(404).json({ message: "Public collection not found" });
    }

    const col = await Collection.findOne({ slug, isPublic: true }).lean();
    if (!col) {
      return res.status(404).json({ message: "Public collection not found" });
    }

    const [curator, hydrated] = await Promise.all([
      User.findOne({ userId: col.userId }).select("name").lean(),
      hydrateCollectionItems(col)
    ]);

    return res.json({
      collectionId: col.collectionId,
      name: col.name,
      description: col.description,
      slug: col.slug,
      isPublic: true,
      curatorName: curator?.name || "AI NewsHub Reader",
      articleCount: hydrated.articles.length,
      totalReadingMinutes: hydrated.totalReadingMinutes,
      articles: hydrated.articles,
      updatedAt: col.updatedAt
    });
  } catch (error) {
    return next(error);
  }
}

export async function exportCollection(req, res, next) {
  try {
    const collectionId = sanitizeString(req.params.collectionId, 64);
    const format = sanitizeString(req.query?.format || "md", 10).toLowerCase();
    const actorUserId = resolveActorUserId(req);

    if (!isValidId(collectionId)) {
      return res.status(400).json({ message: "Invalid collectionId format" });
    }

    const col = await Collection.findOne({ collectionId }).lean();
    if (!col) return res.status(404).json({ message: "Collection not found" });

    // Private collections require owner authorization
    if (!col.isPublic && col.userId !== actorUserId) {
      return res.status(403).json({ message: "Forbidden: private collections can only be exported by their owner" });
    }

    const { articles } = await hydrateCollectionItems(col);
    const articleIds = articles.map(a => a.newsId);
    const annotations =
      actorUserId === col.userId && articleIds.length
        ? await Annotation.find({ userId: col.userId, newsId: { $in: articleIds } }).sort({ createdAt: 1 }).lean()
        : [];

    const fileBase = safeFileSlug(col.slug || col.name);
    if (format === "pdf") {
      const pdfBuf = buildCollectionPdf(col, articles, annotations);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${fileBase}.pdf"`);
      return res.send(pdfBuf);
    }

    const md = buildCollectionMarkdown(col, articles, annotations);
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${fileBase}.md"`);
    return res.send(md);
  } catch (error) {
    return next(error);
  }
}
