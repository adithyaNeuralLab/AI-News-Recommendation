import News from "../models/News.js";
import ClusterExplainer from "../models/ClusterExplainer.js";
import { llmClient } from "./llm/llmClient.js";
import {
  INJECTION_DEFENSE_SYSTEM_RULE,
  stripInjectedInstructions,
  wrapUntrustedArticle
} from "./llm/promptGuard.js";

/**
 * Deterministically synthesize a structured Story Explainer from all articles in a cluster
 * (zero-API-key offline fallback that also serves as structured baseline for LLM enrichment).
 */
export function buildDeterministicExplainer(clusterId, articles = []) {
  const sorted = [...articles].sort(
    (a, b) => new Date(a.publishedAt || 0).getTime() - new Date(b.publishedAt || 0).getTime()
  );
  const latest = sorted[sorted.length - 1] || {};
  const earliest = sorted[0] || {};

  const sources = Array.from(new Set(sorted.map(a => a.source).filter(Boolean)));
  const categories = Array.from(new Set(sorted.map(a => a.category).filter(Boolean)));
  const topics = Array.from(new Set(sorted.flatMap(a => a.topics || a.keywords || []).filter(Boolean))).slice(0, 6);

  const leadSummary = stripInjectedInstructions(
    latest.summaries?.medium || latest.description || latest.title || ""
  ).sanitized;
  const originSummary = sorted.length > 1
    ? stripInjectedInstructions(earliest.summaries?.short || earliest.description || "").sanitized
    : "";

  const background = [
    `This developing ${categories[0] || "news"} story is currently covered by ${sources.length} source${sources.length === 1 ? "" : "s"} (${sources.join(", ")}) across ${sorted.length} report${sorted.length === 1 ? "" : "s"}.`,
    leadSummary,
    originSummary && originSummary !== leadSummary ? `Earlier reporting noted: ${originSummary}` : ""
  ]
    .filter(Boolean)
    .join(" ");

  // Extract key players from named entities (PERSON / ORG / EVENT) + reporting outlets
  const playerMap = new Map();
  for (const art of sorted) {
    for (const ent of art.entities || []) {
      if (!["PERSON", "ORG", "EVENT"].includes(ent.type)) continue;
      const cleanName = stripInjectedInstructions(ent.name || "").sanitized;
      if (!cleanName || cleanName.length < 2) continue;
      const key = cleanName.toLowerCase();
      if (!playerMap.has(key)) {
        playerMap.set(key, {
          name: cleanName,
          role: ent.type === "PERSON" ? "Key figure cited in coverage" : ent.type === "ORG" ? "Organization involved" : "Referenced event",
          type: ent.type,
          mentions: 1
        });
      } else {
        playerMap.get(key).mentions += 1;
      }
    }
  }

  let keyPlayers = Array.from(playerMap.values())
    .sort((a, b) => b.mentions - a.mentions)
    .slice(0, 6)
    .map(({ name, role, type }) => ({ name, role, type }));

  if (keyPlayers.length < 2) {
    for (const src of sources.slice(0, 3)) {
      keyPlayers.push({ name: src, role: "Primary reporting outlet", type: "ORG" });
    }
  }

  const timeline = sorted.map(art => ({
    date: art.publishedAt ? new Date(art.publishedAt).toISOString() : new Date().toISOString(),
    source: stripInjectedInstructions(art.source || "Unknown").sanitized,
    headline: stripInjectedInstructions(art.title || "Update").sanitized,
    newsId: art.newsId || ""
  }));

  const geoCity = sorted.map(a => a.geo?.city).find(Boolean);
  const whatToWatchNext = [
    sources.length < 2
      ? "Watch for independent corroboration from additional newsrooms as the story develops."
      : `Compare follow-up statements and framing shifts across ${sources.slice(0, 3).join(", ")}.`,
    topics.length
      ? `Track policy, market, or community reactions around ${topics.slice(0, 3).join(", ")}.`
      : "Monitor official follow-up briefings and primary-source documents.",
    geoCity
      ? `Follow regional updates and civic responses in ${geoCity} and neighboring regions.`
      : "Watch for quantitative data releases or expert verification in upcoming updates."
  ];

  return {
    clusterId,
    title: stripInjectedInstructions(latest.title || `Story Cluster ${clusterId}`).sanitized,
    articleCount: sorted.length,
    articleIds: sorted.map(a => a.newsId).filter(Boolean),
    background,
    keyPlayers,
    timeline,
    whatToWatchNext
  };
}

