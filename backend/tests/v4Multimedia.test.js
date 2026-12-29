import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import mongoose from "mongoose";

import { createApp } from "../app.js";
import { connectDB, disconnectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import News from "../models/News.js";
import ClusterExplainer from "../models/ClusterExplainer.js";
import {
  estimateSpeechSeconds,
  formatTimestamp,
  resetAudioBriefingService,
  setPiperFetchImpl,
  synthesizeWithPiper
} from "../services/audioBriefingService.js";
import {
  buildNoCookieEmbedUrl,
  buildYouTubeChannelFeedUrl,
  extractYouTubeVideoId
} from "../services/videoService.js";
import { parseFeedXml } from "../services/rssService.js";
import {
  computeLeagueTier,
  getIsoWeekKey,
  updateGamificationForAction
} from "../services/gamificationService.js";

const TEST_URI = process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017/news_recommendation_v4_multimedia_test";

// ===== Pure Unit Tests (zero external dependencies) =====

test("Audio briefing helpers format timestamps & estimate speech duration", () => {
  assert.equal(formatTimestamp(0), "00:00");
  assert.equal(formatTimestamp(125), "02:05");
  assert.ok(estimateSpeechSeconds("Breaking news from Bengaluru metro analytics corridor.") >= 6);
});

test("Piper TTS falls back gracefully to browser TTS when unconfigured", async () => {
  const prevProvider = process.env.TTS_PROVIDER;
  const prevUrl = process.env.PIPER_TTS_URL;
  process.env.TTS_PROVIDER = "browser";
  process.env.PIPER_TTS_URL = "";

  const res = await synthesizeWithPiper("Hello from AI NewsHub daily briefing.");
  assert.equal(res.provider, "browser");
  assert.equal(res.available, false);
  assert.equal(res.fallback, true);

  // Also test mocked Piper success path
  process.env.TTS_PROVIDER = "piper";
  process.env.PIPER_TTS_URL = "http://127.0.0.1:5002/api/tts";
  setPiperFetchImpl(async () => ({
    ok: true,
    status: 200,
    headers: { get: () => "audio/wav" },
    arrayBuffer: async () => Buffer.from("RIFFfakewav")
  }));

  const okRes = await synthesizeWithPiper("Testing Piper hook.");
  assert.equal(okRes.provider, "piper");
  assert.equal(okRes.available, true);
  assert.equal(okRes.fallback, false);
  assert.ok(okRes.audioBase64.length > 0);

  resetAudioBriefingService();
  process.env.TTS_PROVIDER = prevProvider ?? "";
  process.env.PIPER_TTS_URL = prevUrl ?? "";
});

test("YouTube video ID extraction, nocookie embed URL & Atom RSS parsing", () => {
  assert.equal(extractYouTubeVideoId("https://www.youtube.com/watch?v=aircAruvnKk"), "aircAruvnKk");
  assert.equal(extractYouTubeVideoId("https://youtu.be/aircAruvnKk?t=12"), "aircAruvnKk");
  assert.equal(extractYouTubeVideoId("https://www.youtube.com/shorts/aircAruvnKk"), "aircAruvnKk");
  assert.equal(extractYouTubeVideoId("https://evil.example/watch?v=aircAruvnKk"), "");

  assert.equal(
    buildNoCookieEmbedUrl("aircAruvnKk"),
    "https://www.youtube-nocookie.com/embed/aircAruvnKk?rel=0"
  );
  assert.equal(
    buildYouTubeChannelFeedUrl("UCYO_jab_esuFRV4b17AJtAw"),
    "https://www.youtube.com/feeds/videos.xml?channel_id=UCYO_jab_esuFRV4b17AJtAw"
  );
  assert.equal(buildYouTubeChannelFeedUrl("not-a-channel"), "");

  const sampleAtom = `
    <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
      <entry>
        <yt:videoId>aircAruvnKk</yt:videoId>
        <yt:channelId>UCYO_jab_esuFRV4b17AJtAw</yt:channelId>
        <title>Neural Networks Explained Visually</title>
        <link rel="alternate" href="https://www.youtube.com/watch?v=aircAruvnKk"/>
        <published>2026-12-20T10:00:00+00:00</published>
        <media:description>Visual overview of deep learning and quantized models.</media:description>
      </entry>
    </feed>
  `;
  const parsed = parseFeedXml(sampleAtom, "YouTube Test");
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].media?.type, "video");
  assert.equal(parsed[0].media?.videoId, "aircAruvnKk");
  assert.equal(parsed[0].media?.embedUrl, "https://www.youtube-nocookie.com/embed/aircAruvnKk?rel=0");
});

