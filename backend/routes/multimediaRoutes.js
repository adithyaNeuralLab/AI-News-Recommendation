import express from "express";
import {
  downloadAudioTranscriptHandler,
  getAudioBriefingHandler,
  getClusterExplainerHandler,
  getGamificationProfileHandler,
  getLeaderboardHandler,
  getWrappedReportHandler,
  listVideosHandler,
  registerYouTubeChannelHandler,
  summarizeVideoHandler,
  synthesizeAudioHandler,
  updateLeagueOptInHandler
} from "../controllers/multimediaController.js";

const router = express.Router();

// Audio Briefings (Podcast-style daily briefing + optional Piper TTS hook)
router.get("/audio-briefing/:userId", getAudioBriefingHandler);
router.get("/audio-briefing/:userId/transcript", downloadAudioTranscriptHandler);
router.post("/audio-briefing/synthesize", synthesizeAudioHandler);

// Video / YouTube News (privacy-enhanced nocookie embeds + transcript summarization)
router.get("/videos", listVideosHandler);
router.post("/youtube/channel", registerYouTubeChannelHandler);
router.post("/videos/:newsId/summarize", summarizeVideoHandler);

// Story Explainers (cached per cluster, auto-regenerated when cluster grows)
router.get("/explainers/:clusterId", getClusterExplainerHandler);

// Personal Weekly Wrapped & Year in News
router.get("/wrapped/:userId", getWrappedReportHandler);

// Gamification v2 (Weekly Challenges, Badge Families, Opt-In Privacy-Safe Leagues)
router.get("/gamification/:userId", getGamificationProfileHandler);
router.patch("/gamification/:userId/league-opt-in", updateLeagueOptInHandler);
router.get("/leaderboard", getLeaderboardHandler);

export default router;
