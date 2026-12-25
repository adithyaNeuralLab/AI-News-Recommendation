import crypto from "crypto";
import FeatureFlag from "../models/FeatureFlag.js";

export const DEFAULT_FEATURE_FLAGS = [
  {
    key: "semantic_search_v2",
    name: "Semantic & Hybrid Vector Search",
    description: "Enables embedding-powered semantic and hybrid ranking in Explore search.",
    enabled: true,
    rolloutPercentage: 100,
    targetRoles: []
  },
  {
    key: "ai_rag_streaming",
    name: "RAG Assistant SSE Streaming",
    description: "Streams AI assistant answers with clickable source citations.",
    enabled: true,
    rolloutPercentage: 100,
    targetRoles: []
  },
  {
    key: "model_c_recsys",
    name: "Model C Embedding + MMR Recommendations",
    description: "Uses time-decayed interest profiles and MMR diversity re-ranking.",
    enabled: true,
    rolloutPercentage: 100,
    targetRoles: []
  },
  {
    key: "auto_comment_moderation",
    name: "Automated Multilingual Comment Moderation",
    description: "Scores comments across 7 languages and auto-hides above toxicity threshold.",
    enabled: true,
    rolloutPercentage: 100,
    targetRoles: []
  },
  {
    key: "reader_mode_v2",
    name: "Distraction-Free Reader Mode & Highlights",
    description: "Full-text extraction, highlights, notes, and collections.",
    enabled: true,
    rolloutPercentage: 100,
    targetRoles: []
  },
  {
    key: "editorial_takedown_sync",
    name: "Content Takedown & Tombstone Sync",
    description: "Allows editors and admins to unpublish/flag articles and sync tombstones to offline caches.",
    enabled: true,
    rolloutPercentage: 100,
    targetRoles: ["editor", "admin"]
  }
];

/**
 * Deterministic 0..99 percentage bucket using SHA-256(flagKey:subjectId).
 */
export function computeFlagBucket(flagKey = "", subjectId = "anonymous") {
  const digest = crypto
    .createHash("sha256")
    .update(`${String(flagKey).toLowerCase()}:${String(subjectId || "anonymous")}`)
    .digest();
  // Read unsigned 32-bit int and map cleanly into 0..99
  const num = digest.readUInt32BE(0);
  return num % 100;
}

/**
 * Evaluate a single feature flag for a user context ({ userId, role }).
 */
export function evaluateFlagForUser(flag, { userId = "anonymous", role = "reader" } = {}) {
  if (!flag || !flag.enabled) {
    return { key: flag?.key || "", enabled: false, reason: "flag_disabled", bucket: null };
  }

  const targets = Array.isArray(flag.targetRoles) ? flag.targetRoles.filter(Boolean) : [];
  if (targets.length > 0 && !targets.includes(role)) {
    return { key: flag.key, enabled: false, reason: "role_not_targeted", bucket: null };
  }

  const pct = Math.max(0, Math.min(100, Number(flag.rolloutPercentage ?? 100)));
  if (pct <= 0) {
    return { key: flag.key, enabled: false, reason: "rollout_zero", bucket: null };
  }
  if (pct >= 100) {
    return { key: flag.key, enabled: true, reason: "rollout_100", bucket: 0 };
  }

  const bucket = computeFlagBucket(flag.key, userId);
  const active = bucket < pct;
  return {
    key: flag.key,
    enabled: active,
    reason: active ? "rollout_included" : "rollout_excluded",
    bucket
  };
}

export async function seedDefaultFeatureFlags() {
  for (const def of DEFAULT_FEATURE_FLAGS) {
    await FeatureFlag.updateOne(
      { key: def.key },
      { $setOnInsert: def },
      { upsert: true }
    );
  }
}

export async function listFeatureFlags() {
  const count = await FeatureFlag.countDocuments();
  if (count === 0) {
    await seedDefaultFeatureFlags();
  }
  return FeatureFlag.find().sort({ key: 1 }).lean();
}

export async function evaluateAllFlagsForUser({ userId = "anonymous", role = "reader" } = {}) {
  const flags = await listFeatureFlags();
  const map = {};
  const details = [];

  for (const flag of flags) {
    const evalRes = evaluateFlagForUser(flag, { userId, role });
    map[flag.key] = evalRes.enabled;
    details.push({
      key: flag.key,
      name: flag.name,
      enabled: evalRes.enabled,
      reason: evalRes.reason,
      rolloutPercentage: flag.rolloutPercentage,
      targetRoles: flag.targetRoles
    });
  }

  return { userId, role, flags: map, details };
}

export async function upsertFeatureFlag({
  key,
  name,
  description = "",
  enabled = true,
  rolloutPercentage = 100,
  targetRoles = [],
  updatedBy = "admin"
}) {
  const cleanKey = String(key || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_");
  const cleanRoles = Array.isArray(targetRoles)
    ? targetRoles.filter(r => ["reader", "editor", "admin"].includes(r))
    : [];
  const pct = Math.max(0, Math.min(100, Number(rolloutPercentage ?? 100)));

  return FeatureFlag.findOneAndUpdate(
    { key: cleanKey },
    {
      $set: {
        key: cleanKey,
        name: String(name || cleanKey).slice(0, 120),
        description: String(description || "").slice(0, 400),
        enabled: Boolean(enabled),
        rolloutPercentage: pct,
        targetRoles: cleanRoles,
        updatedBy: String(updatedBy || "admin").slice(0, 80)
      }
    },
    { upsert: true, new: true }
  ).lean();
}

export async function deleteFeatureFlag(key) {
  const cleanKey = String(key || "").trim().toLowerCase();
  const deleted = await FeatureFlag.findOneAndDelete({ key: cleanKey }).lean();
  return deleted;
}