test("Gamification v2 league tiers & ISO week key math", () => {
  assert.equal(computeLeagueTier(0), "Bronze");
  assert.equal(computeLeagueTier(120), "Silver");
  assert.equal(computeLeagueTier(350), "Gold");
  assert.equal(computeLeagueTier(800), "Platinum");
  assert.match(getIsoWeekKey(new Date("2026-12-29T00:00:00Z")), /^\d{4}-W\d{2}$/);
});

// ===== Integration Tests (MongoDB + Express API) =====

let app;
let dbReady = false;

test.before(async () => {
  try {
    await connectDB(TEST_URI);
    await resetAndSeed();
    app = createApp({ enableRateLimit: false });
    dbReady = true;
  } catch {
    dbReady = false;
  }
});

test.after(async () => {
  if (dbReady) {
    await mongoose.connection.dropDatabase().catch(() => {});
    await disconnectDB();
  }
});

test("GET /api/v1/multimedia/audio-briefing/:userId returns intro + 5 stories + outro & transcript", async t => {
  if (!dbReady) return t.skip("MongoDB unavailable in environment");

  const res = await request(app).get("/api/v1/multimedia/audio-briefing/U101?period=morning");
  assert.equal(res.status, 200);
  assert.equal(res.body.storyCount, 5);
  assert.equal(res.body.chapters[0].kind, "intro");
  assert.equal(res.body.chapters[res.body.chapters.length - 1].kind, "outro");
  assert.ok(res.body.totalDurationSeconds > 30);
  assert.ok(res.body.transcript.includes("[00:00]"));

  const txRes = await request(app).get("/api/v1/multimedia/audio-briefing/U101/transcript?period=morning");
  assert.equal(txRes.status, 200);
  assert.match(txRes.headers["content-type"], /text\/plain/);
  assert.ok(txRes.text.includes("AI NewsHub Daily Audio Briefing Transcript"));
});