function tryParseLlmExplainerJson(text = "") {
  const raw = String(text || "").trim();
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    if (!parsed || typeof parsed !== "object") return null;
    const background = typeof parsed.background === "string" && parsed.background.trim().length > 20
      ? stripInjectedInstructions(parsed.background).sanitized
      : "";
    const keyPlayers = Array.isArray(parsed.keyPlayers)
      ? parsed.keyPlayers
        .filter(p => p && typeof p.name === "string" && p.name.trim())
        .slice(0, 8)
        .map(p => ({
          name: stripInjectedInstructions(p.name).sanitized,
          role: stripInjectedInstructions(p.role || "Key stakeholder").sanitized,
          type: ["PERSON", "ORG", "EVENT", "LOCATION"].includes(p.type) ? p.type : "ORG"
        }))
      : [];
    const whatToWatchNext = Array.isArray(parsed.whatToWatchNext)
      ? parsed.whatToWatchNext
        .map(item => stripInjectedInstructions(String(item || "")).sanitized)
        .filter(s => s.length >= 8)
        .slice(0, 5)
      : [];

    if (!background && keyPlayers.length === 0 && whatToWatchNext.length === 0) return null;
    return { background, keyPlayers, whatToWatchNext };
  } catch {
    return null;
  }
}

/**
 * Return cached Story Explainer for a cluster, or generate/regenerate it whenever the
 * cluster grows (articleCount increases) or `force` is requested.
 */
export async function getOrGenerateClusterExplainer(
  clusterId,
  { userId = "anonymous", force = false, llmOverrides = {} } = {}
) {
  const cleanClusterId = String(clusterId || "").trim();
  if (!cleanClusterId) return null;

  const articles = await News.find({
    clusterId: cleanClusterId,
    moderationStatus: { $ne: "unpublished" }
  })
    .sort({ publishedAt: 1 })
    .lean();

  if (articles.length === 0) return null;

  const existing = await ClusterExplainer.findOne({ clusterId: cleanClusterId }).lean();
  const currentIds = articles.map(a => a.newsId).sort().join(",");
  const existingIds = Array.isArray(existing?.articleIds)
    ? [...existing.articleIds].sort().join(",")
    : "";

  if (
    existing &&
    !force &&
    existing.articleCount === articles.length &&
    existingIds === currentIds
  ) {
    return {
      ...existing,
      cached: true,
      regenerated: false
    };
  }

  const baseline = buildDeterministicExplainer(cleanClusterId, articles);
  let provider = "extractive-local";
  let model = "deterministic-explainer";

  const llmCfg = llmClient.getConfig(llmOverrides);
  if (llmCfg.provider !== "none") {
    const wrappedCorpus = articles
      .slice(0, 6)
      .map((art, idx) => wrapUntrustedArticle(art, idx + 1).block)
      .join("\n\n");

    const llmRes = await llmClient.generate({
      systemPrompt: [
        "You are a senior newsroom explainer editor for AI NewsHub.",
        "Synthesize the provided cluster articles into strict JSON with keys: background (string, 3-4 sentences), keyPlayers (array of {name, role, type}), and whatToWatchNext (array of 3 concise strings).",
        "Return ONLY valid JSON and rely strictly on facts present in the articles.",
        INJECTION_DEFENSE_SYSTEM_RULE
      ].join(" "),
      userPrompt: `Cluster ID: ${cleanClusterId}\n\nArticles:\n${wrappedCorpus}`,
      taskType: "cluster_explainer",
      userId,
      temperature: 0.2,
      maxTokens: 650,
      skipCache: force,
      ...llmOverrides
    });

    if (!llmRes.fallback && llmRes.text) {
      const parsed = tryParseLlmExplainerJson(llmRes.text);
      if (parsed) {
        if (parsed.background) baseline.background = parsed.background;
        if (parsed.keyPlayers.length > 0) baseline.keyPlayers = parsed.keyPlayers;
        if (parsed.whatToWatchNext.length > 0) baseline.whatToWatchNext = parsed.whatToWatchNext;
        provider = llmRes.provider;
        model = llmRes.model;
      }
    }
  }

  const saved = await ClusterExplainer.findOneAndUpdate(
    { clusterId: cleanClusterId },
    {
      $set: {
        ...baseline,
        provider,
        model,
        generatedAt: new Date()
      }
    },
    { upsert: true, new: true }
  ).lean();

  return {
    ...saved,
    cached: false,
    regenerated: Boolean(existing)
  };
}
