import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connectDB, disconnectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import { createApp } from "../app.js";
import News from "../models/News.js";
import Translation from "../models/Translation.js";
import { REGIONAL_PUBLISHERS } from "../data/regionalFeeds.js";
import {
  VALID_LANGUAGE_CODES,
  detectLanguage,
  normalizeIndicToLatin,
  phoneticLatinToKannada,
  transliterateToRegionalTerms
} from "../services/languageService.js";
import {
  computeFallbackEmbedding,
  resetEmbeddingProvider,
  setLocalPipelineLoader
} from "../services/embeddingService.js";
import { evaluateCrossLingualClusterMatch } from "../services/clusteringService.js";
import {
  resetTranslationCache,
  setTranslationFetchImpl,
  translateArticlePayload
} from "../services/translationService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const i18nDir = path.join(frontendDir, "js", "i18n");
const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/news_recommendation_test_multilingual";

// ---------------------------------------------------------------------------
// Pure Unit Tests (no MongoDB required)
// ---------------------------------------------------------------------------

test("Language detection identifies Kannada, Hindi, Tamil, Telugu, Marathi, Bengali, and English fixtures", () => {
  const fixtures = [
    {
      expected: "en",
      text: "Enterprise teams adopt modular cloud architectures for real-time news analytics."
    },
    {
      expected: "kn",
      text: "ಬೆಂಗಳೂರು ನಮ್ಮ ಮೆಟ್ರೋ ಪ್ರಯಾಣಿಕರಿಗಾಗಿ ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ ಆಧಾರಿತ ಸಂಚಾರ ವ್ಯವಸ್ಥೆ ಆರಂಭವಾಗಿದೆ."
    },
    {
      expected: "hi",
      text: "भारत में सौर ऊर्जा और नई बैटरी तकनीक के लिए सरकार ने महत्वपूर्ण नीति घोषित की है।"
    },
    {
      expected: "ta",
      text: "சென்னை மெட்ரோ ரயில் விரிவாக்க திட்டம் புதிய தொழில்நுட்பத்துடன் வேகமாக முன்னேறுகிறது."
    },
    {
      expected: "te",
      text: "హైదరాబాద్ లో కృత్రిమ మేధస్సు పరిశోధన కేంద్రం కొత్త సాంకేతిక ఆవిష్కరణలను ప్రకటించింది."
    },
    {
      expected: "mr",
      text: "महाराष्ट्र राज्यातील मुंबई आणि पुणे येथे नवीन तंत्रज्ञान प्रकल्पाची माहिती जाहीर करण्यात आली आहे."
    },
    {
      expected: "bn",
      text: "কলকাতা শহরের পরিবহন ব্যবস্থায় নতুন প্রযুক্তি ও পরিবেশবান্ধব প্রকল্প চালু হয়েছে।"
    }
  ];

  for (const fx of fixtures) {
    const res = detectLanguage(fx.text);
    assert.equal(
      res.language,
      fx.expected,
      `Expected "${fx.expected}" for "${fx.text.slice(0, 32)}...", got "${res.language}" (${res.method})`
    );
    assert.ok(res.confidence >= 0.6);
  }
});

test("Language detection n-gram fallback handles romanized text gracefully", () => {
  const knRoman = detectLanguage("bengaluru karnataka suddhi namma nadina vishesha varadi galu");
  assert.equal(knRoman.language, "kn");
  assert.equal(knRoman.method, "ngram");

  const enPlain = detectLanguage("The international conference on distributed systems begins tomorrow.");
  assert.equal(enPlain.language, "en");
});

test("Transliteration helper maps phonetic Latin queries like 'bengaluru' to Kannada and regional scripts", () => {
  const res = transliterateToRegionalTerms("bengaluru metro");
  assert.ok(res.regionalAdditions.includes("ಬೆಂಗಳೂರು"), "Should include Kannada Bengaluru");
  assert.ok(res.regionalAdditions.includes("ಮೆಟ್ರೋ"), "Should include Kannada Metro");
  assert.ok(res.allTerms.includes("bengaluru"));

  const mysuru = transliterateToRegionalTerms("mysuru dasara");
  assert.ok(mysuru.regionalAdditions.includes("ಮೈಸೂರು"));
  assert.ok(mysuru.regionalAdditions.includes("ದಸರಾ"));

  // Rule-based phonetic fallback for unlisted Latin words
  const ruleKn = phoneticLatinToKannada("kaveri");
  assert.ok(/[\u0C80-\u0CFF]{2,}/.test(ruleKn), `Expected Kannada script output, got "${ruleKn}"`);
});

