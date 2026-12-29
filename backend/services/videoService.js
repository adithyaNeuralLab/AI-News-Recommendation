import News from "../models/News.js";
import Publisher from "../models/Publisher.js";
import { summarizeArticle } from "./summarizationService.js";
import { sanitizeString } from "../middleware/validate.js";

const YOUTUBE_VIDEO_ID_RX = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_CHANNEL_ID_RX = /^UC[A-Za-z0-9_-]{18,32}$/;

/**
 * Extract a validated 11-character YouTube video ID from any standard YouTube URL or raw ID.
 */
export function extractYouTubeVideoId(input = "") {
  const raw = String(input || "").trim();
  if (!raw) return "";

  if (YOUTUBE_VIDEO_ID_RX.test(raw)) {
    return raw;
  }

  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();

    if (host === "youtu.be") {
      const candidate = parsed.pathname.split("/").filter(Boolean)[0] || "";
      return YOUTUBE_VIDEO_ID_RX.test(candidate) ? candidate : "";
    }

    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      const vParam = parsed.searchParams.get("v");
      if (vParam && YOUTUBE_VIDEO_ID_RX.test(vParam)) return vParam;

      const segments = parsed.pathname.split("/").filter(Boolean);
      if (segments.length >= 2 && ["embed", "shorts", "live", "v"].includes(segments[0])) {
        return YOUTUBE_VIDEO_ID_RX.test(segments[1]) ? segments[1] : "";
      }
    }
  } catch {
    return "";
  }

  return "";
}

/**
 * Build a privacy-enhanced youtube-nocookie.com embed URL for a validated video ID.
 */
export function buildNoCookieEmbedUrl(videoId = "") {
  const cleanId = extractYouTubeVideoId(videoId);
  if (!cleanId) return "";
  return `https://www.youtube-nocookie.com/embed/${cleanId}?rel=0`;
}

/**
 * Build an official YouTube channel Atom RSS feed URL from a validated UC... channel ID.
 */
export function buildYouTubeChannelFeedUrl(channelId = "") {
  const clean = String(channelId || "").trim();
  if (!YOUTUBE_CHANNEL_ID_RX.test(clean)) {
    return "";
  }
  return `https://www.youtube.com/feeds/videos.xml?channel_id=${clean}`;
}

/**
 * Register or update a YouTube channel as an RSS publisher in MongoDB.
 */
export async function registerYouTubeChannel({
  name,
  channelId,
  category = "Technology",
  language = "en"
} = {}) {
  const cleanChannelId = String(channelId || "").trim();
  const feedUrl = buildYouTubeChannelFeedUrl(cleanChannelId);
  if (!feedUrl) {
    const err = new Error("Invalid YouTube channel ID (must start with 'UC' followed by 18-32 valid characters)");
    err.statusCode = 400;
    throw err;
  }

  const cleanName = sanitizeString(name || `YouTube Channel ${cleanChannelId.slice(0, 8)}`, 120);
  const cleanCategory = sanitizeString(category || "Technology", 40);
  const cleanLang = sanitizeString(language || "en", 10).toLowerCase();
  const publisherId = `PUB-YT-${cleanChannelId.slice(-8).toUpperCase()}`;

  const doc = await Publisher.findOneAndUpdate(
    { rssUrl: feedUrl },
    {
      $setOnInsert: {
        publisherId,
        domain: "youtube.com",
        credibilityScore: 84,
        transparencyScore: 84,
        accuracyScore: 84,
        reputation: 84
      },
      $set: {
        name: cleanName,
        category: cleanCategory,
        language: cleanLang,
        rssUrl: feedUrl,
        active: true,
        editorialNotes: `YouTube video news channel (${cleanChannelId}) embedded via youtube-nocookie.com.`
      }
    },
    { upsert: true, new: true }
  ).lean();

  return doc;
}

/**
 * List video news items (YouTube / embedded media) sorted by publish date.
 */
export async function listVideoNews({ limit = 20, category = "" } = {}) {
  const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 20, 1), 50);
  const filter = {
    "media.type": "video",
    moderationStatus: { $ne: "unpublished" }
  };
  if (category && category !== "All") {
    filter.category = category;
  }

  const items = await News.find(filter)
    .sort({ publishedAt: -1 })
    .limit(safeLimit)
    .lean();

  return items.map(item => ({
    ...item,
    media: {
      ...(item.media || {}),
      embedUrl: item.media?.embedUrl || buildNoCookieEmbedUrl(item.media?.videoId || item.url)
    }
  }));
}

/**
 * Summarize a video's transcript (or fallback description) using the pluggable LLM/extractive pipeline,
 * persisting the generated transcript summary on the News document.
 */
export async function summarizeVideoTranscript(
  newsId,
  { userId = "anonymous", transcriptOverride = "", mode = "medium", llmOverrides = {} } = {}
) {
  const article = await News.findOne({ newsId });
  if (!article) return null;

  const providedTranscript = sanitizeString(transcriptOverride || "", 8000);
  const transcript = providedTranscript || article.media?.transcript || article.content || article.description || article.title;

  const summaryRes = await summarizeArticle(
    {
      newsId: article.newsId,
      title: article.title,
      description: transcript,
      content: transcript,
      source: article.source,
      category: article.category,
      keywords: article.keywords
    },
    { mode, userId, llmOverrides }
  );

  const videoId = article.media?.videoId || extractYouTubeVideoId(article.url);
  const embedUrl = article.media?.embedUrl || buildNoCookieEmbedUrl(videoId);

  article.media = {
    ...(article.media?.toObject ? article.media.toObject() : (article.media || {})),
    type: videoId ? "video" : (article.media?.type || "article"),
    videoProvider: videoId ? "youtube" : (article.media?.videoProvider || ""),
    videoId,
    embedUrl,
    transcript,
    transcriptSummary: summaryRes.summary
  };
  await article.save();

  return {
    newsId: article.newsId,
    title: article.title,
    videoId,
    embedUrl,
    transcript,
    summary: summaryRes.summary,
    mode: summaryRes.mode,
    provider: summaryRes.provider,
    model: summaryRes.model,
    fallback: summaryRes.fallback
  };
}
