import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connectDB, disconnectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import { createApp } from "../app.js";
import FactCheck from "../models/FactCheck.js";
import News from "../models/News.js";
import Publisher from "../models/Publisher.js";
import { extractCheckableClaims } from "../services/claimService.js";
import {
  CREDIBILITY_WEIGHTS,
  DEFAULT_LOCAL_FACT_CHECKS,
  evaluateArticleCredibility,
  lookupFactChecksForClaims,
  resetFactCheckService,
  runUrlAndImageChecks,
  setFactCheckFetchImpl
} from "../services/factCheckService.js";
import { computePublisherReputation } from "../services/reputationService.js";
import { resetEmbeddingProvider } from "../services/embeddingService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/news_recommendation_test_factcheck";

// ---------------------------------------------------------------------------
// Pure Unit Tests (no MongoDB required)
// ---------------------------------------------------------------------------

test("Claim extraction identifies sentences with numbers, quotes, named entities, and superlatives", () => {
  const article = {
    title: "ISRO Launches Largest Solar Satellite in Record 45 Minutes",
    description:
      'Dr. Kavita Iyer stated "this is the fastest orbital deployment ever achieved by ISRO in Bengaluru." Meanwhile, people watched from terraces.',
    content:
      "The weather was pleasant throughout the evening. Officials confirmed a 35 percent cost reduction across 12 ground stations."
  };

  const claims = extractCheckableClaims(article);
  assert.ok(claims.length >= 2);

  const allSignals = new Set(claims.flatMap(c => c.signals));
  assert.ok(allSignals.has("numbers"), "Should detect numeric claims");
  assert.ok(allSignals.has("quotes"), "Should detect quoted/attributed claims");
  assert.ok(allSignals.has("namedEntities"), "Should detect named entity claims");
  assert.ok(allSignals.has("superlatives"), "Should detect superlative claims");
  assert.equal(
    claims.some(c => c.text.includes("The weather was pleasant")),
    false,
    "Should skip non-checkable filler sentences"
  );
});

test("Credibility score breakdown weights sum strictly to 1.0 and cover all 6 factors", async () => {
  const expectedKeys = [
    "clickbait",
    "sourceRep",
    "corroboration",
    "sensationalLanguage",
    "missingAttribution",
    "factCheckHits"
  ];

  assert.deepEqual(Object.keys(CREDIBILITY_WEIGHTS).sort(), [...expectedKeys].sort());
  const weightSum = Object.values(CREDIBILITY_WEIGHTS).reduce((acc, w) => acc + w, 0);
  assert.ok(Math.abs(weightSum - 1) < 1e-9, `Weights must sum to 1.0, got ${weightSum}`);

  const evaluated = await evaluateArticleCredibility(
    {
      newsId: "N-UNIT-1",
      title: "Sodium-Ion Batteries Cut Grid Storage Costs by 35%",
      description: "Clean-energy researchers confirmed sodium batteries lower solar microgrid costs.",
      author: "Dr. Elena Rostova",
      source: "Science Daily",
      url: "https://science.nasa.gov/energy",
      publishedAt: new Date(),
      clusterId: "CL-UNIT-SODIUM"
    },
    {
      publisherDoc: { name: "Science Daily", domain: "science.nasa.gov", reputation: 92 },
      candidateArticles: [
        {
          newsId: "N-UNIT-2",
          title: "Utility Sodium-Ion Grid Storage Cuts Solar Battery Costs",
          description: "Independent labs corroborate 35% sodium battery cost reductions.",
          source: "Tech Chronicle",
          clusterId: "CL-UNIT-SODIUM"
        }
      ],
      localFactChecks: DEFAULT_LOCAL_FACT_CHECKS,
      apiKeyOverride: ""
    }
  );

  assert.deepEqual(Object.keys(evaluated.breakdown).sort(), [...expectedKeys].sort());
  const breakdownWeightSum = Object.values(evaluated.breakdown).reduce((acc, item) => acc + item.weight, 0);
  assert.ok(Math.abs(breakdownWeightSum - 1) < 1e-9);
  assert.ok(evaluated.corroboratingPublishers.includes("Tech Chronicle"));
  assert.ok(evaluated.corroborationScore >= 65);
  assert.ok(evaluated.score >= 80);
});

