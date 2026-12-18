const CATEGORY_KEYWORDS = {
  Technology: [
    "ai", "artificial intelligence", "machine learning", "deep learning", "llm",
    "software", "technology", "cloud", "cybersecurity", "robot", "semiconductor",
    "computer", "data", "programming", "quantum", "chip", "open source", "api"
  ],
  Sports: [
    "cricket", "football", "soccer", "tennis", "match", "player", "championship",
    "tournament", "olympics", "sport", "league", "goal", "medal", "stadium"
  ],
  Business: [
    "business", "market", "stock", "finance", "economy", "company", "funding",
    "investment", "bank", "startup", "trade", "revenue", "ipo", "enterprise"
  ],
  Science: [
    "science", "space", "nasa", "isro", "research", "physics", "biology",
    "climate", "astronomy", "experiment", "scientist", "planet", "telescope"
  ],
  Health: [
    "health", "medical", "medicine", "hospital", "doctor", "disease",
    "healthcare", "vaccine", "fitness", "treatment", "wellness", "nutrition"
  ],
  Education: [
    "education", "student", "college", "university", "exam", "edtech",
    "learning", "school", "course", "scholarship", "curriculum", "degree"
  ]
};

const POSITIVE_WORDS = new Set([
  "breakthrough", "growth", "wins", "victory", "released", "improve", "success",
  "innovation", "record", "milestone", "boost", "launches", "opportunity", "advance",
  "encouraging", "clean", "scalable", "memorable", "safe"
]);

const NEGATIVE_WORDS = new Set([
  "crisis", "breach", "attack", "crash", "decline", "delay", "loss", "threat",
  "failure", "warning", "alert", "outage", "risk", "vulnerability", "fraud", "shortage"
]);

const ANALYTICAL_WORDS = new Set([
  "research", "study", "analysis", "trends", "report", "policy", "forecast",
  "benchmark", "review", "survey", "strategy", "framework", "architecture"
]);

const CLICKBAIT_PATTERNS = [
  /you won't believe/i,
  /shocking truth/i,
  /miracle cure/i,
  /secret they hide/i,
  /!!!+/,
  /\b100%\s+guaranteed\b/i
];

const BIAS_OPINION_WORDS = [
  "undoubtedly", "clearly", "disastrous", "brilliant", "reckless", "outrageous",
  "must", "unacceptable", "best ever", "worst ever", "propaganda", "heroic"
];

const BREAKING_WORDS = /\b(breaking|urgent|emergency|just in|live update|major outage|alert)\b/i;

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "will",
  "have", "has", "into", "about", "after", "before", "their", "they", "been",
  "over", "under", "than", "your", "you", "its", "new", "news", "more", "how",
  "why", "what", "when", "where", "which", "while", "also", "can", "could",
  "using", "used", "through", "between", "across", "during", "around"
]);

function splitSentences(text) {
  return text
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(Boolean);
}

/**
 * Generate short, medium, detailed, ELI12, and bullet-takeaway extractive summaries
 * from title, description, and body.
 */
export function buildArticleSummaries(title = "", description = "", content = "", keywords = []) {
  const fullText = [description, content].filter(Boolean).join(" ").trim();
  const sentences = splitSentences(fullText);

  const short = sentences[0]
    ? sentences[0].slice(0, 180)
    : title.slice(0, 180);

  const medium = sentences.slice(0, 2).join(" ") || short;

  const keyTakeaway = keywords.length
    ? `Key themes: ${keywords.slice(0, 4).join(", ")}.`
    : "";

  const detailedParts = sentences.slice(0, 4);
  if (keyTakeaway) detailedParts.push(keyTakeaway);
  const detailed = detailedParts.join(" ") || medium;

  const simpleLead = (sentences[0] || title || "This story covers a recent development.")
    .replace(/\b(utilizing|leveraging)\b/gi, "using")
    .replace(/\b(accelerates?|accelerated)\b/gi, "speeds up")
    .replace(/\b(implementation|deployment)\b/gi, "rollout")
    .replace(/\b(infrastructure)\b/gi, "systems")
    .replace(/\b(benchmarks?)\b/gi, "tests");
  const topicHint = keywords.length
    ? ` Think of it as an update about ${keywords.slice(0, 3).join(", ").toLowerCase()}.`
    : "";
  const eli12 = `In simple terms: ${simpleLead}${topicHint}`.trim();

  const bullets = [];
  if (title) bullets.push(title.trim());
  for (const s of sentences.slice(0, 3)) {
    const clean = s.trim();
    if (clean && !bullets.includes(clean)) {
      bullets.push(clean);
    }
  }
  if (keywords.length && bullets.length < 4) {
    bullets.push(`Key topics: ${keywords.slice(0, 5).join(", ")}.`);
  }

  return { short, medium, detailed, eli12, bullets: bullets.slice(0, 5) };
}

/**
 * Evaluate credibility & misinformation risk based on publisher trust, clickbait markers, and evidence cues.
 */
