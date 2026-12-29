import test from "node:test";
import assert from "node:assert/strict";
import path from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";

import { createApp } from "../app.js";
import { connectDB } from "../config/db.js";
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const TEST_URI =
  process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017/news_recommendation_v4_multimedia_test";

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

// ===== Integration Tests (Native Node HTTP + Fetch + MongoDB) =====

test("v4.0 Multimedia APIs: Audio Briefing, YouTube News, Story Explainers, Wrapped & Gamification v2", async t => {
  process.env.NODE_ENV = "test";
  await connectDB(TEST_URI);
  await resetAndSeed();

  const app = createApp({ frontendDir, enableRateLimit: false });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  // 1. Podcast-style Daily Audio Briefing (intro + 5 stories + outro) & transcript
  const briefingRes = await fetch(`${baseUrl}/api/v1/multimedia/audio-briefing/U101?period=morning`);
  assert.equal(briefingRes.status, 200);
  const briefing = await briefingRes.json();
  assert.equal(briefing.storyCount, 5);
  assert.equal(briefing.chapters[0].kind, "intro");
  assert.equal(briefing.chapters[briefing.chapters.length - 1].kind, "outro");
  assert.ok(briefing.totalDurationSeconds > 30);
  assert.ok(briefing.transcript.includes("[00:00]"));

  const txRes = await fetch(`${baseUrl}/api/v1/multimedia/audio-briefing/U101/transcript?period=morning`);
  assert.equal(txRes.status, 200);
  assert.match(txRes.headers.get("content-type") || "", /text\/plain/);
  const txText = await txRes.text();
  assert.ok(txText.includes("AI NewsHub Daily Audio Briefing Transcript"));

  // 2. Video / YouTube news + minimal CSP frame-src + transcript summarization + channel RSS
  const listRes = await fetch(`${baseUrl}/api/v1/multimedia/videos`);
  assert.equal(listRes.status, 200);
  assert.match(
    listRes.headers.get("content-security-policy") || "",
    /frame-src[^;]*https:\/\/www\.youtube-nocookie\.com/
  );
  const listBody = await listRes.json();
  assert.ok(listBody.count >= 1);
  assert.equal(listBody.items[0].media.videoProvider, "youtube");
  assert.match(listBody.items[0].media.embedUrl, /^https:\/\/www\.youtube-nocookie\.com\/embed\//);

  const sumRes = await fetch(`${baseUrl}/api/v1/multimedia/videos/N119/summarize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "short" })
  });
  assert.equal(sumRes.status, 200);
  const sumBody = await sumRes.json();
  assert.ok(sumBody.summary.length > 10);

  const ytRes = await fetch(`${baseUrl}/api/v1/multimedia/youtube/channel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Science Video Desk",
      channelId: "UCYO_jab_esuFRV4b17AJtAw",
      category: "Science"
    })
  });
  assert.equal(ytRes.status, 201);
  const ytBody = await ytRes.json();
  assert.equal(
    ytBody.publisher.rssUrl,
    "https://www.youtube.com/feeds/videos.xml?channel_id=UCYO_jab_esuFRV4b17AJtAw"
  );

  // 3. Story Explainer caching & auto-regeneration when cluster grows
  await ClusterExplainer.deleteMany({ clusterId: "CL-AI-ENTERPRISE" });

  const firstExpRes = await fetch(`${baseUrl}/api/v1/multimedia/explainers/CL-AI-ENTERPRISE`);
  assert.equal(firstExpRes.status, 200);
  const firstExp = await firstExpRes.json();
  assert.equal(firstExp.cached, false);
  assert.ok(firstExp.background.length > 20);
  assert.ok(firstExp.keyPlayers.length >= 1);
  assert.ok(firstExp.timeline.length >= 2);
  assert.ok(firstExp.whatToWatchNext.length >= 2);
  const initialCount = firstExp.articleCount;

  const secondExpRes = await fetch(`${baseUrl}/api/v1/multimedia/explainers/CL-AI-ENTERPRISE`);
  assert.equal(secondExpRes.status, 200);
  const secondExp = await secondExpRes.json();
  assert.equal(secondExp.cached, true);
  assert.equal(secondExp.articleCount, initialCount);

  await News.create({
    newsId: "N999-CLUSTER-GROW",
    title: "Enterprise AI Governance Standards Adopted by Cloud Providers",
    description: "Major enterprise cloud vendors announced unified open-weight model audit standards.",
    category: "Technology",
    source: "Cloud Weekly",
    clusterId: "CL-AI-ENTERPRISE",
    publishedAt: new Date()
  });

  const thirdExpRes = await fetch(`${baseUrl}/api/v1/multimedia/explainers/CL-AI-ENTERPRISE`);
  assert.equal(thirdExpRes.status, 200);
  const thirdExp = await thirdExpRes.json();
  assert.equal(thirdExp.cached, false);
  assert.equal(thirdExp.regenerated, true);
  assert.equal(thirdExp.articleCount, initialCount + 1);

  // 4. Personal Weekly & Yearly Wrapped report
  const weeklyRes = await fetch(`${baseUrl}/api/v1/multimedia/wrapped/U101?period=weekly`);
  assert.equal(weeklyRes.status, 200);
  const weekly = await weeklyRes.json();
  assert.equal(weekly.period, "weekly");
  assert.ok(weekly.stats.totalEngagements >= 1);
  assert.ok(weekly.biasBalance.balanceScore >= 20);
  assert.ok(Array.isArray(weekly.languagesRead));
  assert.ok(weekly.shareCard.highlights.length >= 3);

  const yearlyRes = await fetch(`${baseUrl}/api/v1/multimedia/wrapped/U101?period=yearly`);
  assert.equal(yearlyRes.status, 200);
  const yearly = await yearlyRes.json();
  assert.equal(yearly.period, "yearly");
  assert.equal(yearly.periodLabel, "Year in News");

  // 5. Gamification v2: weekly challenges, badge families & strictly opt-in privacy-safe leaderboard
  await updateGamificationForAction("U101", "read", 90);

  const profRes = await fetch(`${baseUrl}/api/v1/multimedia/gamification/U101`);
  assert.equal(profRes.status, 200);
  const prof = await profRes.json();
  assert.equal(prof.challenges.length, 4);
  const families = prof.badgeFamilies.map(f => f.family);
  assert.ok(families.includes("Fact-Checker"));
  assert.ok(families.includes("Polyglot"));
  assert.ok(families.includes("Explorer"));

  // U102 is opted OUT by default -> must NOT appear, and zero emails exposed
  const boardRes = await fetch(`${baseUrl}/api/v1/multimedia/leaderboard`);
  assert.equal(boardRes.status, 200);
  const board = await boardRes.json();
  assert.ok(board.entries.some(e => e.alias === "BengaluruReader"));
  for (const entry of board.entries) {
    assert.equal("email" in entry, false);
    assert.equal("passwordHash" in entry, false);
    assert.notEqual(entry.alias, "Rahul");
  }

  // Opt U102 in with an alias -> now appears with alias only
  const optRes = await fetch(`${baseUrl}/api/v1/multimedia/gamification/U102/league-opt-in`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ leagueOptIn: true, displayAlias: "MysuruScout" })
  });
  assert.equal(optRes.status, 200);
  const optBody = await optRes.json();
  assert.equal(optBody.leagueOptIn, true);

  const boardAfterRes = await fetch(`${baseUrl}/api/v1/multimedia/leaderboard`);
  assert.equal(boardAfterRes.status, 200);
  const boardAfter = await boardAfterRes.json();
  assert.ok(boardAfter.entries.some(e => e.alias === "MysuruScout"));
});
