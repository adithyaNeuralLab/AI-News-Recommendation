import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connectDB, disconnectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import { createApp } from "../app.js";
import News from "../models/News.js";
import { recommendationScoreDetails } from "../utils/ai.js";
import {
  extractArticleIntelligence,
  extractEntitiesRuleBased,
  extractTfIdfKeywords,
  extractTopicsAndSubtopics,
  getIndiaLocationsCatalog,
  resolveGeoFromArticle
} from "../services/entityService.js";
import {
  computeDecayWeight,
  computeTrendingFromArticles
} from "../services/trendingService.js";
import {
  registerCustomProvider,
  resetLlmClient
} from "../services/llm/llmClient.js";
import { resetEmbeddingProvider } from "../services/embeddingService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/news_recommendation_test_intelligence";

// ---------------------------------------------------------------------------
// Pure Unit Tests (no MongoDB required)
// ---------------------------------------------------------------------------

test("Entity extraction accuracy on India/Karnataka fixtures (PERSON, ORG, LOCATION, EVENT) and geo gazetteer", () => {
  const fixture1 = {
    title: "ISRO and IISc Unveil Satellite Hub in Bengaluru Ahead of Aero India",
    description:
      "Dr. Kavita Iyer announced that engineers in Bangalore and Mysuru will collaborate on low-orbit Earth observation payloads during the Bengaluru Tech Summit.",
    content: "Karnataka officials praised the milestone for regional aerospace startups.",
    author: "Priya Nair"
  };

  const entities = extractEntitiesRuleBased(fixture1);
  const byType = type => entities.filter(e => e.type === type).map(e => e.name);

  assert.ok(byType("ORG").includes("ISRO"), "Should extract ISRO as ORG");
  assert.ok(byType("ORG").includes("IISc"), "Should extract IISc as ORG");
  assert.ok(byType("LOCATION").includes("Bengaluru"), "Should canonicalize Bangalore -> Bengaluru");
  assert.ok(byType("LOCATION").includes("Mysuru"), "Should extract Mysuru");
  assert.ok(byType("LOCATION").includes("Karnataka"), "Should extract Karnataka");
  assert.ok(byType("PERSON").includes("Kavita Iyer"), "Should extract Dr. Kavita Iyer as PERSON");
  assert.ok(
    byType("EVENT").includes("Aero India") || byType("EVENT").includes("Bengaluru Tech Summit"),
    "Should extract Aero India / Bengaluru Tech Summit as EVENT"
  );

  const geo1 = resolveGeoFromArticle(fixture1);
  assert.equal(geo1.country, "India");
  assert.equal(geo1.state, "Karnataka");
  assert.equal(geo1.city, "Bengaluru");
  assert.ok(typeof geo1.lat === "number" && typeof geo1.lng === "number");

  // Verify Mangaluru and Hubballi aliases resolve cleanly
  const geoMangaluru = resolveGeoFromArticle({
    title: "Mangalore Port Expands Coastal Freight Terminal",
    description: "Shipments rise across Dakshina Kannada."
  });
  assert.equal(geoMangaluru.city, "Mangaluru");
  assert.equal(geoMangaluru.state, "Karnataka");

  const geoHubballi = resolveGeoFromArticle({
    title: "Hubli Industrial Corridor Attracts EV Manufacturers",
    description: "New factory jobs announced in Hubballi-Dharwad."
  });
  assert.equal(geoHubballi.city, "Hubballi");
  assert.equal(geoHubballi.state, "Karnataka");

  const catalog = getIndiaLocationsCatalog();
  const karnataka = catalog.states.find(s => s.state === "Karnataka");
  assert.ok(karnataka);
  const kCities = karnataka.cities.map(c => c.city);
  for (const requiredCity of ["Bengaluru", "Mysuru", "Mangaluru", "Hubballi"]) {
    assert.ok(kCities.includes(requiredCity), `Gazetteer must include ${requiredCity}`);
  }
});