test("Video news endpoints + minimal CSP allows youtube-nocookie.com frame-src", async t => {
  if (!dbReady) return t.skip("MongoDB unavailable in environment");

  const listRes = await request(app).get("/api/v1/multimedia/videos");
  assert.equal(listRes.status, 200);
  assert.ok(listRes.body.count >= 1);
  assert.equal(listRes.body.items[0].media.videoProvider, "youtube");
  assert.match(listRes.body.items[0].media.embedUrl, /^https:\/\/www\.youtube-nocookie\.com\/embed\//);
  assert.match(listRes.headers["content-security-policy"] || "", /frame-src[^;]*https:\/\/www\.youtube-nocookie\.com/);

  const sumRes = await request(app)
    .post("/api/v1/multimedia/videos/N119/summarize")
    .send({ mode: "short" });
  assert.equal(sumRes.status, 200);
  assert.ok(sumRes.body.summary.length > 10);

  const ytRes = await request(app)
    .post("/api/v1/multimedia/youtube/channel")
    .send({ name: "Science Video Desk", channelId: "UCYO_jab_esuFRV4b17AJtAw", category: "Science" });
  assert.equal(ytRes.status, 201);
  assert.equal(
    ytRes.body.publisher.rssUrl,
    "https://www.youtube.com/feeds/videos.xml?channel_id=UCYO_jab_esuFRV4b17AJtAw"
  );
});

test("Cluster Explainer caches result and auto-regenerates when the cluster grows", async t => {
  if (!dbReady) return t.skip("MongoDB unavailable in environment");

  await ClusterExplainer.deleteMany({ clusterId: "CL-AI-ENTERPRISE" });

  // 1st call generates & stores in MongoDB
  const first = await request(app).get("/api/v1/multimedia/explainers/CL-AI-ENTERPRISE");
  assert.equal(first.status, 200);
  assert.equal(first.body.cached, false);
  assert.ok(first.body.background.length > 20);
  assert.ok(first.body.keyPlayers.length >= 1);
  assert.ok(first.body.timeline.length >= 2);
  assert.ok(first.body.whatToWatchNext.length >= 2);
  const initialCount = first.body.articleCount;

  // 2nd call hits cache
  const second = await request(app).get("/api/v1/multimedia/explainers/CL-AI-ENTERPRISE");
  assert.equal(second.status, 200);
  assert.equal(second.body.cached, true);
  assert.equal(second.body.articleCount, initialCount);

  // Add a new article to the cluster -> explainer MUST auto-regenerate
  await News.create({
    newsId: "N999-CLUSTER-GROW",
    title: "Enterprise AI Governance Standards Adopted by Cloud Providers",
    description: "Major enterprise cloud vendors announced unified open-weight model audit standards.",
    category: "Technology",
    source: "Cloud Weekly",
    clusterId: "CL-AI-ENTERPRISE",
    publishedAt: new Date()
  });

  const third = await request(app).get("/api/v1/multimedia/explainers/CL-AI-ENTERPRISE");
  assert.equal(third.status, 200);
  assert.equal(third.body.cached, false);
  assert.equal(third.body.regenerated, true);
  assert.equal(third.body.articleCount, initialCount + 1);
});

test("Personal Weekly & Yearly Wrapped report computes stats, bias balance & languages", async t => {
  if (!dbReady) return t.skip("MongoDB unavailable in environment");

  const weekly = await request(app).get("/api/v1/multimedia/wrapped/U101?period=weekly");
  assert.equal(weekly.status, 200);
  assert.equal(weekly.body.period, "weekly");
  assert.ok(weekly.body.stats.totalEngagements >= 1);
  assert.ok(weekly.body.biasBalance.balanceScore >= 20);
  assert.ok(Array.isArray(weekly.body.languagesRead));
  assert.ok(weekly.body.shareCard.highlights.length >= 3);

  const yearly = await request(app).get("/api/v1/multimedia/wrapped/U101?period=yearly");
  assert.equal(yearly.status, 200);
  assert.equal(yearly.body.period, "yearly");
  assert.equal(yearly.body.periodLabel, "Year in News");
});

test("Gamification v2 challenges, badge families & strictly opt-in privacy-safe leaderboard", async t => {
  if (!dbReady) return t.skip("MongoDB unavailable in environment");

  await updateGamificationForAction("U101", "read", 90);

  const prof = await request(app).get("/api/v1/multimedia/gamification/U101");
  assert.equal(prof.status, 200);
  assert.equal(prof.body.challenges.length, 4);
  const families = prof.body.badgeFamilies.map(f => f.family);
  assert.ok(families.includes("Fact-Checker"));
  assert.ok(families.includes("Polyglot"));
  assert.ok(families.includes("Explorer"));

  // U102 is opted OUT by default -> must NOT appear on leaderboard, and no emails exposed
  const board = await request(app).get("/api/v1/multimedia/leaderboard");
  assert.equal(board.status, 200);
  assert.ok(board.body.entries.some(e => e.alias === "BengaluruReader"));
  for (const entry of board.body.entries) {
    assert.equal("email" in entry, false);
    assert.equal("passwordHash" in entry, false);
    assert.notEqual(entry.alias, "Rahul");
  }

  // Opt U102 in with an alias -> now appears with alias only
  const optRes = await request(app)
    .patch("/api/v1/multimedia/gamification/U102/league-opt-in")
    .send({ leagueOptIn: true, displayAlias: "MysuruScout" });
  assert.equal(optRes.status, 200);
  assert.equal(optRes.body.leagueOptIn, true);

  const boardAfter = await request(app).get("/api/v1/multimedia/leaderboard");
  assert.ok(boardAfter.body.entries.some(e => e.alias === "MysuruScout"));
});
