import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connectDB, disconnectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import { createApp } from "../app.js";
import User from "../models/User.js";
import Interaction from "../models/Interaction.js";
import {
  applyIncrementalProfileUpdate,
  assignExperimentArm,
  buildUserInterestVector,
  computePerspectiveBalance,
  computeSignalWeight,
  computeTimeDecay,
  mmrRerank
} from "../services/modelCService.js";
import {
  catalogCoverage,
  evaluateModelsOnDataset,
  intraListDiversity,
  ndcgAtK,
  precisionAtK,
  recallAtK
} from "../services/evaluationService.js";
import {
  cosineSimilarity,
  resetEmbeddingProvider,
  setLocalPipelineLoader
} from "../services/embeddingService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/news_recommendation_test_modelc";

// ---------------------------------------------------------------------------
// Pure Unit Tests (no MongoDB required)
// ---------------------------------------------------------------------------

test("Exponential time decay follows exact half-life math and bounds", () => {
  const now = Date.UTC(2026, 11, 21, 12, 0, 0);
  const dayMs = 24 * 60 * 60 * 1000;

  assert.equal(computeTimeDecay(now, now, 14), 1);
  assert.ok(Math.abs(computeTimeDecay(now - 14 * dayMs, now, 14) - 0.5) < 1e-6);
  assert.ok(Math.abs(computeTimeDecay(now - 28 * dayMs, now, 14) - 0.25) < 1e-6);
  assert.ok(computeTimeDecay(now - 365 * dayMs, now, 14) >= 0.01);

  // Dwell, scroll, and TTS increase signal weight monotonically
  const wRead = computeSignalWeight({ action: "read", durationSeconds: 10 });
  const wDeepRead = computeSignalWeight({ action: "read", durationSeconds: 120, scrollDepth: 85 });
  const wBookmark = computeSignalWeight({ action: "bookmark", durationSeconds: 60 });
  assert.ok(wDeepRead > wRead);
  assert.ok(wBookmark > wRead);
});

test("Per-user interest vector and incremental updates tilt toward recent high-weight articles", () => {
  const now = Date.UTC(2026, 11, 21, 12, 0, 0);
  const dayMs = 24 * 60 * 60 * 1000;

  const articles = new Map([
    ["A1", { newsId: "A1", title: "Old Sports Story", embedding: [1, 0, 0, 0] }],
    ["A2", { newsId: "A2", title: "Fresh AI Story", embedding: [0, 1, 0, 0] }]
  ]);

  const interactions = [
    { newsId: "A1", action: "read", durationSeconds: 20, timestamp: new Date(now - 28 * dayMs) },
    { newsId: "A2", action: "bookmark", durationSeconds: 90, timestamp: new Date(now - 1 * dayMs) }
  ];

  const profile = buildUserInterestVector(interactions, articles, { nowMs: now, halfLifeDays: 14 });
  assert.equal(profile.vector.length, 4);
  assert.ok(
    cosineSimilarity(profile.vector, [0, 1, 0, 0]) > cosineSimilarity(profile.vector, [1, 0, 0, 0]),
    "Recent bookmarked AI article must outweigh 28-day-old read sports article"
  );

  // Incremental update with a strong new Science vector shifts profile toward [0, 0, 1, 0]
  const updated = applyIncrementalProfileUpdate(profile, {
    articleVector: [0, 0, 1, 0],
    weight: 6.0,
    newsId: "A3",
    title: "Solar Science",
    nowMs: now + 7 * dayMs,
    halfLifeDays: 14
  });
  assert.ok(updated.vector[2] > 0.5, "Incremental update must incorporate the new article vector");
  assert.equal(updated.signalCount, profile.signalCount + 1);
  assert.equal(updated.topAnchorArticles[0].newsId, "A3");
});

test("MMR re-ranking promotes diverse candidates over near-duplicate clones when exploration increases", () => {
  // C1 and C2 are nearly identical (cosine ~ 0.999); C3 is orthogonal (cosine = 0) with slightly lower score
  const candidates = [
    { newsId: "C1", title: "AI Chip Launch", score: 10.0, embedding: [1, 0, 0] },
    { newsId: "C2", title: "AI Chip Launch Recap", score: 9.8, embedding: [0.999, 0.04, 0] },
    { newsId: "C3", title: "Solar Grid Breakthrough", score: 8.8, embedding: [0, 0, 1] }
  ];

  // Pure relevance (Familiar: explorationWeight = 0 -> lambda = 0.95) keeps C2 second
  const familiar = mmrRerank(candidates, { limit: 3, explorationWeight: 0 });
  assert.equal(familiar[0].newsId, "C1");
  assert.equal(familiar[1].newsId, "C2");

  // Diverse exploration (Explore: explorationWeight = 0.9 -> lambda = 0.41) promotes orthogonal C3 ahead of near-duplicate C2
  const explore = mmrRerank(candidates, { limit: 3, explorationWeight: 0.9 });
  assert.equal(explore[0].newsId, "C1");
  assert.equal(explore[1].newsId, "C3", "MMR should promote diverse C3 above near-duplicate C2");
  assert.equal(explore[2].newsId, "C2");
});