test("Image/URL checks flag shortened URLs, mismatched domains, insecure images, and missing publish dates", () => {
  const shortened = runUrlAndImageChecks(
    {
      url: "https://bit.ly/fake-story",
      imageUrl: "http://tiny.cc/pic.jpg",
      publishedAt: null
    },
    "reuters.com"
  );
  assert.equal(shortened.checks.shortenedUrl, true);
  assert.equal(shortened.checks.missingPublishDate, true);
  assert.equal(shortened.checks.suspiciousImageUrl, true);
  assert.ok(shortened.penalty >= 50);

  const mismatched = runUrlAndImageChecks(
    {
      url: "https://clickbait-mirror.example/article",
      publishedAt: new Date()
    },
    "reuters.com"
  );
  assert.equal(mismatched.checks.mismatchedDomain, true);
  assert.equal(mismatched.checks.missingPublishDate, false);
  assert.ok(mismatched.flags.some(f => f.includes("does not match publisher domain")));
});

test("Fact-check lookup supports Google Fact Check Tools API and falls back offline to FactChecks", async () => {
  try {
    resetFactCheckService();

    const claims = [
      {
        claimId: "CLM-1",
        text: "Miracle herbal cure eliminates all chronic diseases in 48 hours with 100% guaranteed results"
      }
    ];

    // 1. Offline fallback when FACTCHECK_API_KEY is unset
    const offline = await lookupFactChecksForClaims(claims, {
      apiKeyOverride: "",
      localFactChecks: DEFAULT_LOCAL_FACT_CHECKS
    });
    assert.equal(offline.provider, "local-factchecks");
    assert.equal(offline.usedFallback, true);
    assert.ok(offline.hits.length >= 1);
    assert.equal(offline.hits[0].verdict, "False");
    assert.equal(offline.hits[0].publisher, "HealthFeedback");

    // 2. Offline fallback when Google API fails/errors
    setFactCheckFetchImpl(async () => {
      throw new Error("Simulated Google Fact Check API timeout");
    });
    const apiErrFallback = await lookupFactChecksForClaims(claims, {
      apiKeyOverride: "dummy-key",
      localFactChecks: DEFAULT_LOCAL_FACT_CHECKS
    });
    assert.equal(apiErrFallback.provider, "local-factchecks");
    assert.equal(apiErrFallback.hits[0].verdict, "False");

    // 3. Google Fact Check Tools API happy path
    setFactCheckFetchImpl(async url => {
      assert.ok(url.includes("factchecktools.googleapis.com"));
      return {
        ok: true,
        json: async () => ({
          claims: [
            {
              text: "5G towers cause viral infections",
              claimReview: [
                {
                  publisher: { name: "Full Fact" },
                  url: "https://fullfact.org/online/5g-virus/",
                  textualRating: "False"
                }
              ]
            }
          ]
        })
      };
    });
    const googleRes = await lookupFactChecksForClaims(
      [{ claimId: "CLM-1", text: "5G cellular towers cause viral infections" }],
      { apiKeyOverride: "valid-test-key" }
    );
    assert.equal(googleRes.provider, "google-factcheck-api");
    assert.equal(googleRes.usedFallback, false);
    assert.equal(googleRes.hits[0].publisher, "Full Fact");
    assert.equal(googleRes.hits[0].verdict, "False");
  } finally {
    resetFactCheckService();
  }
});

test("Publisher reputation formula rewards corroboration and penalizes corrections and clickbait", () => {
  const highRep = computePublisherReputation({
    historicalCorrectionRate: 0,
    clickbaitRatio: 0,
    corroborationRate: 0.9,
    articlesEvaluated: 10
  });
  const lowRep = computePublisherReputation({
    historicalCorrectionRate: 0.5,
    clickbaitRatio: 0.7,
    corroborationRate: 0.1,
    articlesEvaluated: 10
  });
  assert.ok(highRep >= 90);
  assert.ok(lowRep <= 40);
  assert.ok(highRep > lowRep + 50);
});

// ---------------------------------------------------------------------------
// Integration Tests (Express API + MongoDB)
// ---------------------------------------------------------------------------