test("TF-IDF keyword extraction, auto-assigned subtopics, and optional LLM entity enrichment", async () => {
  const corpus = [
    {
      title: "Cloud-Native Vector Databases Reshape Business Analytics",
      description: "Teams combine MongoDB pipelines with semantic search."
    },
    {
      title: "Sodium-Ion Grid Storage Cuts Solar Battery Costs",
      description: "Clean-energy researchers deploy sodium batteries in microgrids."
    },
    {
      title: "Clinical Trials Validate Cardiac Biomarkers",
      description: "Medical researchers report preventive blood panels lower heart risk."
    }
  ];

  const tfidf = extractTfIdfKeywords(corpus[1], corpus, 5);
  assert.ok(tfidf.length >= 3);
  assert.ok(tfidf.some(k => k.term.includes("sodium") || k.term.includes("battery") || k.term.includes("solar")));

  const topicRes = extractTopicsAndSubtopics(corpus[1], corpus);
  assert.ok(topicRes.subtopics.includes("Clean Energy & Grid Storage"));
  assert.ok(topicRes.topics.includes("Clean Energy & Grid Storage"));

  // Optional LLM enrichment merges cleanly when a provider is configured
  try {
    resetLlmClient();
    registerCustomProvider("mock-ner", {
      name: "mock-ner",
      defaultModel: "ner-v1",
      async generate() {
        return {
          text: JSON.stringify({
            entities: [
              { name: "Namma Metro", type: "ORG" },
              { name: "Green Mobility Forum", type: "EVENT" }
            ],
            topics: ["Urban Electrification"]
          }),
          provider: "mock-ner",
          model: "ner-v1"
        };
      }
    });

    const enriched = await extractArticleIntelligence(
      {
        title: "Bengaluru Launches Electric Feeder Buses",
        description: "Commuters welcome clean transit upgrades."
      },
      { corpus, useLlm: true, llmOverrides: { provider: "mock-ner" } }
    );
    assert.equal(enriched.llmEnhanced, true);
    assert.ok(enriched.entities.some(e => e.name === "Namma Metro" && e.type === "ORG"));
    assert.ok(enriched.entities.some(e => e.name === "Bengaluru" && e.type === "LOCATION"));
    assert.ok(enriched.topics.includes("Urban Electrification"));
  } finally {
    resetLlmClient();
  }
});

test("Trending decay math follows exponential half-life and ranks recent velocity bursts highest", () => {
  assert.equal(computeDecayWeight(0, 6), 1);
  assert.ok(Math.abs(computeDecayWeight(6, 6) - 0.5) < 1e-4);
  assert.ok(Math.abs(computeDecayWeight(12, 6) - 0.25) < 1e-4);

  const now = Date.now();
  const hour = 3600000;
  const fixtureArticles = [
    // Burst topic: 2 fresh articles (1h and 2h ago)
    {
      newsId: "T1",
      title: "Bengaluru AI Summit Opens",
      topics: ["Generative AI"],
      entities: [{ name: "Bengaluru", type: "LOCATION", normalized: "bengaluru", count: 2 }],
      publishedAt: new Date(now - 1 * hour)
    },
    {
      newsId: "T2",
      title: "Bengaluru Startups Demo Open-Weight AI",
      topics: ["Generative AI"],
      entities: [{ name: "Bengaluru", type: "LOCATION", normalized: "bengaluru", count: 1 }],
      publishedAt: new Date(now - 2 * hour)
    },
    // Stale topic: 2 older articles (20h and 22h ago)
    {
      newsId: "T3",
      title: "Legacy Rail Maintenance Update",
      topics: ["Rail Maintenance"],
      entities: [{ name: "Mumbai", type: "LOCATION", normalized: "mumbai", count: 1 }],
      publishedAt: new Date(now - 20 * hour)
    },
    {
      newsId: "T4",
      title: "Rail Maintenance Continues",
      topics: ["Rail Maintenance"],
      entities: [{ name: "Mumbai", type: "LOCATION", normalized: "mumbai", count: 1 }],
      publishedAt: new Date(now - 22 * hour)
    },
    // Out-of-window for 24h (72h ago), but inside 7d
    {
      newsId: "T5",
      title: "Old Space Conference",
      topics: ["Deep Space"],
      entities: [{ name: "NASA", type: "ORG", normalized: "nasa", count: 1 }],
      publishedAt: new Date(now - 72 * hour)
    }
  ];

  const trend24h = computeTrendingFromArticles(fixtureArticles, { window: "24h", now, limit: 5 });
  assert.equal(trend24h.articlesAnalyzed, 4);
  assert.equal(trend24h.trendingTopics[0].topic, "Generative AI");
  assert.equal(trend24h.trendingTopics[0].trend, "rising");
  assert.ok(trend24h.trendingTopics[0].score > trend24h.trendingTopics[1].score * 3);
  assert.equal(trend24h.trendingEntities[0].name, "Bengaluru");
  assert.equal(trend24h.trendingTopics.some(t => t.topic === "Deep Space"), false);

  const trend7d = computeTrendingFromArticles(fixtureArticles, { window: "7d", now, limit: 10 });
  assert.equal(trend7d.articlesAnalyzed, 5);
  assert.ok(trend7d.trendingTopics.some(t => t.topic === "Deep Space"));
});