test("3-arm A/B/C user bucketing is strictly deterministic and covers all 3 arms", () => {
  const armFirst = assignExperimentArm("U_TEST_42");
  for (let i = 0; i < 20; i++) {
    assert.equal(assignExperimentArm("U_TEST_42"), armFirst);
  }

  const counts = { A: 0, B: 0, C: 0 };
  for (let i = 0; i < 300; i++) {
    const arm = assignExperimentArm(`USER_${i}`);
    assert.ok(["A", "B", "C"].includes(arm));
    counts[arm] += 1;
  }
  assert.ok(counts.A > 60 && counts.B > 60 && counts.C > 60, `Expected balanced 3-arm split, got ${JSON.stringify(counts)}`);
});

test("Offline evaluation metrics (Precision@k, Recall@k, NDCG@k, Coverage, Diversity) match exact math on small fixture", () => {
  const recommended = ["N1", "N2", "N3", "N4", "N5"];
  const relevant = new Set(["N1", "N3", "N6"]);

  // Hits in top-5: N1 (rank 1) and N3 (rank 3) => 2/5 = 0.4
  assert.equal(precisionAtK(recommended, relevant, 5), 0.4);
  // 2 of 3 relevant found => 2/3 = 0.6667
  assert.equal(recallAtK(recommended, relevant, 5), 0.6667);

  // DCG@5 = 1/log2(2) + 1/log2(4) = 1 + 0.5 = 1.5
  // IDCG@5 (3 relevant) = 1/log2(2) + 1/log2(3) + 1/log2(4) = 1 + 0.63092975 + 0.5 = 2.13092975
  const expectedNdcg = Number((1.5 / (1 + 1 / Math.log2(3) + 0.5)).toFixed(4));
  assert.equal(ndcgAtK(recommended, relevant, 5), expectedNdcg);

  // Coverage: 4 unique items out of 8 total catalog items => 0.5
  assert.equal(catalogCoverage([["N1", "N2"], ["N2", "N3", "N4"]], 8), 0.5);

  // Intra-list diversity of 2 orthogonal unit vectors => 1 - 0 = 1.0
  assert.equal(
    intraListDiversity([
      { newsId: "X1", embedding: [1, 0] },
      { newsId: "X2", embedding: [0, 1] }
    ]),
    1
  );
  // Identical unit vectors => 1 - 1 = 0
  assert.equal(
    intraListDiversity([
      { newsId: "X1", embedding: [1, 0] },
      { newsId: "X2", embedding: [1, 0] }
    ]),
    0
  );

  // Full 3-model fixture evaluation
  const fixtureReport = evaluateModelsOnDataset({
    users: [
      { userId: "U1", interests: ["AI", "Technology"], preferences: { explorationWeight: 0.3 } },
      { userId: "U2", interests: ["Sports"], preferences: { explorationWeight: 0.3 } }
    ],
    articles: [
      { newsId: "A1", title: "AI Agents", category: "Technology", keywords: ["AI"], embedding: [1, 0, 0], publishedAt: new Date() },
      { newsId: "A2", title: "Neural Chips", category: "Technology", keywords: ["AI"], embedding: [0.95, 0.31, 0], publishedAt: new Date() },
      { newsId: "A3", title: "Cricket Cup", category: "Sports", keywords: ["Cricket"], embedding: [0, 0, 1], publishedAt: new Date() },
      { newsId: "A4", title: "Stadium Final", category: "Sports", keywords: ["Cricket"], embedding: [0, 0.2, 0.98], publishedAt: new Date() }
    ],
    interactions: [
      { userId: "U1", newsId: "A1", action: "bookmark", timestamp: new Date("2026-12-10T00:00:00Z") },
      { userId: "U1", newsId: "A2", action: "like", timestamp: new Date("2026-12-15T00:00:00Z") },
      { userId: "U2", newsId: "A3", action: "bookmark", timestamp: new Date("2026-12-10T00:00:00Z") },
      { userId: "U2", newsId: "A4", action: "read", timestamp: new Date("2026-12-15T00:00:00Z") }
    ],
    k: 2
  });

  assert.equal(fixtureReport.usersEvaluated, 2);
  assert.ok(fixtureReport.models.A && fixtureReport.models.B && fixtureReport.models.C);
  assert.ok(fixtureReport.models.C.recallAtK >= 0.5);
  assert.ok(fixtureReport.models.C.ndcgAtK >= 0.5);
});

test("Perspective balance meter computes bias and tone distribution percentages", () => {
  const bal = computePerspectiveBalance([
    { bias: { label: "Factual / Neutral" }, sentiment: "Analytical" },
    { bias: { label: "Factual / Neutral" }, sentiment: "Positive" },
    { bias: { label: "Slight Framing" }, sentiment: "Concern" },
    { bias: { label: "Opinion / Editorial" }, sentiment: "Negative" }
  ]);

  assert.equal(bal.sampleSize, 4);
  assert.equal(bal.biasPercent["Factual / Neutral"], 50);
  assert.equal(bal.biasPercent["Slight Framing"], 25);
  assert.equal(bal.biasPercent["Opinion / Editorial"], 25);
  assert.ok(bal.balanceScore > 50);
});

