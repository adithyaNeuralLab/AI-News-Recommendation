import crypto from "crypto";

let seq = 1;

function nextId(prefix) {
  seq += 1;
  return `${prefix}${Date.now().toString().slice(-5)}${seq}`;
}

/**
 * Deeply clone and apply dot-path or top-level mutations to any fixture object
 * for property/mutation testing without shared state leakage.
 */
export function mutateFixture(base, mutations = {}) {
  const cloned = structuredClone(base);
  for (const [key, val] of Object.entries(mutations || {})) {
    if (!key.includes(".")) {
      cloned[key] = typeof val === "function" ? val(cloned[key], cloned) : val;
      continue;
    }
    const parts = key.split(".");
    let cursor = cloned;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      if (!cursor[p] || typeof cursor[p] !== "object") cursor[p] = {};
      cursor = cursor[p];
    }
    const leaf = parts[parts.length - 1];
    cursor[leaf] = typeof val === "function" ? val(cursor[leaf], cloned) : val;
  }
  return cloned;
}

export function buildUserFixture(overrides = {}) {
  const userId = overrides.userId || nextId("UF");
  return mutateFixture(
    {
      userId,
      name: `Factory Reader ${seq}`,
      email: `${userId.toLowerCase()}@factory.ainewshub.test`,
      role: "reader",
      interests: ["Technology", "AI"],
      emailVerified: true,
      preferences: {
        readingLanguages: ["en"],
        location: { country: "India", state: "Karnataka", city: "Bengaluru" }
      }
    },
    overrides
  );
}

export function buildNewsFixture(overrides = {}) {
  const newsId = overrides.newsId || nextId("NF");
  return mutateFixture(
    {
      newsId,
      title: `Factory Verified Article ${newsId}: Clean Grid Expansion`,
      description: "Detailed reporting on solar grid modernization and commuter transit improvements.",
      content: "Engineers commissioned grid-scale battery storage across Karnataka with verified telemetry.",
      author: "Staff Reporter",
      category: "Technology",
      language: "en",
      source: "Factory Daily",
      url: `https://example.com/articles/${newsId}`,
      keywords: ["grid", "solar", "karnataka"],
      topics: ["Energy", "Technology"],
      sentiment: "Positive",
      isBreaking: false,
      moderationStatus: "approved",
      publishedAt: new Date()
    },
    overrides
  );
}

export function buildCommentFixture(overrides = {}) {
  const commentId = overrides.commentId || nextId("CF");
  return mutateFixture(
    {
      commentId,
      newsId: "N101",
      userId: "U101",
      userName: "Venkatesh",
      body: `Thoughtful factory comment ${commentId} on the policy analysis.`,
      status: "visible"
    },
    overrides
  );
}

export function buildPublisherFixture(overrides = {}) {
  const publisherId = overrides.publisherId || nextId("PF");
  const suffix = crypto.randomBytes(2).toString("hex");
  return mutateFixture(
    {
      publisherId,
      name: `Factory Press ${suffix}`,
      domain: `press-${suffix}.example.com`,
      rssUrl: `https://press-${suffix}.example.com/rss.xml`,
      category: "Technology",
      language: "en",
      credibilityScore: 86,
      reputation: 86,
      active: true
    },
    overrides
  );
}