test("Cross-lingual clustering pairs Kannada and English stories about the same event using embeddings", () => {
  const kannadaArticle = {
    newsId: "N-CL-KN",
    language: "kn",
    title: "ಬೆಂಗಳೂರು ನಮ್ಮ ಮೆಟ್ರೋ ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ ಸಂಚಾರ ವ್ಯವಸ್ಥೆ",
    description: "ಬೆಂಗಳೂರು ನಮ್ಮ ಮೆಟ್ರೋ ಸಂಚಾರ ಮತ್ತು ತಂತ್ರಜ್ಞಾನ ವ್ಯವಸ್ಥೆಯಲ್ಲಿ ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ ಬಳಕೆ.",
    keywords: ["ಬೆಂಗಳೂರು", "ಮೆಟ್ರೋ", "ತಂತ್ರಜ್ಞಾನ"]
  };
  const englishSameEvent = {
    newsId: "N-CL-EN",
    language: "en",
    title: "Bengaluru Namma Metro AI Traffic Corridor Upgrade",
    description: "Artificial intelligence traffic optimization rolls out across Bengaluru Namma Metro transit corridors.",
    keywords: ["bengaluru", "metro", "traffic", "ai"]
  };
  const englishUnrelated = {
    newsId: "N-CL-SPORTS",
    language: "en",
    title: "Championship Cricket Squad Wins Quarterfinal Bowling Thriller",
    description: "Fast bowlers seal tournament victory in front of packed stadium fans.",
    keywords: ["cricket", "tournament", "stadium"]
  };

  kannadaArticle.embedding = computeFallbackEmbedding(`${kannadaArticle.title} ${kannadaArticle.description}`);
  englishSameEvent.embedding = computeFallbackEmbedding(`${englishSameEvent.title} ${englishSameEvent.description}`);
  englishUnrelated.embedding = computeFallbackEmbedding(`${englishUnrelated.title} ${englishUnrelated.description}`);

  assert.ok(normalizeIndicToLatin(kannadaArticle.title).includes("bengaluru"));

  const sameMatch = evaluateCrossLingualClusterMatch(kannadaArticle, englishSameEvent);
  const diffMatch = evaluateCrossLingualClusterMatch(kannadaArticle, englishUnrelated);

  assert.equal(sameMatch.isCrossLingual, true);
  assert.equal(sameMatch.matched, true, `Expected cross-lingual match (cosine=${sameMatch.cosine})`);
  assert.equal(sameMatch.matchedBy, "cross-lingual-embedding");
  assert.ok(sameMatch.cosine > diffMatch.cosine, "Same-event cross-lingual cosine must beat unrelated story");
  assert.equal(diffMatch.matched, false);
});

test("Translation cache prevents duplicate provider calls for the same article and language", async () => {
  resetTranslationCache();
  let fetchCalls = 0;

  process.env.LIBRETRANSLATE_URL = "http://mock-translate.local";
  setTranslationFetchImpl(async (_url, opts) => {
    fetchCalls += 1;
    const body = JSON.parse(opts.body);
    return {
      ok: true,
      async json() {
        return { translatedText: `[MOCK-${body.target}] ${body.q}` };
      }
    };
  });

  try {
    const first = await translateArticlePayload(
      {
        articleId: "N-CACHE-UNIT-1",
        summaryLevel: "medium",
        title: "Solar Battery Innovation",
        summary: "Researchers cut clean energy storage costs.",
        category: "Science"
      },
      "kn"
    );
    assert.equal(first.cached, false);
    assert.equal(first.provider, "libretranslate");
    assert.equal(fetchCalls, 1); // single batched title + summary call

    const second = await translateArticlePayload(
      {
        articleId: "N-CACHE-UNIT-1",
        summaryLevel: "medium",
        title: "Solar Battery Innovation",
        summary: "Researchers cut clean energy storage costs.",
        category: "Science"
      },
      "kn"
    );
    assert.equal(second.cached, true);
    assert.equal(second.title, first.title);
    assert.equal(second.summary, first.summary);
    assert.equal(fetchCalls, 1, "Second translation call must be served from cache without hitting provider");
  } finally {
    delete process.env.LIBRETRANSLATE_URL;
    resetTranslationCache();
  }
});