describe("Fact-Check Breakdown, Offline FactChecks, Reputation Job & Editor Override RBAC", () => {
  let server;
  let baseUrl;
  let origEmbedProvider;
  let origFactKey;

  before(async () => {
    origEmbedProvider = process.env.EMBEDDING_PROVIDER;
    origFactKey = process.env.FACTCHECK_API_KEY;
    process.env.EMBEDDING_PROVIDER = "fallback";
    delete process.env.FACTCHECK_API_KEY;
    resetEmbeddingProvider();
    resetFactCheckService();

    await connectDB(TEST_DB_URI);
    await resetAndSeed();

    const app = createApp({ frontendDir, enableRateLimit: false });
    server = app.listen(0);
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (origEmbedProvider === undefined) delete process.env.EMBEDDING_PROVIDER;
    else process.env.EMBEDDING_PROVIDER = origEmbedProvider;

    if (origFactKey === undefined) delete process.env.FACTCHECK_API_KEY;
    else process.env.FACTCHECK_API_KEY = origFactKey;

    resetEmbeddingProvider();
    resetFactCheckService();

    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    await disconnectDB();
  });

  test("Seeded FactChecks collection powers offline lookup and GET /api/v1/news/:newsId/fact-check", async () => {
    const fcCount = await FactCheck.countDocuments();
    assert.ok(fcCount >= 5, "Local FactChecks collection should be seeded");

    const res = await fetch(`${baseUrl}/api/v1/news/N101/fact-check`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.newsId, "N101");
    assert.ok(body.credibility.breakdown);
    assert.ok(body.credibility.breakdown.sourceRep);
    assert.ok(body.credibility.breakdown.corroboration);
    assert.ok(Array.isArray(body.credibility.claims) && body.credibility.claims.length >= 1);
    assert.ok(body.credibility.corroboratingPublishers.includes("Business Today"));
  });

  test("Editor override enforces RBAC (blocks readers with 403, allows editor/admin with audit trail)", async () => {
    // 1. Unauthenticated / missing actor -> 403
    const noActor = await fetch(`${baseUrl}/api/v1/news/N101/fact-check/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verdict: "Low Credibility", note: "Unauthorized attempt" })
    });
    assert.equal(noActor.status, 403);

    // 2. Reader role (U102) -> 403
    const readerBlocked = await fetch(
      `${baseUrl}/api/v1/news/N101/fact-check/override?actorUserId=U102`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ verdict: "Low Credibility", note: "Reader should be blocked" })
      }
    );
    assert.equal(readerBlocked.status, 403);

    // 3. Editor role (U103) -> 200 with full audit info
    const editorPin = await fetch(
      `${baseUrl}/api/v1/news/N101/fact-check/override?actorUserId=U103`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          verdict: "Verified",
          score: 96,
          note: "Independently verified against primary benchmark whitepaper."
        })
      }
    );
    assert.equal(editorPin.status, 200);
    const pinned = await editorPin.json();
    assert.equal(pinned.credibility.label, "Verified");
    assert.equal(pinned.credibility.score, 96);
    assert.equal(pinned.credibility.editorOverride.active, true);
    assert.equal(pinned.credibility.editorOverride.overriddenBy, "U103");
    assert.equal(pinned.credibility.editorOverride.overriddenByRole, "editor");
    assert.ok(pinned.credibility.editorOverride.history.length >= 1);

    const persisted = await News.findOne({ newsId: "N101" }).lean();
    assert.equal(persisted.credibility.editorOverride.active, true);
    assert.equal(persisted.credibility.editorOverride.overriddenBy, "U103");

    // 4. Admin role (U101) clears override while retaining audit history
    const adminClear = await fetch(
      `${baseUrl}/api/v1/news/N101/fact-check/override?actorUserId=U101`,
      { method: "DELETE" }
    );
    assert.equal(adminClear.status, 200);
    const cleared = await adminClear.json();
    assert.equal(cleared.credibility.editorOverride.active, false);
    assert.ok(cleared.credibility.editorOverride.history.length >= 2);
  });

  test("Publisher reputation recompute endpoint enforces RBAC and updates Publisher.reputation", async () => {
    const blocked = await fetch(
      `${baseUrl}/api/v1/publishers/reputation/recompute?actorUserId=U102`,
      { method: "POST" }
    );
    assert.equal(blocked.status, 403);

    const okRes = await fetch(
      `${baseUrl}/api/v1/publishers/reputation/recompute?actorUserId=U101`,
      { method: "POST" }
    );
    assert.equal(okRes.status, 200);
    const summary = await okRes.json();
    assert.ok(summary.publishersUpdated >= 6);

    const pub = await Publisher.findOne({ publisherId: "PUB-TECH" }).lean();
    assert.ok(typeof pub.reputation === "number" && pub.reputation >= 0 && pub.reputation <= 100);
    assert.ok(pub.reputationMetrics && pub.reputationMetrics.lastComputedAt);
  });
});
