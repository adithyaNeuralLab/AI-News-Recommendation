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
  "innovation", "record", "milestone", "boost", "launches", "opportunity", "advance"
]);

const ANALYTICAL_WORDS = new Set([
  "research", "study", "analysis", "trends", "report", "policy", "forecast",
  "benchmark", "review", "survey", "strategy", "framework", "architecture"
]);

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "will",
  "have", "has", "into", "about", "after", "before", "their", "they", "been",
  "over", "under", "than", "your", "you", "its", "new", "news", "more", "how",
  "why", "what", "when", "where", "which", "while", "also", "can", "could",
  "using", "used", "through", "between", "across", "during", "around"
]);

/**
 * Categorize an article, extract top keywords, estimate reading time, and detect tone.
 */
export function analyzeArticle(title = "", description = "") {
  const combined = `${title} ${description}`.trim();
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
  let analyticalHits = 0;
  for (const token of tokens) {
    if (POSITIVE_WORDS.has(token)) positiveHits++;
    if (ANALYTICAL_WORDS.has(token)) analyticalHits++;
  }

  let sentiment = "Neutral";
  if (positiveHits > analyticalHits && positiveHits > 0) sentiment = "Positive";
  else if (analyticalHits > 0) sentiment = "Analytical";

  return { category: bestCategory, keywords, readingTimeMinutes, sentiment };
}

/**
 * Compute an explainable personalized recommendation score and reasons for an article.
 */
export function recommendationScoreDetails(news, user, interactions = []) {
  const interests = (user.interests || [])
    .map(x => String(x).trim().toLowerCase())
    .filter(Boolean);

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
      behaviorScore += 1;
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

  // Cap repeated action inflation so one spammed click cannot dominate the feed.
  behaviorScore = Math.min(behaviorScore, 12);

  const ageHours = Math.max(
    0,
    (Date.now() - new Date(news.publishedAt).getTime()) / 3600000
  );
  const recencyScore = Number(Math.max(0, 5 - ageHours / 24).toFixed(2));

  const interestPoints = matchedInterests.length * 4;
  const keywordPoints = matchedKeywords.length * 3;
  const totalScore = Number(
    (interestPoints + keywordPoints + behaviorScore + recencyScore).toFixed(2)
  );

  const reasons = [];
  if (matchedInterests.length > 0) {
    reasons.push(`Matches interests: ${matchedInterests.join(", ")}`);
  }
  if (matchedKeywords.length > 0) {
    reasons.push(`Keyword overlap: ${matchedKeywords.join(", ")}`);
  }
  if (behaviorScore > 0) {
    reasons.push("Boosted by your reading & engagement history");
  }
  if (recencyScore >= 3.5) {
    reasons.push("Freshly published story");
  }
  if (reasons.length === 0) {
    reasons.push(`Trending in ${news.category || "General"}`);
  }

  return {
    score: totalScore,
    breakdown: {
      interestMatch: interestPoints,
      keywordMatch: keywordPoints,
      behaviorScore,
      recencyScore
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

/**
 * Backward-compatible numeric recommendation score helper.
 */
export function recommendationScore(news, user, interactions = []) {
  return recommendationScoreDetails(news, user, interactions).score;
}
