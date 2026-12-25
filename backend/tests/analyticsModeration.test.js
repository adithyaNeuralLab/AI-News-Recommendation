import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

import { createApp } from "../app.js";
import { connectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import {
  MULTILINGUAL_PROFANITY_LEXICON,
  evaluateCommentModeration,
  scoreCommentLocally
} from "../services/moderationService.js";
import {
  computeFlagBucket,
  evaluateFlagForUser
} from "../services/featureFlagService.js";
import { exportAdminAnalyticsCsv } from "../services/adminAnalyticsService.js";
import { resetRssService, setRssFetchImpl, syncRssFeeds } from "../services/rssService.js";
import { getOutboxLog, resetMailService } from "../services/mailService.js";
import {
  FEED_CACHE,
  syncTombstonesFromServer
} from "../../frontend/js/swStrategies.js";
import Interaction from "../models/Interaction.js";
import News from "../models/News.js";
import Notification from "../models/Notification.js";
import Publisher from "../models/Publisher.js";
import User from "../models/User.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const testMongoUri =
  process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017/news_recommendation_test_analytics_mod";

// ============================================================================
// Pure Unit Tests (run without MongoDB)
// ============================================================================

test("multilingual moderation covers all 7 languages and enforces toxicity/spam thresholds", async () => {
  const expectedLangs = ["en", "kn", "hi", "ta", "te", "mr", "bn"];
  for (const lang of expectedLangs) {
    assert.ok(
      Array.isArray(MULTILINGUAL_PROFANITY_LEXICON[lang]) && MULTILINGUAL_PROFANITY_LEXICON[lang].length >= 5,
      `Profanity lexicon for '${lang}' must be populated`
    );
  }

  // Clean comment passes below threshold
  const clean = await evaluateCommentModeration("Great analysis of renewable energy adoption across Karnataka!", {
    threshold: 0.7,
    useLlm: false
  });
  assert.equal(clean.autoHidden, false);
  assert.ok(clean.score < 0.2);

  // Profane comments across multiple supported scripts exceed threshold and auto-hide
  const samples = [
    { lang: "en", text: "You are a complete idiot and bastard!" },
    { lang: "kn", text: "ಇದು ಬೇವರ್ಸಿ ಸುದ್ದಿ" },
    { lang: "hi", text: "यह बहुत कमीना आदमी है" },
    { lang: "ta", text: "நீ ஒரு முட்டாள்" },
    { lang: "te", text: "నువ్వు ఒక వెధవ" },
    { lang: "mr", text: "तो खूप हरामखोर आहे" },
    { lang: "bn", text: "তুই একটা হারামজাদা" }
  ];

  for (const s of samples) {
    const res = await evaluateCommentModeration(s.text, { threshold: 0.7, useLlm: false });
    assert.equal(res.autoHidden, true, `Expected ${s.lang} abusive comment to auto-hide (score=${res.score})`);
    assert.ok(res.score >= 0.7);
  }

  // Promotional link spam exceeds threshold
  const spam = await evaluateCommentModeration(
    "FREE CRYPTO GUARANTEED PROFIT! Click here now https://spam1.test https://spam2.test",
    { threshold: 0.7, useLlm: false }
  );
  assert.equal(spam.autoHidden, true);
  assert.ok(spam.flags.includes("excessive_links"));
  assert.ok(spam.flags.includes("promotional_spam"));

  // Custom high threshold respects caller setting
  const singleHit = scoreCommentLocally("This is a moron take");
  const strictRes = await evaluateCommentModeration("This is a moron take", { threshold: 0.95, useLlm: false });
  assert.ok(singleHit.score >= 0.7 && singleHit.score < 0.95);
  assert.equal(strictRes.autoHidden, false);
});

test("feature flag bucketing is deterministic, uniformly distributed, and respects role targeting", () => {
  const b1 = computeFlagBucket("new_dashboard", "U101");
  const b2 = computeFlagBucket("new_dashboard", "U101");
  assert.equal(b1, b2);
  assert.ok(b1 >= 0 && b1 < 100);

  // 50% rollout over 500 synthetic users should land close to 50% (between 40% and 60%)
  const halfFlag = { key: "exp_rollout", enabled: true, rolloutPercentage: 50, targetRoles: [] };
  let enabledCount = 0;
  for (let i = 0; i < 500; i++) {
    if (evaluateFlagForUser(halfFlag, { userId: `USER_${i}`, role: "reader" }).enabled) {
      enabledCount++;
    }
  }
  assert.ok(enabledCount >= 200 && enabledCount <= 300, `Expected ~250 enabled out of 500, got ${enabledCount}`);

  // Disabled flag always off
  assert.equal(
    evaluateFlagForUser({ key: "off", enabled: false, rolloutPercentage: 100, targetRoles: [] }, { userId: "U101", role: "admin" }).enabled,
    false
  );

  // Role targeting allows admin/editor, blocks reader
  const roleFlag = { key: "editor_tool", enabled: true, rolloutPercentage: 100, targetRoles: ["admin", "editor"] };
  assert.equal(evaluateFlagForUser(roleFlag, { userId: "U101", role: "admin" }).enabled, true);
  assert.equal(evaluateFlagForUser(roleFlag, { userId: "U103", role: "editor" }).enabled, true);
  assert.equal(evaluateFlagForUser(roleFlag, { userId: "U102", role: "reader" }).enabled, false);
});

test("Service Worker tombstone sync purges unpublished articles from direct and feed caches", async () => {
  const store = new Map();
  store.set(
    "http://localhost:5000/api/v1/news/N_BAD",
    new Response(JSON.stringify({ newsId: "N_BAD", title: "Retracted Story" }), {
      headers: { "Content-Type": "application/json" }
    })
  );
  store.set(
    "http://localhost:5000/api/v1/news?limit=50",
    new Response(
      JSON.stringify([
        { newsId: "N_BAD", title: "Retracted Story" },
        { newsId: "N_GOOD", title: "Verified Story" }
      ]),
      { headers: { "Content-Type": "application/json" } }
    )
  );
  store.set(
    "http://localhost:5000/api/v1/recommendations/U101",
    new Response(
      JSON.stringify({
        recommendations: [
          { newsId: "N_BAD", title: "Retracted Story" },
          { newsId: "N_GOOD", title: "Verified Story" }
        ]
      }),
      { headers: { "Content-Type": "application/json" } }
    )
  );

  const mockCache = {
    keys: async () => Array.from(store.keys()),
    match: async req => {
      const hit = store.get(req);
      return hit ? hit.clone() : undefined;
    },
    put: async (req, res) => {
      store.set(req, res);
    },
    delete: async req => store.delete(req)
  };
  const mockCaches = { open: async () => mockCache };
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        serverTime: new Date().toISOString(),
        tombstones: [{ newsId: "N_BAD", action: "unpublished", reason: "Retracted" }]
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );

  const result = await syncTombstonesFromServer({
    caches: mockCaches,
    fetch: mockFetch,
    feedCacheName: FEED_CACHE
  });

  assert.equal(result.purgedCacheEntries, 3);
  assert.equal(store.has("http://localhost:5000/api/v1/news/N_BAD"), false);

  const updatedFeed = await store.get("http://localhost:5000/api/v1/news?limit=50").json();
  assert.deepEqual(updatedFeed.map(a => a.newsId), ["N_GOOD"]);

  const updatedRecs = await store.get("http://localhost:5000/api/v1/recommendations/U101").json();
  assert.deepEqual(updatedRecs.recommendations.map(a => a.newsId), ["N_GOOD"]);
});

