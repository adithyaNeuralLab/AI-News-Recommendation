import User from "../models/User.js";
import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import { recommendationScoreDetails } from "../utils/ai.js";
import { cosineSimilarity } from "./embeddingService.js";
import {
  articlePairSimilarity,
  buildUserInterestVector,
  mmrRerank
} from "./modelCService.js";

/**
 * Precision@k: fraction of top-k recommended IDs present in relevantSet.
 */
export function precisionAtK(recommendedIds = [], relevantSet = new Set(), k = 5) {
  const topK = recommendedIds.slice(0, k);
  if (topK.length === 0) return 0;
  let hits = 0;
  for (const id of topK) {
    if (relevantSet.has(id)) hits++;
  }
  return Number((hits / topK.length).toFixed(4));
}

/**
 * Recall@k: fraction of relevant items recovered within top-k recommendations.
 */
export function recallAtK(recommendedIds = [], relevantSet = new Set(), k = 5) {
  if (!relevantSet || relevantSet.size === 0) return 0;
  const topK = recommendedIds.slice(0, k);
  let hits = 0;
  for (const id of topK) {
    if (relevantSet.has(id)) hits++;
  }
  return Number((hits / relevantSet.size).toFixed(4));
}

/**
 * NDCG@k: Normalized Discounted Cumulative Gain with binary relevance.
 */
export function ndcgAtK(recommendedIds = [], relevantSet = new Set(), k = 5) {
  if (!relevantSet || relevantSet.size === 0) return 0;
  const topK = recommendedIds.slice(0, k);
  let dcg = 0;
  for (let i = 0; i < topK.length; i++) {
    if (relevantSet.has(topK[i])) {
      dcg += 1 / Math.log2(i + 2);
    }
  }
  const idealHits = Math.min(k, relevantSet.size);
  let idcg = 0;
  for (let i = 0; i < idealHits; i++) {
    idcg += 1 / Math.log2(i + 2);
  }
  return idcg > 0 ? Number((dcg / idcg).toFixed(4)) : 0;
}

/**
 * Catalog Coverage: proportion of unique catalog items recommended across all evaluated users.
 */
export function catalogCoverage(allRecommendedLists = [], totalCatalogSize = 0) {
  if (!totalCatalogSize || totalCatalogSize <= 0) return 0;
  const unique = new Set();
  for (const list of allRecommendedLists) {
    for (const id of list) unique.add(id);
  }
  return Number((unique.size / totalCatalogSize).toFixed(4));
}

/**
 * Intra-List Diversity (ILD): 1 - mean pairwise similarity among recommended articles (0..1).
 */
export function intraListDiversity(recommendedArticles = []) {
  if (!Array.isArray(recommendedArticles) || recommendedArticles.length < 2) return 0;
  let simSum = 0;
  let pairs = 0;
  for (let i = 0; i < recommendedArticles.length; i++) {
    for (let j = i + 1; j < recommendedArticles.length; j++) {
      simSum += articlePairSimilarity(recommendedArticles[i], recommendedArticles[j]);
      pairs += 1;
    }
  }
  const meanSim = pairs > 0 ? simSum / pairs : 0;
  return Number(Math.max(0, Math.min(1, 1 - meanSim)).toFixed(4));
}

