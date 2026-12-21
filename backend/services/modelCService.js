import crypto from "crypto";
import User from "../models/User.js";
import { cosineSimilarity } from "./embeddingService.js";

const parsedHalfLife = Number.parseFloat(process.env.RECSYS_HALF_LIFE_DAYS || "14");
export const DEFAULT_HALF_LIFE_DAYS = Number.isFinite(parsedHalfLife) && parsedHalfLife >= 1 ? parsedHalfLife : 14;
export const EXPERIMENT_ARMS = ["A", "B", "C"];

const BASE_ACTION_WEIGHTS = {
  bookmark: 3.0,
  like: 2.5,
  share: 2.4,
  swipe_like: 2.2,
  tts_listen: 1.8,
  read: 1.2,
  dwell: 1.0,
  scroll: 0.8,
  swipe_skip: -1.5
};

/**
 * Deterministic 3-arm A/B/C user bucketing via SHA-256 hash.
 * Same (userId, salt) always maps to the exact same arm in {"A", "B", "C"}.
 */
export function assignExperimentArm(userId, salt = "ai-newshub-abc-v37") {
  const key = `${String(salt)}:${String(userId || "").trim()}`;
  const digest = crypto.createHash("sha256").update(key).digest();
  const bucket = digest.readUInt32BE(0) % EXPERIMENT_ARMS.length;
  return EXPERIMENT_ARMS[bucket];
}

/**
 * Exponential time decay: 2^(-ageDays / halfLifeDays), clamped to [0.01, 1].
 */
export function computeTimeDecay(timestamp, nowMs = Date.now(), halfLifeDays = DEFAULT_HALF_LIFE_DAYS) {
  const tsMs = timestamp ? new Date(timestamp).getTime() : nowMs;
  if (!Number.isFinite(tsMs)) return 1;
  const ageMs = Math.max(0, nowMs - tsMs);
  const ageDays = ageMs / (24 * 60 * 60 * 1000);
  const hl = Math.max(0.5, Number(halfLifeDays) || DEFAULT_HALF_LIFE_DAYS);
  const decay = Math.pow(2, -ageDays / hl);
  return Number(Math.max(0.01, Math.min(1, decay)).toFixed(6));
}

/**
 * Compute engagement signal weight combining explicit action + implicit dwell, scroll depth, and TTS duration.
 */
export function computeSignalWeight({
  action = "read",
  durationSeconds = 0,
  scrollDepth = 0,
  ttsSeconds = 0
} = {}) {
  const base = BASE_ACTION_WEIGHTS[action] ?? 1.0;
  if (base < 0) return base;

  const dwell = Math.max(0, Number(durationSeconds) || 0);
  const scroll = Math.max(0, Math.min(100, Number(scrollDepth) || 0));
  const tts = Math.max(0, Number(ttsSeconds) || 0);

  const dwellBonus = Math.min(2.0, (dwell / 60) * 0.7);
  const scrollBonus = scroll >= 75 ? 0.8 : scroll >= 40 ? 0.35 : 0;
  const ttsBonus = Math.min(1.5, (tts / 45) * 0.6);

  return Number((base + dwellBonus + scrollBonus + ttsBonus).toFixed(4));
}

export function l2Normalize(vec = []) {
  if (!Array.isArray(vec) || vec.length === 0) return [];
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = Number(vec[i]) || 0;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (!Number.isFinite(norm) || norm === 0) return vec.map(() => 0);
  return vec.map(v => Number(((Number(v) || 0) / norm).toFixed(6)));
}

/**
 * Build a complete L2-normalized per-user interest vector from historical interactions & article embeddings,
 * applying exponential time decay and dwell/scroll/TTS weighting.
 */
