import {
  generateAudioBriefing,
  synthesizeWithPiper
} from "../services/audioBriefingService.js";
import {
  listVideoNews,
  registerYouTubeChannel,
  summarizeVideoTranscript
} from "../services/videoService.js";
import { getOrGenerateClusterExplainer } from "../services/explainerService.js";
import { generateWrappedReport } from "../services/wrappedService.js";
import {
  getOptInLeaderboard,
  getUserGamificationProfile,
  updateLeagueOptIn
} from "../services/gamificationService.js";
import { sanitizeString } from "../middleware/validate.js";

export async function getAudioBriefingHandler(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 40);
    const period = sanitizeString(req.query.period || "", 20);
    const useLlm = req.query.useLlm !== "false";
    const skipCache = req.query.refresh === "true";

    const briefing = await generateAudioBriefing(userId, { period, useLlm, skipCache });
    return res.json(briefing);
  } catch (err) {
    return next(err);
  }
}

export async function downloadAudioTranscriptHandler(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 40);
    const period = sanitizeString(req.query.period || "", 20);
    const briefing = await generateAudioBriefing(userId, { period });

    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="ainewshub-briefing-${briefing.period}-${userId}.txt"`
    );
    return res.send(briefing.transcript);
  } catch (err) {
    return next(err);
  }
}

export async function synthesizeAudioHandler(req, res, next) {
  try {
    const text = sanitizeString(req.body?.text || "", 4000);
    const voice = sanitizeString(req.body?.voice || "", 80);
    if (!text) {
      return res.status(400).json({ message: "text is required for synthesis" });
    }
    const result = await synthesizeWithPiper(text, { voice });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
}

export async function listVideosHandler(req, res, next) {
  try {
    const limit = req.query.limit || 20;
    const category = sanitizeString(req.query.category || "", 40);
    const items = await listVideoNews({ limit, category });
    return res.json({ count: items.length, items });
  } catch (err) {
    return next(err);
  }
}

export async function registerYouTubeChannelHandler(req, res, next) {
  try {
    const { name, channelId, category, language } = req.body || {};
    if (!channelId) {
      return res.status(400).json({ message: "channelId (e.g. UC...) is required" });
    }
    const publisher = await registerYouTubeChannel({ name, channelId, category, language });
    return res.status(201).json({
      message: "YouTube channel RSS feed registered",
      publisher
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ message: err.message });
    }
    return next(err);
  }
}

export async function summarizeVideoHandler(req, res, next) {
  try {
    const newsId = sanitizeString(req.params.newsId, 60);
    const transcriptOverride = req.body?.transcript || "";
    const mode = sanitizeString(req.body?.mode || "medium", 20);
    const userId = req.authUser?.userId || sanitizeString(req.body?.userId || "anonymous", 40);

    const result = await summarizeVideoTranscript(newsId, {
      userId,
      transcriptOverride,
      mode
    });
    if (!result) {
      return res.status(404).json({ message: "Video news article not found" });
    }
    return res.json(result);
  } catch (err) {
    return next(err);
  }
}

export async function getClusterExplainerHandler(req, res, next) {
  try {
    const clusterId = sanitizeString(req.params.clusterId, 80);
    const force = req.query.refresh === "true";
    const userId = req.authUser?.userId || sanitizeString(req.query.userId || "anonymous", 40);

    const explainer = await getOrGenerateClusterExplainer(clusterId, { userId, force });
    if (!explainer) {
      return res.status(404).json({ message: "Story cluster not found" });
    }
    return res.json(explainer);
  } catch (err) {
    return next(err);
  }
}

export async function getWrappedReportHandler(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 40);
    const period = sanitizeString(req.query.period || "weekly", 20);
    const report = await generateWrappedReport(userId, { period });
    if (!report) {
      return res.status(404).json({ message: "User not found" });
    }
    return res.json(report);
  } catch (err) {
    return next(err);
  }
}

export async function getGamificationProfileHandler(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 40);
    const profile = await getUserGamificationProfile(userId);
    if (!profile) {
      return res.status(404).json({ message: "User not found" });
    }
    return res.json(profile);
  } catch (err) {
    return next(err);
  }
}

export async function updateLeagueOptInHandler(req, res, next) {
  try {
    const userId = sanitizeString(req.params.userId, 40);
    const { leagueOptIn, displayAlias } = req.body || {};
    const updated = await updateLeagueOptIn(userId, {
      leagueOptIn: typeof leagueOptIn === "boolean" ? leagueOptIn : undefined,
      displayAlias: typeof displayAlias === "string" ? displayAlias : undefined
    });
    if (!updated) {
      return res.status(404).json({ message: "User not found" });
    }
    return res.json(updated);
  } catch (err) {
    return next(err);
  }
}

export async function getLeaderboardHandler(req, res, next) {
  try {
    const league = sanitizeString(req.query.league || "All", 20);
    const limit = req.query.limit || 20;
    const viewerUserId = req.authUser?.userId || sanitizeString(req.query.userId || "", 40);
    const board = await getOptInLeaderboard({ league, limit, viewerUserId });
    return res.json(board);
  } catch (err) {
    return next(err);
  }
}