test("Local News geo boost prioritizes matching city > matching state > non-local articles", () => {
  const user = {
    userId: "U-GEO",
    interests: ["Technology"],
    preferences: { location: { country: "India", state: "Karnataka", city: "Mysuru" } }
  };
  const now = new Date();

  const cityArt = {
    newsId: "G1",
    title: "Mysuru Tech Park Update",
    description: "Technology hub expands.",
    category: "Technology",
    keywords: ["Technology"],
    geo: { country: "India", state: "Karnataka", city: "Mysuru" },
    publishedAt: now
  };
  const stateArt = {
    newsId: "G2",
    title: "Hubballi Tech Park Update",
    description: "Technology hub expands.",
    category: "Technology",
    keywords: ["Technology"],
    geo: { country: "India", state: "Karnataka", city: "Hubballi" },
    publishedAt: now
  };
  const otherArt = {
    newsId: "G3",
    title: "London Tech Park Update",
    description: "Technology hub expands.",
    category: "Technology",
    keywords: ["Technology"],
    geo: { country: "United Kingdom", state: "", city: "London" },
    publishedAt: now
  };

  const cityScore = recommendationScoreDetails(cityArt, user, []);
  const stateScore = recommendationScoreDetails(stateArt, user, []);
  const otherScore = recommendationScoreDetails(otherArt, user, []);

  assert.equal(cityScore.breakdown.geoBoost, 8);
  assert.equal(stateScore.breakdown.geoBoost, 4.5);
  assert.equal(otherScore.breakdown.geoBoost, 0);
  assert.ok(cityScore.score > stateScore.score && stateScore.score > otherScore.score);
  assert.ok(cityScore.reasons.some(r => r.includes("Mysuru")));
  assert.ok(stateScore.reasons.some(r => r.includes("Karnataka")));
});

// ---------------------------------------------------------------------------
// Integration Tests (Express API + MongoDB)
// ---------------------------------------------------------------------------