test("analytics CSV export neutralizes spreadsheet formulas", () => {
  const csv = exportAdminAnalyticsCsv({
    activeUsers: { dau: 2, wau: 4, mau: 8, stickinessPct: 25, dailySeries: [] },
    funnel: { stages: [] },
    segments: { languageSplit: [], regionSplit: [], sessionLength: { avgSeconds: 90, medianSeconds: 60 } },
    topContent: {
      topArticles: [{ title: "=SUM(A1:A5)", source: "EvilFeed", totalEngagements: 5, reads: 3 }],
      topPublishers: [],
      topTopics: []
    },
    cohorts: []
  });
  assert.ok(csv.includes("\"'=SUM(A1:A5)\""));
});

// ============================================================================
// HTTP + MongoDB Integration Tests
// ============================================================================

test("Analytics & Moderation Suite integration: pipelines, auto-mod/appeals/shadow-ban, RSS auto-disable, flags, reports & takedowns", async t => {
  process.env.NODE_ENV = "test";
  await connectDB(testMongoUri);
  await resetAndSeed();
  resetMailService();
  resetRssService();

  const app = createApp({ frontendDir, enableRateLimit: false });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    resetRssService();
    resetMailService();
    await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  // 1. Controlled fixtures for Analytics Aggregation Pipelines (DAU/WAU/MAU + Funnel + Segments + CSV)
  await Interaction.deleteMany({});
  const nowMs = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  const sampleNews = await News.find().limit(4).lean();
  const [n0, n1, n2, n3] = sampleNews.map(n => n.newsId);

  await Interaction.insertMany([
    // U101 active today (DAU + WAU + MAU): full funnel view -> summary -> read -> share on n0
    { userId: "U101", newsId: n0, action: "view", durationSeconds: 20, timestamp: new Date(nowMs - 2 * 3600 * 1000) },
    { userId: "U101", newsId: n0, action: "summary", durationSeconds: 30, timestamp: new Date(nowMs - 1.9 * 3600 * 1000) },
    { userId: "U101", newsId: n0, action: "read", durationSeconds: 120, timestamp: new Date(nowMs - 1.8 * 3600 * 1000) },
    { userId: "U101", newsId: n0, action: "share", durationSeconds: 10, timestamp: new Date(nowMs - 1.7 * 3600 * 1000) },
    // U102 active 3 days ago (WAU + MAU, NOT DAU): view -> summary -> read on n1
    { userId: "U102", newsId: n1, action: "view", durationSeconds: 15, timestamp: new Date(nowMs - 3 * DAY) },
    { userId: "U102", newsId: n1, action: "summary", durationSeconds: 25, timestamp: new Date(nowMs - 3 * DAY + 10000) },
    { userId: "U102", newsId: n1, action: "read", durationSeconds: 90, timestamp: new Date(nowMs - 3 * DAY + 20000) },
    // U103 active 15 days ago (MAU only): view -> summary on n2, and view-only on n3
    { userId: "U103", newsId: n2, action: "view", durationSeconds: 10, timestamp: new Date(nowMs - 15 * DAY) },
    { userId: "U103", newsId: n2, action: "summary", durationSeconds: 20, timestamp: new Date(nowMs - 15 * DAY + 5000) },
    { userId: "U103", newsId: n3, action: "view", durationSeconds: 10, timestamp: new Date(nowMs - 15 * DAY + 10000) }
  ]);

  const auRes = await fetch(`${baseUrl}/api/v1/admin/analytics/active-users?actorUserId=U101`);
  assert.equal(auRes.status, 200);
  const auBody = await auRes.json();
  assert.equal(auBody.dau, 1);
  assert.equal(auBody.wau, 2);
  assert.equal(auBody.mau, 3);

  const funnelRes = await fetch(`${baseUrl}/api/v1/admin/analytics/funnel?actorUserId=U101`);
  assert.equal(funnelRes.status, 200);
  const funnelBody = await funnelRes.json();
  const stageMap = Object.fromEntries(funnelBody.stages.map(s => [s.stage, s.count]));
  assert.deepEqual(stageMap, { view: 4, summary: 3, read: 2, share: 1 });
  assert.equal(funnelBody.stages[3].conversionFromStartPct, 25);

  const overviewAnalytics = await fetch(`${baseUrl}/api/v1/admin/analytics/overview?actorUserId=U101`);
  assert.equal(overviewAnalytics.status, 200);
  const ovBody = await overviewAnalytics.json();
  assert.ok(ovBody.segments.languageSplit.length >= 1);
  assert.ok(ovBody.segments.sessionLength.avgSeconds > 0);
  assert.ok(ovBody.topContent.topArticles.length >= 1);

  const csvRes = await fetch(`${baseUrl}/api/v1/admin/analytics/export?actorUserId=U101`);
  assert.equal(csvRes.status, 200);
  assert.ok((csvRes.headers.get("content-type") || "").includes("text/csv"));
  const csvText = await csvRes.text();
  assert.ok(csvText.includes("active_users"));
  assert.ok(csvText.includes("funnel"));

  // 2. Automated comment moderation + appeal flow + shadow-ban
  const toxicCommentRes = await fetch(`${baseUrl}/api/v1/social/comments/${n0}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: "U102", body: "You are a total idiot and bastard!" })
  });
  assert.equal(toxicCommentRes.status, 201);
  const toxicComment = await toxicCommentRes.json();
  assert.equal(toxicComment.status, "hidden");
  assert.equal(toxicComment.moderation.autoHidden, true);

  // Other reader does not see hidden comment; author sees it and submits appeal
  const publicComments = await (await fetch(`${baseUrl}/api/v1/social/comments/${n0}?viewerUserId=U103`)).json();
  assert.equal(publicComments.some(c => c.commentId === toxicComment.commentId), false);

  const appealRes = await fetch(`${baseUrl}/api/v1/social/comments/${toxicComment.commentId}/appeal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: "U102", reason: "Quoting a movie line, please review" })
  });
  assert.equal(appealRes.status, 200);

  const resolveRes = await fetch(
    `${baseUrl}/api/v1/admin/moderation/appeals/${toxicComment.commentId}?actorUserId=U101`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approve", note: "Approved after context review" })
    }
  );
  assert.equal(resolveRes.status, 200);
  const afterApprove = await (await fetch(`${baseUrl}/api/v1/social/comments/${n0}?viewerUserId=U103`)).json();
  assert.equal(afterApprove.some(c => c.commentId === toxicComment.commentId), true);

  // Shadow-ban U102 -> clean comment saved as shadow_hidden (visible ONLY to U102, invisible to U103)
  const banRes = await fetch(`${baseUrl}/api/v1/admin/users/U102/shadow-ban?actorUserId=U101`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ shadowBanned: true, reason: "Testing shadow-ban" })
  });
  assert.equal(banRes.status, 200);

  const shadowComment = await (
    await fetch(`${baseUrl}/api/v1/social/comments/${n1}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "U102", body: "Constructive comment from shadow-banned user" })
    })
  ).json();
  assert.equal(shadowComment.status, "shadow_hidden");

  const authorSees = await (await fetch(`${baseUrl}/api/v1/social/comments/${n1}?viewerUserId=U102`)).json();
  const otherSees = await (await fetch(`${baseUrl}/api/v1/social/comments/${n1}?viewerUserId=U103`)).json();
  assert.equal(authorSees.some(c => c.commentId === shadowComment.commentId), true);
  assert.equal(otherSees.some(c => c.commentId === shadowComment.commentId), false);

  // 3. Publisher Quality Dashboard & Auto-disable after N consecutive RSS failures
  await Publisher.updateMany({}, { $set: { rssUrl: "" } });
  const testPub = await Publisher.create({
    publisherId: "PUB_FAIL_TEST",
    name: "Failing Feed Press",
    rssUrl: "https://failing-feed.example.com/rss.xml",
    category: "Technology",
    language: "en",
    active: true
  });

  setRssFetchImpl(async () => ({ ok: false, status: 503, text: async () => "Service Unavailable" }));
  await syncRssFeeds({ maxConsecutiveFailures: 3 });
  await syncRssFeeds({ maxConsecutiveFailures: 3 });
  const thirdRun = await syncRssFeeds({ maxConsecutiveFailures: 3 });
  assert.ok(thirdRun.autoDisabledFeeds.includes(testPub.publisherId));

  const disabledPub = await Publisher.findOne({ publisherId: testPub.publisherId }).lean();
  assert.equal(disabledPub.active, false);
  assert.equal(disabledPub.ingestionHealth.autoDisabled, true);
  assert.equal(disabledPub.ingestionHealth.consecutiveFailures, 3);
  assert.ok(disabledPub.ingestionHealth.errorLogs.length >= 3);

  const adminNotif = await Notification.findOne({ userId: "U101", title: /Auto-Disabled/i }).lean();
  assert.ok(adminNotif, "Admin should be notified when a failing RSS feed is auto-disabled");

  const reEnableRes = await fetch(
    `${baseUrl}/api/v1/admin/publishers/${testPub.publisherId}/re-enable?actorUserId=U101`,
    { method: "POST" }
  );
  assert.equal(reEnableRes.status, 200);
  const reEnabledPub = await Publisher.findOne({ publisherId: testPub.publisherId }).lean();
  assert.equal(reEnabledPub.active, true);
  assert.equal(reEnabledPub.ingestionHealth.consecutiveFailures, 0);

  // 4. Feature flags CRUD + evaluation
  const createFlagRes = await fetch(`${baseUrl}/api/v1/admin/flags?actorUserId=U101`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      key: "beta_editors_panel",
      name: "Beta Editors Panel",
      enabled: true,
      rolloutPercentage: 100,
      targetRoles: ["admin", "editor"]
    })
  });
  assert.equal(createFlagRes.status, 200);

  const evalAdmin = await (await fetch(`${baseUrl}/api/v1/flags/evaluate?userId=U101`)).json();
  const evalReader = await (await fetch(`${baseUrl}/api/v1/flags/evaluate?userId=U102`)).json();
  assert.equal(evalAdmin.flags.beta_editors_panel, true);
  assert.equal(evalReader.flags.beta_editors_panel, false);

  // 5. Weekly admin email report
  resetMailService();
  const reportRes = await fetch(`${baseUrl}/api/v1/admin/reports/weekly/send?actorUserId=U101`, {
    method: "POST"
  });
  assert.equal(reportRes.status, 200);
  const reportBody = await reportRes.json();
  assert.ok(reportBody.deliveries.length >= 1);
  assert.ok(getOutboxLog().some(m => /Weekly Admin Report/i.test(m.subject)));

  // 6. Content takedown workflow -> excluded from feed, 410 Gone, Tombstone sync, and restore
  const takedownRes = await fetch(`${baseUrl}/api/v1/admin/takedown/${n0}?actorUserId=U101`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "unpublished", reason: "Verified retraction request" })
  });
  assert.equal(takedownRes.status, 200);

  const feedAfterTakedown = await (await fetch(`${baseUrl}/api/v1/news?limit=100`)).json();
  assert.equal(feedAfterTakedown.some(a => a.newsId === n0), false);

  const singleAfterTakedown = await fetch(`${baseUrl}/api/v1/news/${n0}`);
  assert.equal(singleAfterTakedown.status, 410);

  const tombRes = await fetch(`${baseUrl}/api/v1/sync/tombstones`);
  assert.equal(tombRes.status, 200);
  const tombBody = await tombRes.json();
  assert.ok(tombBody.tombstones.some(tb => tb.newsId === n0 && tb.action === "unpublished"));

  // Restore clears tombstone and brings article back
  const restoreRes = await fetch(`${baseUrl}/api/v1/admin/takedown/${n0}/restore?actorUserId=U101`, {
    method: "POST"
  });
  assert.equal(restoreRes.status, 200);
  const singleAfterRestore = await fetch(`${baseUrl}/api/v1/news/${n0}`);
  assert.equal(singleAfterRestore.status, 200);
});