test("UI i18n JSON files maintain strict key parity across all 7 languages", () => {
  const enPath = path.join(i18nDir, "en.json");
  assert.ok(fs.existsSync(enPath), "en.json must exist");
  const enBundle = JSON.parse(fs.readFileSync(enPath, "utf8"));
  const enKeys = Object.keys(enBundle).sort();
  assert.ok(enKeys.length >= 40, `Expected at least 40 i18n keys, found ${enKeys.length}`);

  for (const lang of VALID_LANGUAGE_CODES) {
    const filePath = path.join(i18nDir, `${lang}.json`);
    assert.ok(fs.existsSync(filePath), `Missing locale file: ${lang}.json`);
    const bundle = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const keys = Object.keys(bundle).sort();

    assert.deepEqual(
      keys,
      enKeys,
      `Key mismatch between en.json and ${lang}.json`
    );

    for (const key of keys) {
      assert.equal(typeof bundle[key], "string", `${lang}.json[${key}] must be a string`);
      assert.ok(bundle[key].trim().length > 0, `${lang}.json[${key}] must be non-empty`);
    }
  }
});

test("Regional RSS publisher catalog includes Kannada, Hindi, Tamil, Telugu, Marathi, and Bengali feeds", () => {
  const requiredRegional = ["kn", "hi", "ta", "te", "mr", "bn"];
  const langs = new Set(REGIONAL_PUBLISHERS.map(p => p.language));
  for (const code of requiredRegional) {
    assert.ok(langs.has(code), `Missing seeded regional RSS publisher for language: ${code}`);
  }
  for (const pub of REGIONAL_PUBLISHERS) {
    assert.ok(pub.rssUrl.startsWith("https://"), `RSS URL for ${pub.name} must be HTTPS`);
  }
});

// ---------------------------------------------------------------------------
// Integration Tests (Express + MongoDB)
// ---------------------------------------------------------------------------