describe("Entity Pages, Trending Engine, and Local News API Integration", () => {
  let server;
  let baseUrl;
  let origEmbedProvider;
  let origLlmProvider;

  before(async () => {
    origEmbedProvider = process.env.EMBEDDING_PROVIDER;
    origLlmProvider = process.env.LLM_PROVIDER;
    process.env.EMBEDDING_PROVIDER = "fallback";
    process.env.LLM_PROVIDER = "none";
    resetEmbeddingProvider();
    resetLlmClient();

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

    if (origLlmProvider === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = origLlmProvider;

    resetEmbeddingProvider();
    resetLlmClient();

    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    await disconnectDB();
  });

  test("GET /api/v1/trending returns ranked trendingTopics and trendingEntities for 24h and 7d", async () => {
    const res24 = await fetch(`${baseUrl}/api/v1/trending?window=24h&limit=8`);
    assert.equal(res24.status, 200);
    const data24 = await res24.json();
    assert.equal(data24.window, "24h");
    assert.ok(data24.trendingTopics.length > 0);
    assert.ok(data24.trendingEntities.length > 0);
    assert.equal(typeof data24.trendingTopics[0].score, "number");
    assert.equal(typeof data24.trendingTopics[0].velocity, "number");

    const res7d = await fetch(`${baseUrl}/api/v1/trending?window=7d&limit=10`);
    assert.equal(res7d.status, 200);
    const data7d = await res7d.json();
    assert.equal(data7d.window, "7d");
    assert.ok(data7d.articlesAnalyzed >= data24.articlesAnalyzed);
  });

  test("GET /api/v1/entities/:name returns profile, sentimentTrend, coOccurringEntities, and related articles", async () => {
    const locRes = await fetch(`${baseUrl}/api/v1/entities/locations`);
    assert.equal(locRes.status, 200);
    const locData = await locRes.json();
    assert.equal(locData.country, "India");
    assert.ok(locData.states.some(s => s.state === "Karnataka"));

    const badRes = await fetch(`${baseUrl}/api/v1/entities/x`);
    assert.equal(badRes.status, 400);

    const missingRes = await fetch(`${baseUrl}/api/v1/entities/NonExistentEntityXYZ`);
    assert.equal(missingRes.status, 404);

    const entRes = await fetch(`${baseUrl}/api/v1/entities/Bengaluru`);
    assert.equal(entRes.status, 200);
    const body = await entRes.json();
    assert.equal(body.profile.name, "Bengaluru");
    assert.equal(body.profile.type, "LOCATION");
    assert.ok(body.profile.articleCount >= 1);
    assert.ok(Array.isArray(body.sentimentTrend) && body.sentimentTrend.length >= 1);
    assert.ok(Array.isArray(body.coOccurringEntities) && body.coOccurringEntities.length >= 1);
    assert.ok(Array.isArray(body.articles) && body.articles.length >= 1);
    assert.equal(body.articles[0].embedding, undefined);
  });

  test("Geo filtering, user location preferences, Local News boost, and auto-extraction on POST /api/v1/news", async () => {
    // 1. Create a new local Karnataka article and confirm entities/topics/geo are persisted
    const createRes = await fetch(`${baseUrl}/api/v1/news`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Hubballi Smart Grid Pilot Partnering With IISc Launches Today",
        description: "Dr. Ramesh Rao confirmed solar battery storage is live across Hubballi and Karnataka.",
        source: "Science Daily",
        url: "https://example.com/hubballi-grid"
      })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.geo.city, "Hubballi");
    assert.equal(created.geo.state, "Karnataka");
    assert.ok(created.entities.some(e => e.name === "Hubballi" && e.type === "LOCATION"));
    assert.ok(created.entities.some(e => e.name === "IISc" && e.type === "ORG"));
    assert.ok(created.topics.length > 0);

    const stored = await News.findOne({ newsId: created.newsId }).lean();
    assert.equal(stored.geo.city, "Hubballi");

    // 2. Filter news by state and city
    const geoRes = await fetch(`${baseUrl}/api/v1/news?state=Karnataka&city=Hubballi`);
    assert.equal(geoRes.status, 200);
    const geoList = await geoRes.json();
    assert.ok(geoList.length >= 1);
    assert.ok(geoList.every(a => a.geo?.city === "Hubballi"));

    // 3. Persist user location preference via PATCH /api/v1/users/:userId
    const patchRes = await fetch(`${baseUrl}/api/v1/users/U104`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        preferences: {
          location: { country: "India", state: "Karnataka", city: "Mysuru" }
        }
      })
    });
    assert.equal(patchRes.status, 200);
    const patchedUser = await patchRes.json();
    assert.equal(patchedUser.preferences.location.state, "Karnataka");
    assert.equal(patchedUser.preferences.location.city, "Mysuru");

    // 4. Local-only recommendations return Karnataka/Mysuru boosted articles
    const localRecRes = await fetch(
      `${baseUrl}/api/v1/recommendations/U104?localOnly=true&state=Karnataka&city=Mysuru`
    );
    assert.equal(localRecRes.status, 200);
    const localRec = await localRecRes.json();
    assert.ok(localRec.recommendations.length >= 1);
    assert.ok(localRec.recommendations.every(a => a.geo?.state === "Karnataka"));
    assert.equal(localRec.recommendations[0].geo.city, "Mysuru");
    assert.ok(localRec.recommendations[0].breakdown.geoBoost >= 8);
  });
});
