import mongoose from "mongoose";
import News from "../models/News.js";
import Publisher from "../models/Publisher.js";
import FactCheck from "../models/FactCheck.js";
import { logger } from "../utils/logger.js";
import { sanitizeHttpUrl, sanitizeString } from "../middleware/validate.js";
import { computeArticleSimilarity } from "./clusteringService.js";
import { cosineSimilarity } from "./embeddingService.js";
import { extractCheckableClaims } from "./claimService.js";

/**
 * Explainable credibility weights (sum strictly to 1.00).
 */
export const CREDIBILITY_WEIGHTS = Object.freeze({
  clickbait: 0.2,
  sourceRep: 0.25,
  corroboration: 0.2,
  sensationalLanguage: 0.12,
  missingAttribution: 0.13,
  factCheckHits: 0.1
});

export const SHORTENED_URL_DOMAINS = new Set([
  "bit.ly",
  "tinyurl.com",
  "t.co",
  "goo.gl",
  "ow.ly",
  "is.gd",
  "buff.ly",
  "rb.gy",
  "shorturl.at",
  "cutt.ly",
  "rebrand.ly",
  "tiny.cc"
]);

const CLICKBAIT_REGEXES = [
  /you won't believe/i,
  /shocking truth/i,
  /miracle cure/i,
  /secret they hide/i,
  /doctors hate/i,
  /what happens next/i,
  /!!!+/,
  /\b100%\s+guaranteed\b/i
];

const SENSATIONAL_TERMS = [
  "outrageous",
  "disastrous",
  "explosive",
  "bombshell",
  "unbelievable",
  "catastrophic",
  "miracle",
  "hoax",
  "conspiracy",
  "destroyed",
  "slams",
  "shocking",
  "exposed",
  "terrifying",
  "propaganda"
];

const CLAIM_STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "will", "have", "has", "had", "into", "about", "after", "before", "their",
  "they", "been", "over", "under", "than", "your", "you", "its", "new", "more",
  "how", "why", "what", "when", "where", "which", "while", "also", "can", "could",
  "said", "says", "report", "reported", "across", "show", "shows", "very"
]);

export const DEFAULT_LOCAL_FACT_CHECKS = [
  {
    factCheckId: "FC-001",
    claimText: "Miracle herbal cure eliminates all chronic diseases in 48 hours with 100% guaranteed results",
    keywords: ["miracle", "cure", "chronic", "guaranteed", "herbal", "disease"],
    verdict: "False",
    publisher: "HealthFeedback",
    url: "https://healthfeedback.org/",
    notes: "No peer-reviewed clinical trial supports claims of universal 48-hour miracle cures."
  },
  {
    factCheckId: "FC-002",
    claimText: "Sodium-ion grid storage batteries lower renewable storage costs for solar and wind microgrids",
    keywords: ["sodium", "battery", "batteries", "renewable", "solar", "grid", "storage", "costs"],
    verdict: "True",
    publisher: "ScienceCheck",
    url: "https://www.nature.com/",
    notes: "Utility-scale sodium-ion demonstrations confirm lower material costs for stationary storage."
  },
  {
    factCheckId: "FC-003",
    claimText: "Early-detection cardiac biomarker blood panels paired with coaching reduce cardiovascular risk",
    keywords: ["cardiac", "biomarker", "biomarkers", "blood", "cardiovascular", "clinical", "trials"],
    verdict: "Mostly True",
    publisher: "MedVerify",
    url: "https://www.who.int/news",
    notes: "Multi-center observational and clinical findings support preventive biomarker screening."
  },
  {
    factCheckId: "FC-004",
    claimText: "5G cellular towers cause viral infections and alter human DNA",
    keywords: ["5g", "towers", "viral", "dna", "radiation", "infections"],
    verdict: "False",
    publisher: "AltNews FactCheck",
    url: "https://www.altnews.in/",
    notes: "Non-ionizing radiofrequency waves from 5G antennas cannot create viruses or damage DNA."
  },
  {
    factCheckId: "FC-005",
    claimText: "Petrol pumps nationwide are shutting down permanently next week due to zero fuel reserves",
    keywords: ["petrol", "pumps", "shutting", "permanently", "zero", "fuel", "reserves"],
    verdict: "Misleading",
    publisher: "PIB Fact Check",
    url: "https://factcheck.pib.gov.in/",
    notes: "Temporary local transport strikes were falsely framed as permanent nationwide fuel exhaustion."
  },
  {
    factCheckId: "FC-006",
    claimText: "Quantized open-weight AI models reduce inference latency across enterprise edge clusters",
    keywords: ["open-weight", "quantized", "ai", "models", "inference", "latency", "enterprise"],
    verdict: "Mostly True",
    publisher: "TechCheck",
    url: "https://developer.mozilla.org/",
    notes: "4-bit and 8-bit quantization reduces memory bandwidth and lowers latency with minor accuracy tradeoffs."
  }
];