describe("Multilingual Integration Suite (Language Detection, Cache, Transliteration, Preferences)", () => {
  let server;
  let baseUrl;

  before(async () => {
    resetEmbeddingProvider();
    resetTranslationCache();
    // Deterministic fast fallback embeddings in tests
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
    resetTranslationCache();
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    await disconnectDB();
  });

  test("GET /api/v1/publishers returns seeded regional feeds and POST /api/v1/publishers adds custom regional feeds", async () => {
    const res = await fetch(`${baseUrl}/api/v1/publishers`);
    assert.equal(res.status, 200);
    const list = await res.json();
    const langs = new Set(list.map(p => p.language));
    for (const code of ["en", "kn", "hi", "ta", "te", "mr", "bn"]) {
      assert.ok(langs.has(code), `Expected publisher with language ${code}`);
    }

    const createRes = await fetch(`${baseUrl}/api/v1/publishers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Udayavani Custom",
        rssUrl: "https://www.udayavani.com/rss",
        language: "kn",
        category: "General"
      })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.language, "kn");
    assert.equal(created.name, "Udayavani Custom");
  });

  test("POST /api/v1/news auto-detects language and clusters cross-lingual Kannada story with Bengaluru Metro cluster", async () => {
    const tamilRes = await fetch(`${baseUrl}/api/v1/news`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "சென்னை மெட்ரோ புதிய வழித்தடம் விரைவில் திறப்பு",
        description: "சென்னை நகரில் பயணிகளுக்காக புதிய மெட்ரோ தொழில்நுட்ப சேவை தொடங்கப்படுகிறது.",
        source: "Dinamalar"
      })
    });
    assert.equal(tamilRes.status, 201);
    const tamilArt = await tamilRes.json();
    assert.equal(tamilArt.language, "ta");

    const knRes = await fetch(`${baseUrl}/api/v1/news`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "ಬೆಂಗಳೂರು ನಮ್ಮ ಮೆಟ್ರೋ ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ ಸಂಚಾರ ನಿಯಂತ್ರಣ",
        description: "ಬೆಂಗಳೂರು ಮೆಟ್ರೋ ಸಂಚಾರ ವ್ಯವಸ್ಥೆಯಲ್ಲಿ ಕೃತಕ ಬುದ್ಧಿಮತ್ತೆ ತಂತ್ರಜ್ಞಾನದಿಂದ ಪ್ರಯಾಣ ವೇಗವಾಗಿದೆ.",
        source: "Prajavani"
      })
    });
    assert.equal(knRes.status, 201);
    const knArt = await knRes.json();
    assert.equal(knArt.language, "kn");
    assert.equal(knArt.clusterId, "CL-BLR-TRANSIT");
  });

  test("POST /api/v1/assistant/translate persists result in MongoDB Translation collection and serves cache on 2nd request", async () => {
    await Translation.deleteMany({ articleId: "N101", lang: "kn" });

    const firstRes = await fetch(`${baseUrl}/api/v1/assistant/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newsId: "N101", targetLang: "kn", summaryLevel: "medium" })
    });
    assert.equal(firstRes.status, 200);
    const firstBody = await firstRes.json();
    assert.equal(firstBody.cached, false);
    assert.equal(firstBody.language, "kn");

    const storedCount = await Translation.countDocuments({ articleId: "N101", lang: "kn" });
    assert.equal(storedCount, 1, "Should persist exactly one Translation document");

    const secondRes = await fetch(`${baseUrl}/api/v1/assistant/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newsId: "N101", targetLang: "kn", summaryLevel: "medium" })
    });
    assert.equal(secondRes.status, 200);
    const secondBody = await secondRes.json();
    assert.equal(secondBody.cached, true);
    assert.equal(secondBody.summary, firstBody.summary);

    const countAfter = await Translation.countDocuments({ articleId: "N101", lang: "kn" });
    assert.equal(countAfter, 1, "Second request must not duplicate Translation rows");
  });

  test("Phonetic transliteration search finds Kannada 'ಬೆಂಗಳೂರು' results when searching 'bengaluru'", async () => {
    const trRes = await fetch(`${baseUrl}/api/v1/assistant/transliterate?q=bengaluru`);
    assert.equal(trRes.status, 200);
    const trData = await trRes.json();
    assert.ok(trData.regionalAdditions.includes("ಬೆಂಗಳೂರು"));

    const searchRes = await fetch(`${baseUrl}/api/v1/news?keyword=bengaluru&language=kn`);
    assert.equal(searchRes.status, 200);
    const results = await searchRes.json();
    assert.ok(results.length >= 1, "Phonetic 'bengaluru' query must find Kannada articles");
    assert.ok(results.some(a => a.newsId === "N117" && a.language === "kn"));
  });

  test("Reading language preferences filter personalized recommendations automatically", async () => {
    // Configure U102 to read Kannada only
    const patchRes = await fetch(`${baseUrl}/api/v1/users/U102`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        preferences: {
          readingLanguages: ["kn"],
          preferredLanguage: "kn"
        }
      })
    });
    assert.equal(patchRes.status, 200);
    const updatedUser = await patchRes.json();
    assert.deepEqual(updatedUser.preferences.readingLanguages, ["kn"]);

    // Recommendations should automatically filter to Kannada
    const recRes = await fetch(`${baseUrl}/api/v1/recommendations/U102?limit=10`);
    assert.equal(recRes.status, 200);
    const recData = await recRes.json();
    assert.ok(recData.recommendations.length >= 1);
    assert.ok(
      recData.recommendations.every(r => r.language === "kn"),
      "All recommendations must match user's readingLanguages"
    );

    // Explicit allLanguages=true bypasses readingLanguages filter
    const allRes = await fetch(`${baseUrl}/api/v1/recommendations/U102?allLanguages=true&limit=10`);
    assert.equal(allRes.status, 200);
    const allData = await allRes.json();
    assert.ok(allData.recommendations.some(r => r.language === "en"));

    // Confirm seeded Kannada & Hindi articles exist in MongoDB
    const knDocs = await News.countDocuments({ language: "kn" });
    const hiDocs = await News.countDocuments({ language: "hi" });
    assert.ok(knDocs >= 1 && hiDocs >= 1);
  });
});