function rankCandidatesForModel(model, user, trainInteractions, candidates, articlesById, peerBoostMap, k) {
  if (model === "A" || model === "B") {
    return candidates
      .map(article => {
        const details = recommendationScoreDetails(article, user, trainInteractions, {
          peerBoostMap: model === "B" ? peerBoostMap : new Map(),
          experimentGroup: model
        });
        return { ...article, score: details.score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }

  // Model C: Time-decayed embedding interest vector + hybrid relevance + MMR diversity re-ranking
  const profile = buildUserInterestVector(trainInteractions, articlesById);
  const scored = candidates
    .map(article => {
      const base = recommendationScoreDetails(article, user, trainInteractions, {
        peerBoostMap,
        experimentGroup: "B"
      });
      const vecSim =
        profile.vector.length > 0 &&
        Array.isArray(article.embedding) &&
        article.embedding.length === profile.vector.length
          ? Math.max(0, cosineSimilarity(profile.vector, article.embedding))
          : 0;
      const modelCScore = Number((base.score * 0.55 + vecSim * 18).toFixed(4));
      return { ...article, score: modelCScore };
    })
    .sort((a, b) => b.score - a.score);

  const explorationWeight = Number(user.preferences?.explorationWeight ?? 0.3);
  return mmrRerank(scored.slice(0, Math.max(k * 3, 15)), { limit: k, explorationWeight });
}

/**
 * Pure offline evaluation harness comparing Models A, B, and C on an in-memory dataset
 * of users, articles (with embeddings), and interactions (temporal train/holdout split).
 */
export function evaluateModelsOnDataset({
  users = [],
  articles = [],
  interactions = [],
  k = 5
} = {}) {
  const articlesById = new Map(articles.map(a => [a.newsId, a]));
  const interactionsByUser = new Map();
  for (const inter of interactions) {
    if (inter.action === "swipe_skip") continue;
    if (!interactionsByUser.has(inter.userId)) interactionsByUser.set(inter.userId, []);
    interactionsByUser.get(inter.userId).push(inter);
  }

  // Build lightweight peer boosts from training interactions
  const userTrainMap = new Map();
  const userTestMap = new Map();

  for (const user of users) {
    const list = (interactionsByUser.get(user.userId) || [])
      .slice()
      .sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));

    if (list.length === 0) continue;

    // Temporal holdout: last ~35% (at least 1) as test ground-truth, earlier as training signals
    const splitIdx = list.length === 1 ? 0 : Math.max(1, Math.floor(list.length * 0.65));
    const train = list.slice(0, splitIdx);
    const test = list.slice(splitIdx);
    const relevantIds = new Set(test.map(i => i.newsId).filter(id => articlesById.has(id)));
    if (relevantIds.size === 0) continue;

    userTrainMap.set(user.userId, train);
    userTestMap.set(user.userId, relevantIds);
  }

  const evaluatedUsers = users.filter(u => userTestMap.has(u.userId));
  const models = ["A", "B", "C"];
  const report = {};

  for (const model of models) {
    let pSum = 0;
    let rSum = 0;
    let ndcgSum = 0;
    let divSum = 0;
    const allRecIds = [];

    for (const user of evaluatedUsers) {
      const train = userTrainMap.get(user.userId) || [];
      const relevantSet = userTestMap.get(user.userId);
      const trainIds = new Set(train.map(i => i.newsId));
      const candidates = articles.filter(a => !trainIds.has(a.newsId));

      // Compute peer boost from other users' training interactions
      const peerBoostMap = new Map();
      const userInterests = new Set((user.interests || []).map(i => String(i).toLowerCase()));
      for (const peer of evaluatedUsers) {
        if (peer.userId === user.userId) continue;
        const overlap = (peer.interests || []).some(i => userInterests.has(String(i).toLowerCase()));
        if (!overlap) continue;
        for (const pi of userTrainMap.get(peer.userId) || []) {
          if (pi.action === "like" || pi.action === "bookmark" || pi.action === "share") {
            peerBoostMap.set(pi.newsId, Math.min(4.5, (peerBoostMap.get(pi.newsId) || 0) + 1.2));
          }
        }
      }

      const ranked = rankCandidatesForModel(model, user, train, candidates, articlesById, peerBoostMap, k);
      const recIds = ranked.map(a => a.newsId);
      allRecIds.push(recIds);

      pSum += precisionAtK(recIds, relevantSet, k);
      rSum += recallAtK(recIds, relevantSet, k);
      ndcgSum += ndcgAtK(recIds, relevantSet, k);
      divSum += intraListDiversity(ranked);
    }

    const n = evaluatedUsers.length;
    report[model] = {
      model,
      label:
        model === "A" ? "Model A (Content-Based)"
          : model === "B" ? "Model B (Hybrid Collaborative)"
          : "Model C (Embedding Profile + MMR)",
      k,
      evaluatedUsers: n,
      precisionAtK: n ? Number((pSum / n).toFixed(4)) : 0,
      recallAtK: n ? Number((rSum / n).toFixed(4)) : 0,
      ndcgAtK: n ? Number((ndcgSum / n).toFixed(4)) : 0,
      coverage: catalogCoverage(allRecIds, articles.length),
      diversity: n ? Number((divSum / n).toFixed(4)) : 0
    };
  }

  return {
    evaluatedAt: new Date().toISOString(),
    k,
    usersEvaluated: evaluatedUsers.length,
    catalogSize: articles.length,
    models: report
  };
}

/**
 * Run live RecSys evaluation against MongoDB logged interactions, users, and articles.
 */
export async function runLiveRecsysEvaluation({ k = 5 } = {}) {
  const [users, articles, interactions] = await Promise.all([
    User.find().select("userId name interests preferences experimentGroup").lean(),
    News.find({ moderationStatus: { $ne: "removed" } }).lean(),
    Interaction.find().sort({ timestamp: 1 }).lean()
  ]);

  return evaluateModelsOnDataset({ users, articles, interactions, k });
}
