import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeArticle,
  recommendationScore,
  recommendationScoreDetails
} from "../utils/ai.js";

test("analyzeArticle categorizes AI/Technology article and extracts keywords", () => {
  const result = analyzeArticle(
    "Artificial Intelligence Breakthrough in Cloud Software",
    "Machine learning researchers improved cloud data pipelines and cybersecurity automation."
  );

  assert.equal(result.category, "Technology");
  assert.ok(result.keywords.length > 0);
  assert.ok(result.readingTimeMinutes >= 1);
  assert.ok(["Positive", "Neutral", "Analytical"].includes(result.sentiment));
});

test("analyzeArticle falls back to General when no category keywords match", () => {
  const result = analyzeArticle("Local Parade Downtown", "Community gathered on Sunday morning.");
  assert.equal(result.category, "General");
});

test("recommendationScoreDetails ranks matching interests higher and provides reasons", () => {
  const user = { userId: "U1", interests: ["Technology", "AI"] };
  const techArticle = {
    newsId: "N1",
    title: "AI Chips Scale",
    description: "Artificial intelligence hardware release",
    category: "Technology",
    keywords: ["AI", "Chips"],
    publishedAt: new Date()
  };
  const sportsArticle = {
    newsId: "N2",
    title: "Tennis Open",
    description: "Grand slam tennis match update",
    category: "Sports",
    keywords: ["Tennis"],
    publishedAt: new Date()
  };

  const techDetails = recommendationScoreDetails(techArticle, user, []);
  const sportsDetails = recommendationScoreDetails(sportsArticle, user, []);

  assert.ok(techDetails.score > sportsDetails.score);
  assert.ok(techDetails.reasons.some(r => r.includes("Matches interests")));
  assert.equal(recommendationScore(techArticle, user, []), techDetails.score);
});

test("recommendationScoreDetails caps repeated interaction behavior boost", () => {
  const user = { userId: "U1", interests: [] };
  const article = {
    newsId: "N1",
    title: "Story",
    description: "",
    category: "General",
    keywords: [],
    publishedAt: new Date(Date.now() - 10 * 24 * 3600000)
  };
  const spammedLikes = Array.from({ length: 20 }, () => ({
    userId: "U1",
    newsId: "N1",
    action: "like"
  }));

  const details = recommendationScoreDetails(article, user, spammedLikes);
  assert.equal(details.breakdown.behaviorScore, 12);
});