export function buildUserInterestVector(
  interactions = [],
  articlesById = new Map(),
  { nowMs = Date.now(), halfLifeDays = DEFAULT_HALF_LIFE_DAYS } = {}
) {
  let dim = 0;
  let sumVec = null;
  let totalWeight = 0;
  let signalCount = 0;
  const anchorWeightMap = new Map();

  for (const item of interactions) {
    const article = articlesById instanceof Map
      ? articlesById.get(item.newsId)
      : articlesById?.[item.newsId];
    const emb = Array.isArray(article?.embedding) ? article.embedding : [];
    if (emb.length === 0) continue;

    if (!sumVec) {
      dim = emb.length;
      sumVec = new Array(dim).fill(0);
    } else if (emb.length !== dim) {
      continue;
    }

    const decay = computeTimeDecay(item.timestamp || item.createdAt, nowMs, halfLifeDays);
    const sigWeight = computeSignalWeight(item);
    const effectiveWeight = sigWeight * decay;

    for (let i = 0; i < dim; i++) {
      sumVec[i] += emb[i] * effectiveWeight;
    }

    if (effectiveWeight > 0) {
      totalWeight += effectiveWeight;
      const prev = anchorWeightMap.get(item.newsId) || {
        newsId: item.newsId,
        title: article.title || item.newsId,
        weight: 0,
        updatedAt: item.timestamp || new Date(nowMs)
      };
      prev.weight = Number((prev.weight + effectiveWeight).toFixed(4));
      prev.updatedAt = item.timestamp || prev.updatedAt;
      anchorWeightMap.set(item.newsId, prev);
    }
    signalCount += 1;
  }

  const topAnchorArticles = Array.from(anchorWeightMap.values())
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 8);

  return {
    vector: sumVec ? l2Normalize(sumVec) : [],
    totalWeight: Number(totalWeight.toFixed(4)),
    signalCount,
    halfLifeDays,
    lastUpdatedAt: new Date(nowMs),
    topAnchorArticles
  };
}

/**
 * Incrementally update an existing User.interestProfile with a single new interaction signal.
 * Decays the accumulated vector since `lastUpdatedAt` before adding the new weighted article vector.
 */
export function applyIncrementalProfileUpdate(
  existingProfile = {},
  {
    articleVector = [],
    weight = 1.0,
    newsId = "",
    title = "",
    nowMs = Date.now(),
    halfLifeDays = DEFAULT_HALF_LIFE_DAYS
  } = {}
) {
  if (!Array.isArray(articleVector) || articleVector.length === 0) {
    return existingProfile;
  }

  const dim = articleVector.length;
  const oldVec = Array.isArray(existingProfile?.vector) ? existingProfile.vector : [];
  const oldWeight = Math.max(0, Number(existingProfile?.totalWeight) || 0);
  const hl = Number(existingProfile?.halfLifeDays) || halfLifeDays;
  const decayFactor = existingProfile?.lastUpdatedAt
    ? computeTimeDecay(existingProfile.lastUpdatedAt, nowMs, hl)
    : 1;

  const decayedWeight = oldWeight * decayFactor;
  const combined = new Array(dim).fill(0);

  if (oldVec.length === dim && decayedWeight > 0) {
    for (let i = 0; i < dim; i++) {
      combined[i] = oldVec[i] * decayedWeight + articleVector[i] * weight;
    }
  } else {
    for (let i = 0; i < dim; i++) {
      combined[i] = articleVector[i] * weight;
    }
  }

  const nextTotalWeight = Math.max(0.01, decayedWeight + Math.max(0, weight));
  const anchors = Array.isArray(existingProfile?.topAnchorArticles)
    ? existingProfile.topAnchorArticles.map(a => ({
        newsId: a.newsId,
        title: a.title,
        weight: Number(((Number(a.weight) || 0) * decayFactor).toFixed(4)),
        updatedAt: a.updatedAt
      }))
    : [];

  if (newsId && weight > 0) {
    const existingAnchor = anchors.find(a => a.newsId === newsId);
    if (existingAnchor) {
      existingAnchor.weight = Number((existingAnchor.weight + weight).toFixed(4));
      existingAnchor.title = title || existingAnchor.title;
      existingAnchor.updatedAt = new Date(nowMs);
    } else {
      anchors.push({
        newsId,
        title: title || newsId,
        weight: Number(weight.toFixed(4)),
        updatedAt: new Date(nowMs)
      });
    }
  }

  anchors.sort((a, b) => b.weight - a.weight);

  return {
    vector: l2Normalize(combined),
    totalWeight: Number(nextTotalWeight.toFixed(4)),
    signalCount: (Number(existingProfile?.signalCount) || 0) + 1,
    halfLifeDays: hl,
    lastUpdatedAt: new Date(nowMs),
    topAnchorArticles: anchors.slice(0, 8)
  };
}