let customFactCheckFetchImpl = null;

export function setFactCheckFetchImpl(fn) {
  customFactCheckFetchImpl = typeof fn === "function" ? fn : null;
}

export function resetFactCheckService() {
  customFactCheckFetchImpl = null;
}

function isDbConnected() {
  return mongoose.connection && mongoose.connection.readyState === 1;
}

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, Math.round(Number(value) || 0)));
}

function tokenizeClaim(text = "") {
  return new Set(
    String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .filter(w => w.length >= 3 && !CLAIM_STOP_WORDS.has(w))
  );
}

function tokenOverlapScore(textA, textB) {
  const setA = tokenizeClaim(textA);
  const setB = tokenizeClaim(textB);
  if (!setA.size || !setB.size) return 0;

  let shared = 0;
  for (const t of setA) {
    if (setB.has(t)) shared++;
  }
  const minSize = Math.min(setA.size, setB.size);
  const jaccard = shared / (setA.size + setB.size - shared);
  const containment = shared / minSize;
  return Number((0.55 * containment + 0.45 * jaccard).toFixed(3));
}

function extractRootDomain(rawHost = "") {
  const host = String(rawHost || "").trim().toLowerCase().replace(/^www\./, "");
  if (!host) return "";
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return host;
  // Handle common two-part ccTLDs like .co.in, .gov.in, .org.uk
  const lastTwo = parts.slice(-2).join(".");
  if (/^(?:co|gov|org|nic|ac|edu)\.[a-z]{2}$/.test(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
}

/**
 * Normalize external Google Fact Check textual ratings into canonical verdict labels.
 */
export function normalizeFactCheckVerdict(textualRating = "") {
  const lower = String(textualRating || "").trim().toLowerCase();
  if (!lower) return "Unverified";
  if (/\b(false|pants on fire|fabricated|fake|hoax|incorrect|debunked|scam)\b/.test(lower)) {
    return "False";
  }
  if (/\b(misleading|altered|out of context|missing context|manipulated|distorted)\b/.test(lower)) {
    return "Misleading";
  }
  if (/\b(half true|partly|mixed|partially)\b/.test(lower)) {
    return "Half True";
  }
  if (/\b(mostly true|largely accurate|mostly accurate)\b/.test(lower)) {
    return "Mostly True";
  }
  if (/\b(true|accurate|verified|correct)\b/.test(lower)) {
    return "True";
  }
  return "Unverified";
}

/**
 * Run image, URL, domain consistency, and publish-date integrity checks.
 */
export function runUrlAndImageChecks(article = {}, expectedPublisherDomain = "") {
  const flags = [];
  const rawUrl = String(article.url || "").trim();
  const rawImageUrl = String(article.imageUrl || "").trim();
  const expectedDomain = extractRootDomain(expectedPublisherDomain);

  let shortenedUrl = false;
  let mismatchedDomain = false;
  let missingPublishDate = false;
  let suspiciousImageUrl = false;
  let urlDomain = "";

  if (!rawUrl || rawUrl === "#") {
    flags.push("No primary source URL attached");
  } else {
    try {
      const parsed = new URL(rawUrl);
      const hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");
      urlDomain = extractRootDomain(hostname);

      if (SHORTENED_URL_DOMAINS.has(hostname) || SHORTENED_URL_DOMAINS.has(urlDomain)) {
        shortenedUrl = true;
        flags.push(`Shortened URL detected (${hostname})`);
      }

      if (expectedDomain && urlDomain && urlDomain !== expectedDomain && !shortenedUrl) {
        mismatchedDomain = true;
        flags.push(`URL domain (${urlDomain}) does not match publisher domain (${expectedDomain})`);
      }

      if (parsed.protocol !== "https:") {
        flags.push("Source URL is not using HTTPS");
      }
    } catch {
      flags.push("Malformed source URL");
    }
  }

  if (rawImageUrl) {
    try {
      const imgParsed = new URL(rawImageUrl);
      const imgHost = imgParsed.hostname.toLowerCase().replace(/^www\./, "");
      if (SHORTENED_URL_DOMAINS.has(imgHost) || imgParsed.protocol !== "https:") {
        suspiciousImageUrl = true;
        flags.push(`Suspicious or insecure image URL (${imgHost})`);
      }
    } catch {
      suspiciousImageUrl = true;
      flags.push("Malformed image URL");
    }
  }

  const pubVal = article.publishedAt;
  const hasValidDate =
    pubVal !== undefined &&
    pubVal !== null &&
    pubVal !== "" &&
    !Number.isNaN(new Date(pubVal).getTime());

  if (!hasValidDate || article.missingPublishDate === true) {
    missingPublishDate = true;
    flags.push("Missing or invalid publication date");
  }

  let penalty = 0;
  if (shortenedUrl) penalty += 22;
  if (mismatchedDomain) penalty += 24;
  if (missingPublishDate) penalty += 18;
  if (suspiciousImageUrl) penalty += 10;
  if (!rawUrl || rawUrl === "#") penalty += 15;

  return {
    penalty,
    flags,
    checks: {
      shortenedUrl,
      mismatchedDomain,
      missingPublishDate,
      suspiciousImageUrl,
      urlDomain,
      expectedDomain,
      flags
    }
  };
}

/**
 * Look up extracted claims against the optional Google Fact Check Tools API
 * (when FACTCHECK_API_KEY is configured), with an automatic offline fallback
 * against the local MongoDB `FactChecks` collection (or built-in seed list).
 */
export async function lookupFactChecksForClaims(
  claims = [],
  { apiKeyOverride, localFactChecks = null } = {}
) {
  if (!Array.isArray(claims) || claims.length === 0) {
    return { hits: [], provider: "local-factchecks", usedFallback: true };
  }

  const apiKey = String(apiKeyOverride ?? process.env.FACTCHECK_API_KEY ?? "").trim();
  const fetchFn = customFactCheckFetchImpl || globalThis.fetch;

  // 1. Optional Google Fact Check Tools API
  if (apiKey) {
    try {
      const apiHits = [];
      for (const claim of claims.slice(0, 3)) {
        const query = encodeURIComponent(String(claim.text || "").slice(0, 180));
        const endpoint = `https://factchecktools.googleapis.com/v1alpha1/claims:search?query=${query}&pageSize=2&key=${encodeURIComponent(apiKey)}`;
        const response = await fetchFn(endpoint, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) {
          throw new Error(`Google Fact Check API HTTP ${response.status}`);
        }
        const data = await response.json();
        const remoteClaims = Array.isArray(data?.claims) ? data.claims : [];
        for (const rc of remoteClaims) {
          const review = Array.isArray(rc.claimReview) ? rc.claimReview[0] : null;
          if (!review) continue;
          const overlap = tokenOverlapScore(claim.text, rc.text || review.title || "");
          apiHits.push({
            claimText: claim.text,
            matchedClaim: rc.text || review.title || claim.text,
            verdict: normalizeFactCheckVerdict(review.textualRating),
            publisher: review.publisher?.name || review.publisher?.site || "Fact Checker",
            url: sanitizeHttpUrl(review.url || "#") || "#",
            source: "google-factcheck-api",
            matchScore: Math.max(0.5, overlap)
          });
        }
      }

      if (apiHits.length > 0) {
        return { hits: apiHits.slice(0, 6), provider: "google-factcheck-api", usedFallback: false };
      }
      // If Google API returned zero matches, also check local FactChecks collection
    } catch (err) {
      logger.warn("factcheck_api_fallback", { reason: err.message });
    }
  }

  // 2. Offline fallback: match against local MongoDB `FactChecks` collection
  let catalog = Array.isArray(localFactChecks) ? localFactChecks : null;
  if (!catalog) {
    if (isDbConnected()) {
      catalog = await FactCheck.find().lean();
      if (!catalog || catalog.length === 0) {
        catalog = DEFAULT_LOCAL_FACT_CHECKS;
      }
    } else {
      catalog = DEFAULT_LOCAL_FACT_CHECKS;
    }
  }

  const hits = [];
  const seenKey = new Set();

  for (const claim of claims) {
    for (const entry of catalog) {
      const hay = `${entry.claimText || ""} ${(entry.keywords || []).join(" ")}`;
      const score = tokenOverlapScore(claim.text, hay);
      if (score >= 0.32) {
        const dedupeKey = `${entry.factCheckId || entry.claimText}`;
        if (seenKey.has(dedupeKey)) continue;
        seenKey.add(dedupeKey);
        hits.push({
          claimText: claim.text,
          matchedClaim: entry.claimText,
          verdict: entry.verdict,
          publisher: entry.publisher,
          url: sanitizeHttpUrl(entry.url || "#") || "#",
          source: "local-factchecks",
          matchScore: score
        });
      }
    }
  }

  hits.sort((a, b) => b.matchScore - a.matchScore);
  return {
    hits: hits.slice(0, 6),
    provider: "local-factchecks",
    usedFallback: true
  };
}

/**
 * Compute cross-source corroboration across distinct publishers from the story cluster
 * and semantically similar articles.
 */
export async function computeCrossSourceCorroboration(
  article = {},
  claims = [],
  { candidateArticles = null } = {}
) {
  const selfSource = String(article.source || "").trim().toLowerCase();
  const selfId = String(article.newsId || "");

  let peers = Array.isArray(candidateArticles) ? candidateArticles : [];
  if (!candidateArticles && isDbConnected()) {
    const query = { moderationStatus: { $ne: "removed" } };
    if (selfId) query.newsId = { $ne: selfId };
    peers = await News.find(query)
      .select("newsId title description content source clusterId keywords embedding publishedAt")
      .sort({ publishedAt: -1 })
      .limit(80)
      .lean();
  }

  const corroboratingDocs = [];
  const distinctPublishers = new Map();

  for (const peer of peers) {
    if (selfId && peer.newsId === selfId) continue;
    const peerSource = String(peer.source || "").trim();
    const peerSourceNorm = peerSource.toLowerCase();
    if (!peerSourceNorm || peerSourceNorm === selfSource) continue;

    const sameCluster = Boolean(article.clusterId && peer.clusterId && article.clusterId === peer.clusterId);
    const jaccard = computeArticleSimilarity(article, peer);
    const cosine =
      Array.isArray(article.embedding) &&
      article.embedding.length > 0 &&
      Array.isArray(peer.embedding) &&
      peer.embedding.length === article.embedding.length
        ? Math.max(0, cosineSimilarity(article.embedding, peer.embedding))
        : 0;

    if (sameCluster || cosine >= 0.55 || jaccard >= 0.24) {
      corroboratingDocs.push({ peer, peerSource, peerSourceNorm, sameCluster, cosine, jaccard });
      if (!distinctPublishers.has(peerSourceNorm)) {
        distinctPublishers.set(peerSourceNorm, peerSource);
      }
    }
  }

  const enrichedClaims = claims.map(claim => {
    const supporters = new Set();
    for (const item of corroboratingDocs) {
      const peerText = `${item.peer.title || ""} ${item.peer.description || ""} ${item.peer.content || ""}`;
      const overlap = tokenOverlapScore(claim.text, peerText);
      if (item.sameCluster || overlap >= 0.22 || item.cosine >= 0.65) {
        supporters.add(item.peerSource);
      }
    }
    return {
      ...claim,
      corroboratingCount: supporters.size,
      supportingPublishers: Array.from(supporters)
    };
  });

  const distinctCount = distinctPublishers.size;
  let corroborationScore = 35;
  if (distinctCount === 1) corroborationScore = 70;
  else if (distinctCount === 2) corroborationScore = 86;
  else if (distinctCount >= 3) corroborationScore = Math.min(100, 92 + distinctCount * 2);

  if (enrichedClaims.length > 0 && distinctCount > 0) {
    const supportedRatio =
      enrichedClaims.filter(c => c.corroboratingCount > 0).length / enrichedClaims.length;
    corroborationScore = clamp(corroborationScore * (0.8 + 0.2 * supportedRatio));
  }

  return {
    corroborationScore,
    distinctPublishersCount: distinctCount,
    corroboratingPublishers: Array.from(distinctPublishers.values()),
    claims: enrichedClaims
  };
}

function labelFromScore(score) {
  if (score >= 82) return "Verified";
  if (score >= 66) return "Corroborated";
  if (score >= 48) return "Needs Review";
  return "Low Credibility";
}

function statusFromSubScore(score) {
  if (score >= 80) return "strong";
  if (score >= 60) return "moderate";
  return "warning";
}

/**
 * Compute full explainable credibility evaluation with weighted 6-factor breakdown:
 * { clickbait, sourceRep, corroboration, sensationalLanguage, missingAttribution, factCheckHits }.
 */
export async function evaluateArticleCredibility(
  article = {},
  {
    publisherDoc = null,
    candidateArticles = null,
    localFactChecks = null,
    apiKeyOverride
  } = {}
) {
  const title = String(article.title || "");
  const description = String(article.description || "");
  const content = String(article.content || "");
  const combined = `${title} ${description} ${content}`;
  const lowerCombined = combined.toLowerCase();

  let pub = publisherDoc;
  if (!pub && article.source && isDbConnected()) {
    pub = await Publisher.findOne({ name: article.source }).lean().catch(() => null);
  }

  // 1. Clickbait factor (higher score = cleaner / less clickbait)
  let clickbaitScore = 96;
  const clickbaitNotes = [];
  for (const rx of CLICKBAIT_REGEXES) {
    if (rx.test(combined)) {
      clickbaitScore -= 38;
      clickbaitNotes.push("Clickbait phrasing detected");
      break;
    }
  }
  const letters = title.replace(/[^A-Za-z]/g, "");
  const upperRatio = letters.length > 10 ? title.replace(/[^A-Z]/g, "").length / letters.length : 0;
  if (upperRatio > 0.65) {
    clickbaitScore -= 28;
    clickbaitNotes.push("Excessive ALL-CAPS headline");
  }
  const exclamations = (title.match(/!/g) || []).length;
  if (exclamations >= 2) {
    clickbaitScore -= 16;
    clickbaitNotes.push("Excessive exclamation punctuation");
  }
  clickbaitScore = clamp(clickbaitScore);

  // 2. Source reputation factor (0-100 from Publisher.reputation)
  const sourceRepScore = clamp(
    pub?.reputation ?? pub?.credibilityScore ?? article.sourceCredibility ?? 76
  );

  // 3. Claim extraction + Fact-check lookup + Cross-source corroboration
  const extractedClaims = extractCheckableClaims(article);
  const [factCheckLookup, corroborationData] = await Promise.all([
    lookupFactChecksForClaims(extractedClaims, { apiKeyOverride, localFactChecks }),
    computeCrossSourceCorroboration(article, extractedClaims, { candidateArticles })
  ]);

  const corroborationScore = clamp(corroborationData.corroborationScore);

  // 4. Sensational language factor
  let sensationalScore = 95;
  const sensationalHits = [];
  for (const term of SENSATIONAL_TERMS) {
    if (lowerCombined.includes(term)) {
      sensationalHits.push(term);
    }
  }
  if (sensationalHits.length > 0) {
    sensationalScore -= Math.min(75, sensationalHits.length * 18);
  }
  sensationalScore = clamp(sensationalScore);

  // 5. Missing attribution + Image/URL/Date checks
  const urlCheckResult = runUrlAndImageChecks(article, pub?.domain || "");
  let attributionScore = 96 - urlCheckResult.penalty;
  const attributionNotes = [...urlCheckResult.flags];
  const author = String(article.author || "").trim();
  if (!author || /^staff reporter$/i.test(author) || /^unknown$/i.test(author)) {
    attributionScore -= 10;
    attributionNotes.push("Generic or missing named byline");
  }
  if (!/\b(study|research|report|official|announced|confirmed|according to|data|university|agency)\b/i.test(combined)) {
    attributionScore -= 10;
    attributionNotes.push("Limited primary-source citation cues");
  }
  attributionScore = clamp(attributionScore);

  // 6. Fact-check hits factor
  let factCheckScore = 80; // Neutral baseline when no published fact-checks match
  let hasFalseFactCheck = false;
  let hasMisleadingFactCheck = false;
  for (const hit of factCheckLookup.hits) {
    if (hit.verdict === "False") {
      factCheckScore = Math.min(factCheckScore, 10);
      hasFalseFactCheck = true;
    } else if (hit.verdict === "Misleading") {
      factCheckScore = Math.min(factCheckScore, 30);
      hasMisleadingFactCheck = true;
    } else if (hit.verdict === "Half True") {
      factCheckScore = Math.min(factCheckScore, 55);
    } else if (hit.verdict === "True" || hit.verdict === "Mostly True") {
      factCheckScore = Math.max(factCheckScore, 96);
    }
  }
  factCheckScore = clamp(factCheckScore);

  const breakdown = {
    clickbait: {
      score: clickbaitScore,
      weight: CREDIBILITY_WEIGHTS.clickbait,
      weightedContribution: Number((clickbaitScore * CREDIBILITY_WEIGHTS.clickbait).toFixed(2)),
      status: statusFromSubScore(clickbaitScore),
      detail: clickbaitNotes.join("; ") || "No clickbait framing detected"
    },
    sourceRep: {
      score: sourceRepScore,
      weight: CREDIBILITY_WEIGHTS.sourceRep,
      weightedContribution: Number((sourceRepScore * CREDIBILITY_WEIGHTS.sourceRep).toFixed(2)),
      status: statusFromSubScore(sourceRepScore),
      detail: pub
        ? `${pub.name} reputation: ${sourceRepScore}/100`
        : `Estimated source baseline: ${sourceRepScore}/100`
    },
    corroboration: {
      score: corroborationScore,
      weight: CREDIBILITY_WEIGHTS.corroboration,
      weightedContribution: Number((corroborationScore * CREDIBILITY_WEIGHTS.corroboration).toFixed(2)),
      status: statusFromSubScore(corroborationScore),
      detail:
        corroborationData.distinctPublishersCount > 0
          ? `Corroborated by ${corroborationData.distinctPublishersCount} distinct publisher(s): ${corroborationData.corroboratingPublishers.join(", ")}`
          : "Single-source report (no independent publisher corroboration yet)"
    },
    sensationalLanguage: {
      score: sensationalScore,
      weight: CREDIBILITY_WEIGHTS.sensationalLanguage,
      weightedContribution: Number((sensationalScore * CREDIBILITY_WEIGHTS.sensationalLanguage).toFixed(2)),
      status: statusFromSubScore(sensationalScore),
      detail: sensationalHits.length
        ? `Loaded/sensational terms: ${sensationalHits.slice(0, 4).join(", ")}`
        : "Measured, factual tone"
    },
    missingAttribution: {
      score: attributionScore,
      weight: CREDIBILITY_WEIGHTS.missingAttribution,
      weightedContribution: Number((attributionScore * CREDIBILITY_WEIGHTS.missingAttribution).toFixed(2)),
      status: statusFromSubScore(attributionScore),
      detail: attributionNotes.join("; ") || "Named attribution, valid HTTPS URL, and publish date present"
    },
    factCheckHits: {
      score: factCheckScore,
      weight: CREDIBILITY_WEIGHTS.factCheckHits,
      weightedContribution: Number((factCheckScore * CREDIBILITY_WEIGHTS.factCheckHits).toFixed(2)),
      status: statusFromSubScore(factCheckScore),
      detail:
        factCheckLookup.hits.length > 0
          ? `${factCheckLookup.hits.length} fact-check match(es) via ${factCheckLookup.provider}`
          : `No contradicting fact-checks found (${factCheckLookup.provider})`
    }
  };

  let computedScore = Math.round(
    Object.values(breakdown).reduce((sum, item) => sum + item.score * item.weight, 0)
  );
  if (hasFalseFactCheck) {
    computedScore = Math.min(computedScore, 35);
  } else if (hasMisleadingFactCheck) {
    computedScore = Math.min(computedScore, 52);
  }
  computedScore = clamp(computedScore);

  const flags = Array.from(
    new Set([
      ...clickbaitNotes,
      ...urlCheckResult.flags,
      ...(sensationalHits.length >= 2 ? ["Sensationalist language detected"] : []),
      ...(hasFalseFactCheck ? ["Matched published FALSE fact-check"] : []),
      ...(hasMisleadingFactCheck ? ["Matched published MISLEADING fact-check"] : [])
    ])
  );
  if (flags.length === 0) {
    flags.push("No misinformation red flags detected");
  }

  // Respect active Editor/Admin override if pinned on the article
  const existingOverride = article.credibility?.editorOverride;
  const hasOverride = Boolean(existingOverride?.active && existingOverride?.verdict);

  const finalScore = hasOverride && Number.isFinite(existingOverride.score)
    ? clamp(existingOverride.score)
    : computedScore;
  const finalLabel = hasOverride ? existingOverride.verdict : labelFromScore(computedScore);

  return {
    score: finalScore,
    computedScore,
    label: finalLabel,
    flags,
    corroborationScore,
    corroboratingPublishers: corroborationData.corroboratingPublishers,
    claims: corroborationData.claims,
    factChecks: factCheckLookup.hits,
    factCheckProvider: factCheckLookup.provider,
    breakdown,
    urlChecks: urlCheckResult.checks,
    editorOverride: hasOverride
      ? existingOverride
      : {
          active: false,
          verdict: "",
          score: null,
          note: "",
          overriddenBy: "",
          overriddenByName: "",
          overriddenByRole: "",
          overriddenAt: null,
          history: existingOverride?.history || []
        }
  };
}

const VERDICT_DEFAULT_SCORES = {
  Verified: 94,
  Corroborated: 78,
  "Needs Review": 55,
  "Low Credibility": 25
};

/**
 * Pin an editor/admin credibility verdict override with full audit info.
 */
export async function applyEditorOverride(newsId, { verdict, score = null, note = "", actor }) {
  const validVerdicts = ["Verified", "Corroborated", "Needs Review", "Low Credibility"];
  const cleanVerdict = sanitizeString(verdict, 40);
  if (!validVerdicts.includes(cleanVerdict)) {
    const err = new Error(`Verdict must be one of: ${validVerdicts.join(", ")}`);
    err.status = 400;
    throw err;
  }

  const cleanNote = sanitizeString(note, 1000);
  if (cleanNote.length < 3) {
    const err = new Error("An editorial note (at least 3 characters) is required for auditability");
    err.status = 400;
    throw err;
  }

  const article = await News.findOne({ newsId });
  if (!article) return null;

  const pinnedScore =
    score !== null && score !== undefined && score !== "" && Number.isFinite(Number(score))
      ? clamp(Number(score))
      : VERDICT_DEFAULT_SCORES[cleanVerdict];

  const now = new Date();
  const auditEntry = {
    action: "pin",
    verdict: cleanVerdict,
    score: pinnedScore,
    note: cleanNote,
    actorUserId: actor?.userId || "unknown",
    actorName: actor?.name || "Editorial Staff",
    actorRole: actor?.role || "editor",
    at: now
  };

  const prevHistory = Array.isArray(article.credibility?.editorOverride?.history)
    ? article.credibility.editorOverride.history
    : [];

  if (article.credibility.computedScore == null) {
    article.credibility.computedScore = article.credibility.score ?? 80;
  }

  article.credibility.score = pinnedScore;
  article.credibility.label = cleanVerdict;
  article.credibility.editorOverride = {
    active: true,
    verdict: cleanVerdict,
    score: pinnedScore,
    note: cleanNote,
    overriddenBy: auditEntry.actorUserId,
    overriddenByName: auditEntry.actorName,
    overriddenByRole: auditEntry.actorRole,
    overriddenAt: now,
    history: [...prevHistory, auditEntry].slice(-20)
  };

  await article.save();
  const saved = article.toObject();
  delete saved.embedding;
  return saved;
}

/**
 * Clear an active editor override, restoring the computed score while preserving audit history.
 */
export async function clearEditorOverride(newsId, { actor, note = "Override cleared" } = {}) {
  const article = await News.findOne({ newsId });
  if (!article) return null;

  const restoredScore = article.credibility?.computedScore ?? article.credibility?.score ?? 80;
  const prevHistory = Array.isArray(article.credibility?.editorOverride?.history)
    ? article.credibility.editorOverride.history
    : [];

  const auditEntry = {
    action: "clear",
    verdict: labelFromScore(restoredScore),
    score: restoredScore,
    note: sanitizeString(note, 500) || "Override cleared",
    actorUserId: actor?.userId || "unknown",
    actorName: actor?.name || "Editorial Staff",
    actorRole: actor?.role || "editor",
    at: new Date()
  };

  article.credibility.score = restoredScore;
  article.credibility.label = labelFromScore(restoredScore);
  article.credibility.editorOverride = {
    active: false,
    verdict: "",
    score: null,
    note: "",
    overriddenBy: "",
    overriddenByName: "",
    overriddenByRole: "",
    overriddenAt: null,
    history: [...prevHistory, auditEntry].slice(-20)
  };

  await article.save();
  const saved = article.toObject();
  delete saved.embedding;
  return saved;
}