export function assessCredibility({ title = "", description = "", content = "", url = "#", sourceCredibility = 80 }) {
  const text = `${title} ${description} ${content}`;
  let score = Number.isFinite(sourceCredibility) ? sourceCredibility : 80;
  const flags = [];

  for (const pattern of CLICKBAIT_PATTERNS) {
    if (pattern.test(text)) {
      score -= 22;
      flags.push("Sensationalist / clickbait phrasing detected");
      break;
    }
  }

  const uppercaseRatio = title.length > 10
    ? (title.replace(/[^A-Z]/g, "").length / title.replace(/[^A-Za-z]/g, "").length || 0)
    : 0;
  if (uppercaseRatio > 0.65) {
    score -= 12;
    flags.push("Excessive capitalization");
  }

  if (/\b(study|research|report|data|official|university|agency|announced)\b/i.test(text)) {
    score += 5;
  }

  if (url && url !== "#" && url.startsWith("https://")) {
    score += 3;
  } else if (!url || url === "#") {
    score -= 5;
    flags.push("No primary source URL attached");
  }

  score = Math.max(10, Math.min(99, Math.round(score)));

  let label = "Corroborated";
  if (score >= 88) label = "Verified";
  else if (score >= 70) label = "Corroborated";
  else if (score >= 50) label = "Needs Review";
  else label = "Low Credibility";

  if (flags.length === 0) {
    flags.push("No misinformation red flags detected");
  }

  return { score, label, flags };
}

/**
 * Detect opinionated framing / bias vs factual reporting.
 */
export function assessBias(title = "", description = "", content = "") {
  const text = `${title} ${description} ${content}`.toLowerCase();
  const indicators = [];

  for (const word of BIAS_OPINION_WORDS) {
    if (text.includes(word)) {
      indicators.push(`Loaded term: "${word}"`);
    }
  }

  if (/\b(i think|in my opinion|editorial|column|commentary)\b/i.test(text)) {
    indicators.push("Opinion / commentary cue");
  }

  const score = Math.min(95, 10 + indicators.length * 18);
  let label = "Factual / Neutral";
  if (score >= 55) label = "Opinion / Editorial";
  else if (score >= 30) label = "Slight Framing";

  if (indicators.length === 0) {
    indicators.push("Balanced factual phrasing");
  }

  return { score, label, indicators: indicators.slice(0, 4) };
}

/**
 * Categorize an article and run NLP enrichment (keywords, sentiment, emotion, summaries, credibility, bias).
 */
export function analyzeArticle(title = "", description = "", options = {}) {
  const { content = "", url = "#", sourceCredibility = 82 } = options;
  const combined = `${title} ${description} ${content}`.trim();
  const text = combined.toLowerCase();

  let bestCategory = "General";
  let bestScore = 0;

  for (const [category, words] of Object.entries(CATEGORY_KEYWORDS)) {
    let score = 0;
    for (const word of words) {
      if (text.includes(word)) {
        score += word.includes(" ") ? 2 : 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCategory = category;
    }
  }

  const tokens = text
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(w => w.length >= 3 && !STOP_WORDS.has(w));

  const frequency = {};
  for (const token of tokens) {
    frequency[token] = (frequency[token] || 0) + 1;
  }

  const keywords = Object.entries(frequency)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([word]) => word.charAt(0).toUpperCase() + word.slice(1));

  const wordCount = combined ? combined.split(/\s+/).length : 0;
  const readingTimeMinutes = Math.max(1, Math.ceil(wordCount / 180));

  let positiveHits = 0;
  let negativeHits = 0;
  let analyticalHits = 0;
  for (const token of tokens) {
    if (POSITIVE_WORDS.has(token)) positiveHits++;
    if (NEGATIVE_WORDS.has(token)) negativeHits++;
    if (ANALYTICAL_WORDS.has(token)) analyticalHits++;
  }

  let sentiment = "Neutral";
  let emotion = "Neutral";

  if (negativeHits > positiveHits && negativeHits > 0) {
    sentiment = "Negative";
    emotion = BREAKING_WORDS.test(combined) ? "Urgency" : "Concern";
  } else if (positiveHits > negativeHits && positiveHits > analyticalHits) {
    sentiment = "Positive";
    emotion = "Optimism";
  } else if (analyticalHits > 0) {
    sentiment = "Analytical";
    emotion = "Curiosity";
  } else if (sourceCredibility >= 88) {
    emotion = "Trust";
  }

  const summaries = buildArticleSummaries(title, description, content, keywords);
  const credibility = assessCredibility({ title, description, content, url, sourceCredibility });
  const bias = assessBias(title, description, content);
  const isBreaking = BREAKING_WORDS.test(title);

  return {
    category: bestCategory,
    keywords,
    readingTimeMinutes,
    sentiment,
    emotion,
    summaries,
    credibility,
    bias,
    isBreaking
  };
}

/**
 * Compute an explainable personalized recommendation score supporting Content-Based and Hybrid models.
 */