/**
 * Persist an incremental update to User.interestProfile in MongoDB.
 */
export async function updateUserInterestProfileIncremental(userId, signal, articleDoc) {
  const articleVector = Array.isArray(articleDoc?.embedding) ? articleDoc.embedding : [];
  if (!articleVector.length) return null;

  const user = await User.findOne({ userId });
  if (!user) return null;

  const weight = computeSignalWeight(signal);
  const updatedProfile = applyIncrementalProfileUpdate(user.interestProfile || {}, {
    articleVector,
    weight,
    newsId: articleDoc.newsId,
    title: articleDoc.title,
    nowMs: signal.timestamp ? new Date(signal.timestamp).getTime() : Date.now(),
    halfLifeDays: user.interestProfile?.halfLifeDays || DEFAULT_HALF_LIFE_DAYS
  });

  user.interestProfile = updatedProfile;
  await user.save();
  return updatedProfile;
}

/**
 * Pairwise similarity between two candidate articles using embedding cosine similarity
 * with category/keyword Jaccard fallback.
 */
export function articlePairSimilarity(a, b) {
  const embA = Array.isArray(a?.embedding) ? a.embedding : [];
  const embB = Array.isArray(b?.embedding) ? b.embedding : [];
  if (embA.length > 0 && embA.length === embB.length) {
    return Math.max(0, cosineSimilarity(embA, embB));
  }

  const tokA = new Set([
    String(a?.category || "").toLowerCase(),
    ...(a?.keywords || []).map(k => String(k).toLowerCase())
  ].filter(Boolean));
  const tokB = new Set([
    String(b?.category || "").toLowerCase(),
    ...(b?.keywords || []).map(k => String(k).toLowerCase())
  ].filter(Boolean));

  if (!tokA.size || !tokB.size) return 0;
  let inter = 0;
  for (const t of tokA) if (tokB.has(t)) inter++;
  const union = tokA.size + tokB.size - inter;
  return union ? inter / union : 0;
}

/**
 * Maximal Marginal Relevance (MMR) re-ranking for diversity & filter-bubble control.
 *
 * explorationWeight in [0, 1]:
 *   0.0 (Familiar) -> lambda = 0.95 (prioritizes relevance)
 *   0.5 (Balanced) -> lambda = 0.65
 *   1.0 (Explore)  -> lambda = 0.35 (prioritizes novel/diverse items)
 */