// ---------------------------------------------------------------------------
// Integration Tests (Express + MongoDB)
// ---------------------------------------------------------------------------

describe("Model C Recommendation Engine Integration Suite", () => {
  let server;
  let baseUrl;

  before(async () => {
    resetEmbeddingProvider();
    setLocalPipelineLoader(async () => {
      throw new Error("Offline deterministic embedding mode for test suite");
    });

    await connectDB(TEST_DB_URI);
    await resetAndSeed();

    const app = createApp({ frontendDir, nodeEnv: "test", clientUrl: "http://127.0.0.1" });
    server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    resetEmbeddingProvider();
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    await disconnectDB();
  });

  test("POST /api/v1/interactions/implicit records batched dwell/scroll/tts/share signals and updates User.interestProfile", async () => {
    const res = await fetch(`${baseUrl}/api/v1/interactions/implicit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: "U103",
        events: [
          { newsId: "N101", type: "dwell", durationSeconds: 95, scrollDepth: 82 },
          { newsId: "N101", type: "scroll", scrollDepth: 90 },
          { newsId: "N102", type: "tts_listen", ttsSeconds: 60 },
          { newsId: "N103", type: "share", durationSeconds: 15 }
        ]
      })
    });

    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.recorded, 4);
    assert.equal(body.profileUpdated, true);
    assert.ok(body.totalDwellSeconds >= 170);

    const user = await User.findOne({ userId: "U103" }).lean();
    assert.ok(Array.isArray(user.interestProfile?.vector) && user.interestProfile.vector.length > 0);
    assert.ok(user.interestProfile.signalCount >= 4);

    const implicitDocs = await Interaction.countDocuments({ userId: "U103", source: "implicit" });
    assert.equal(implicitDocs, 4);
  });

  test("GET /api/v1/recommendations/:userId?algorithm=C returns MMR-ranked cards, Perspective Balance, and explainable reasons", async () => {
    const res = await fetch(`${baseUrl}/api/v1/recommendations/U101?algorithm=C&explore=0.6&limit=8`);
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.user.experimentGroup, "C");
    assert.equal(data.explorationWeight, 0.6);
    assert.ok(data.perspectiveBalance && typeof data.perspectiveBalance.balanceScore === "number");
    assert.ok(data.recommendations.length >= 3);
    assert.equal(data.recommendations[0].algorithm, "Model C (Embedding Vector + MMR)");
    assert.equal(data.recommendations[0].embedding, undefined, "Embedding array must be stripped from API response");
    assert.ok(
      data.recommendations.some(r =>
        (r.reasons || []).some(reason => reason.startsWith("Because you read") || reason.includes("Trending in"))
      ),
      "Recommendations must include explainable 'Because you read' or 'Trending in' reasons"
    );
  });

  test("Cold-start onboarding returns 10 calibration cards and builds User.interestProfile on completion", async () => {
    const getRes = await fetch(`${baseUrl}/api/v1/recommendations/U104/onboarding`);
    assert.equal(getRes.status, 200);
    const obData = await getRes.json();
    assert.equal(obData.calibrationCards.length, 10);
    assert.ok(obData.options.topics.length >= 6);

    const swipes = obData.calibrationCards.map((c, idx) => ({
      newsId: c.newsId,
      decision: idx % 2 === 0 ? "like" : "skip"
    }));

    const postRes = await fetch(`${baseUrl}/api/v1/recommendations/U104/onboarding`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        interests: ["Technology", "AI", "Science"],
        preferredPublishers: ["Tech Chronicle"],
        readingLanguages: ["en"],
        explorationWeight: 0.45,
        swipes
      })
    });

    assert.equal(postRes.status, 200);
    const saved = await postRes.json();
    assert.equal(saved.completed, true);
    assert.equal(saved.swipesRecorded, 10);
    assert.equal(saved.interestProfile.hasVector, true);

    const updatedUser = await User.findOne({ userId: "U104" }).lean();
    assert.equal(updatedUser.onboarding.completed, true);
    assert.equal(updatedUser.preferences.explorationWeight, 0.45);
  });

  test("Admin overview & evaluation endpoint report Model A vs B vs C metrics and 3-arm CTR + dwell lift", async () => {
    const evalRes = await fetch(`${baseUrl}/api/v1/admin/evaluation?actorUserId=U101&k=5`);
    assert.equal(evalRes.status, 200);
    const evalData = await evalRes.json();
    assert.equal(evalData.k, 5);
    assert.ok(evalData.models.A && evalData.models.B && evalData.models.C);

    const overviewRes = await fetch(`${baseUrl}/api/v1/admin/overview?actorUserId=U101`);
    assert.equal(overviewRes.status, 200);
    const overview = await overviewRes.json();
    assert.ok(overview.recsysEvaluation?.models?.C);
    assert.ok(overview.metrics?.abTesting?.C_embeddingMmr);
    assert.ok(overview.metrics?.abTesting?.lift);
  });
});