export function recommendationScoreDetails(news, user, interactions = [], options = {}) {
  const {
    peerBoostMap = new Map(),
    feedbackAdjustMap = new Map(),
    experimentGroup = user.experimentGroup || "B",
    locationOverride = null,
    localOnly = false
  } = options;

  const interests = (user.interests || [])
    .map(x => String(x).trim().toLowerCase())
    .filter(Boolean);

  const preferredPublishers = new Set(
    (user.preferences?.preferredPublishers || []).map(p => String(p).toLowerCase())
  );

  const articleWords = [
    news.category,
    ...(news.keywords || []),
    news.title || "",
    news.description || ""
  ]
    .join(" ")
    .toLowerCase();

  const matchedInterests = [];
  for (const interest of interests) {
    if (articleWords.includes(interest)) {
      matchedInterests.push(interest);
    }
  }

  const matchedKeywords = (news.keywords || []).filter(k =>
    interests.includes(String(k).toLowerCase())
  );

  const userActions = interactions.filter(i => i.newsId === news.newsId);
  let behaviorScore = 0;
  const actionCounts = { read: 0, like: 0, bookmark: 0, share: 0 };

  for (const action of userActions) {
    if (action.action === "read") {
      behaviorScore += 1 + Math.min(2, Math.floor((action.durationSeconds || 0) / 45));
      actionCounts.read++;
    } else if (action.action === "like") {
      behaviorScore += 3;
      actionCounts.like++;
    } else if (action.action === "bookmark") {
      behaviorScore += 4;
      actionCounts.bookmark++;
    } else if (action.action === "share") {
      behaviorScore += 2;
      actionCounts.share++;
    }
  }

  behaviorScore = Math.min(behaviorScore, 12);

  const ageHours = Math.max(
    0,
    (Date.now() - new Date(news.publishedAt).getTime()) / 3600000
  );
  const recencyScore = Number(Math.max(0, 5 - ageHours / 24).toFixed(2));

  const interestPoints = matchedInterests.length * 4;
  const keywordPoints = matchedKeywords.length * 3;
  const publisherBoost = preferredPublishers.has(String(news.source || "").toLowerCase()) ? 3 : 0;
  const collaborativeBoost = experimentGroup === "B" ? (peerBoostMap.get(news.newsId) || 0) : 0;
  const credibilityBoost = Number((((news.credibility?.score ?? 80) - 70) / 15).toFixed(2));
  const feedbackAdjustment = feedbackAdjustMap.get(news.newsId) || 0;

  // Local News geographic boost based on user location preference or active city/state filter
  const targetLoc = locationOverride || user.preferences?.location || {};
  const prefCity = String(targetLoc.city || "").trim().toLowerCase();
  const prefState = String(targetLoc.state || "").trim().toLowerCase();
  const prefCountry = String(targetLoc.country || "").trim().toLowerCase();
  const artCity = String(news.geo?.city || "").trim().toLowerCase();
  const artState = String(news.geo?.state || "").trim().toLowerCase();
  const artCountry = String(news.geo?.country || "").trim().toLowerCase();

  let geoBoost = 0;
  let geoReason = "";
  if (prefCity && artCity && artCity === prefCity) {
    geoBoost = localOnly ? 14 : 8;
    geoReason = `Local story in ${news.geo.city}`;
  } else if (prefState && artState && artState === prefState) {
    geoBoost = 4.5;
    geoReason = `Regional story in ${news.geo.state}`;
  } else if ((prefCity || prefState) && prefCountry && artCountry && artCountry === prefCountry) {
    geoBoost = 1.5;
  }

  const totalScore = Number(
    (
      interestPoints +
      keywordPoints +
      behaviorScore +
      recencyScore +
      publisherBoost +
      collaborativeBoost +
      credibilityBoost +
      feedbackAdjustment +
      geoBoost
    ).toFixed(2)
  );

  const reasons = [];
  if (geoReason) reasons.push(geoReason);
  if (matchedInterests.length > 0) reasons.push(`Matches interests: ${matchedInterests.join(", ")}`);
  if (matchedKeywords.length > 0) reasons.push(`Keyword overlap: ${matchedKeywords.join(", ")}`);
  if (publisherBoost > 0) reasons.push(`Followed publisher: ${news.source}`);
  if (collaborativeBoost > 0) reasons.push("Popular with readers sharing your interests (Hybrid B)");
  if (behaviorScore > 0) reasons.push("Boosted by your reading & engagement history");
  if (recencyScore >= 3.5) reasons.push("Freshly published story");
  if (reasons.length === 0) reasons.push(`Trending in ${news.category || "General"}`);

  return {
    score: totalScore,
    algorithm: experimentGroup === "A" ? "Content-Based (A)" : "Hybrid Collaborative (B)",
    breakdown: {
      interestMatch: interestPoints,
      keywordMatch: keywordPoints,
      behaviorScore,
      recencyScore,
      collaborativeBoost,
      publisherBoost,
      feedbackAdjustment,
      geoBoost
    },
    reasons,
    userState: {
      isRead: actionCounts.read > 0,
      isLiked: actionCounts.like > 0,
      isBookmarked: actionCounts.bookmark > 0,
      isShared: actionCounts.share > 0
    }
  };
}

export function recommendationScore(news, user, interactions = []) {
  return recommendationScoreDetails(news, user, interactions).score;
}