export function mmrRerank(
  candidates = [],
  { limit = 12, lambda = null, explorationWeight = null } = {}
) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];
  const targetCount = Math.min(Math.max(1, limit), candidates.length);

  let resolvedLambda = 0.7;
  if (typeof lambda === "number" && Number.isFinite(lambda)) {
    resolvedLambda = Math.max(0.05, Math.min(1, lambda));
  } else if (typeof explorationWeight === "number" && Number.isFinite(explorationWeight)) {
    const exp = Math.max(0, Math.min(1, explorationWeight));
    resolvedLambda = Number((0.95 - exp * 0.6).toFixed(4));
  }

  const scores = candidates.map(c => Number(c.score) || 0);
  const minScore = Math.min(...scores);
  const maxScore = Math.max(...scores);
  const span = maxScore - minScore;

  const pool = candidates.map((item, idx) => ({
    item,
    normRel: span > 1e-9 ? (scores[idx] - minScore) / span : 1
  }));

  // Pick top relevance item first
  pool.sort((a, b) => b.normRel - a.normRel);
  const selected = [];
  const first = pool.shift();
  selected.push({
    ...first.item,
    mmrScore: Number(first.normRel.toFixed(4)),
    mmrDiversityPenalty: 0
  });

  while (selected.length < targetCount && pool.length > 0) {
    let bestIdx = 0;
    let bestMmr = -Infinity;
    let bestMaxSim = 0;

    for (let i = 0; i < pool.length; i++) {
      const cand = pool[i];
      let maxSim = 0;
      for (const chosen of selected) {
        const sim = articlePairSimilarity(cand.item, chosen);
        if (sim > maxSim) maxSim = sim;
      }

      const mmrScore = resolvedLambda * cand.normRel - (1 - resolvedLambda) * maxSim;
      if (mmrScore > bestMmr) {
        bestMmr = mmrScore;
        bestIdx = i;
        bestMaxSim = maxSim;
      }
    }

    const [picked] = pool.splice(bestIdx, 1);
    selected.push({
      ...picked.item,
      mmrScore: Number(bestMmr.toFixed(4)),
      mmrDiversityPenalty: Number(((1 - resolvedLambda) * bestMaxSim).toFixed(4))
    });
  }

  return selected;
}

/**
 * Compute Perspective Balance meter showing political/editorial bias & tone spread across articles.
 */
export function computePerspectiveBalance(articles = []) {
  const list = Array.isArray(articles) ? articles : [];
  const biasBuckets = {
    "Factual / Neutral": 0,
    "Slight Framing": 0,
    "Opinion / Editorial": 0
  };
  const toneBuckets = {
    Positive: 0,
    Analytical: 0,
    Neutral: 0,
    Negative: 0
  };

  for (const art of list) {
    const bLabel = art?.bias?.label || "Factual / Neutral";
    if (Object.prototype.hasOwnProperty.call(biasBuckets, bLabel)) {
      biasBuckets[bLabel] += 1;
    } else {
      biasBuckets["Factual / Neutral"] += 1;
    }

    const tone = art?.sentiment || "Neutral";
    if (Object.prototype.hasOwnProperty.call(toneBuckets, tone)) {
      toneBuckets[tone] += 1;
    } else {
      toneBuckets.Neutral += 1;
    }
  }

  const total = list.length;
  const toPctMap = counts => {
    const out = {};
    for (const [k, v] of Object.entries(counts)) {
      out[k] = total > 0 ? Math.round((v / total) * 100) : 0;
    }
    return out;
  };

  // Normalized Shannon entropy across tone + bias distributions (0..100)
  const calcEntropyScore = counts => {
    if (total === 0) return 0;
    const keys = Object.keys(counts);
    let h = 0;
    for (const v of Object.values(counts)) {
      if (v <= 0) continue;
      const p = v / total;
      h -= p * Math.log2(p);
    }
    const maxH = Math.log2(keys.length);
    return maxH > 0 ? Math.round((h / maxH) * 100) : 0;
  };

  const biasEntropy = calcEntropyScore(biasBuckets);
  const toneEntropy = calcEntropyScore(toneBuckets);
  // Balance rewards factual grounding + diverse tone perspectives
  const factualRatio = total > 0 ? biasBuckets["Factual / Neutral"] / total : 0;
  const balanceScore = total > 0
    ? Math.min(100, Math.round(toneEntropy * 0.55 + biasEntropy * 0.25 + factualRatio * 20))
    : 50;

  const status =
    total === 0 ? "No Reading Data Yet"
      : balanceScore >= 68 ? "Well Balanced"
      : balanceScore >= 45 ? "Moderate Variety"
      : "Narrow Perspective";

  return {
    sampleSize: total,
    balanceScore,
    status,
    biasCounts: biasBuckets,
    biasPercent: toPctMap(biasBuckets),
    toneCounts: toneBuckets,
    tonePercent: toPctMap(toneBuckets)
  };
}
